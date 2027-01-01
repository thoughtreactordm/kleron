// kleron_delegate_* tools, gated by `agents.delegator.enabled`.

import { existsSync, statSync } from 'fs'
import { homedir } from 'os'
import { join, resolve as resolvePath } from 'path'
import { z } from 'zod'
import {
  delegateJobService,
  resolveDelegateModel,
  previewDelegateRoute,
  knownDelegateIds,
  describeDelegateIds,
  type DelegateResolution
} from '../services/delegate'
import { isAwaitTimeout } from '../services/delegate/DelegateJobService'
import { earlierJobsLine, summarizeJobs } from '../services/delegate/jobSummary'
import { TASK_CLASSES, TIERS } from '../../shared/delegate/route'
import type { DelegateSteeringMode } from '../../shared/settings/types'
import { lacksChecks, MIN_CHECKED_FOR_RATE, NO_CHECKS_LABEL } from '../../shared/delegate/results'
import {
  DELEGATE_JOB_KINDS,
  type ReworkFile,
  type SteeringPlan
} from '../../shared/delegate/steering'
import { isTestPath, promptPathHints, resolveSteering } from '../services/delegate/steering/policy'
import { findReworkFiles } from '../services/delegate/steering/errorWindows'
import { KLERON_MOUNT_TS_PATH } from '../services/delegate/steering/testMicroSpec'
import { routeLogStore } from '../services/delegate/routeLogDb'
import { settingsService } from '../services/SettingsService'
import { ollamaService } from '../services/OllamaService'
import { resolveOllamaDelegateThink } from '../services/delegate/kraRunner'
import {
  appliedOllamaRuntime,
  delegateRuntimeLayers,
  ollamaModelProfiles
} from '../services/ollamaRuntime'
import {
  normalizeOllamaModelProfiles,
  normalizeOllamaRuntimeOptions,
  ollamaModelKey,
  resolveOllamaRuntime,
  type OllamaModelFacts,
  type OllamaModelProfile,
  type OllamaRuntimeOverride,
  type ResolvedOllamaRuntime
} from '../../shared/ollamaRuntime'
import { toolRoot, textResult, errMessage, defineTool, type KleronToolContext } from './core'
import { gateDelegator, gateRoutePreview } from './gate'
import { lostJobs, summarizeLost, unknownJob } from './lostJobs'

/** Preload sizes for the steering policy (path + bytes, never contents). */
function steeringManifest(
  files: readonly string[] | undefined,
  cwd: string | undefined
): { path: string; bytes: number }[] {
  if (!files?.length || !cwd) return []
  return files.map((path) => {
    try {
      const full = resolvePath(cwd, path)
      if (
        full !== cwd &&
        !full.startsWith(resolvePath(cwd) + '\\') &&
        !full.startsWith(resolvePath(cwd) + '/')
      ) {
        return { path, bytes: 0 }
      }
      return { path, bytes: statSync(full).size }
    } catch {
      // missing/unreadable preload: size 0 (the runner reports the load failure)
      return { path, bytes: 0 }
    }
  })
}

/** Whether the first test target the prompt names exists; undefined when it names none. */
function steeringTargetExists(prompt: string, cwd: string | undefined): boolean | undefined {
  if (!cwd) return undefined
  const hint = promptPathHints(prompt, cwd).find(isTestPath)
  if (!hint) return undefined
  try {
    return existsSync(join(cwd, hint))
  } catch {
    return undefined
  }
}

const REWORK_BUDGET_SPENT_NOTE =
  'This job already used its one rework. Fix the remaining failures directly, or re-run with a stronger model.'

function reworkBudgetNote(plan: SteeringPlan): string | undefined {
  return plan.warnings.includes('rework-budget-spent') ? REWORK_BUDGET_SPENT_NOTE : undefined
}

function steeringReworkSpent(conversationId: string, reworkOf: string | undefined): boolean {
  if (!reworkOf) return false
  try {
    return delegateJobService.reworkBudgetSpent(conversationId, reworkOf)
  } catch {
    return false
  }
}

/** Reads the files only for a call that can be a rework; the plan decides whether it is one. */
function steeringReworkFiles(
  args: { jobKind?: string; reworkOf?: string; prompt: string; files?: string[] },
  cwd: string
): ReworkFile[] {
  if (args.jobKind !== 'rework' && !args.reworkOf) return []
  return findReworkFiles(args.prompt, cwd, args.files)
}

/**
 * True when mount.ts exists, false in a Kleron-shaped project without it
 * (its `__tests__` home is there), undefined elsewhere — the micro-spec,
 * the preload and the missing-mount warning all stay out of other projects.
 */
function steeringMountExists(cwd: string | undefined): boolean | undefined {
  if (!cwd) return undefined
  try {
    if (existsSync(join(cwd, KLERON_MOUNT_TS_PATH))) return true
    return existsSync(join(cwd, 'src/renderer/src/__tests__')) ? false : undefined
  } catch {
    return undefined
  }
}

function steeringEnabledSetting(): boolean {
  try {
    return settingsService.get('agents.delegator.steering.enabled') !== false
  } catch {
    return true
  }
}

function steeringModeSetting(): DelegateSteeringMode {
  try {
    return settingsService.get('agents.delegator.steering.mode') === 'warn' ? 'warn' : 'enforce'
  } catch {
    // settings not readable: the default
    return 'enforce'
  }
}

async function steeringModelProbe(
  model: string
): Promise<{ modelThinking?: boolean; modelThinkLevels?: boolean }> {
  if (!model.startsWith('ollama:')) return {}
  try {
    const p = await ollamaService.probeModel(model.slice('ollama:'.length))
    return {
      ...(p.thinking !== undefined && { modelThinking: p.thinking }),
      ...(p.thinkLevels !== undefined && { modelThinkLevels: p.thinkLevels })
    }
  } catch {
    // probe unreachable: fall back to model-name heuristic in policy.ts
    return {}
  }
}

function steeringAllowBash(): boolean {
  try {
    return settingsService.get('agents.delegator.allowBash') === true
  } catch {
    // settings not readable: shell stays off (the safe default)
    return false
  }
}

/** The compact plan summary the start reply carries (full plan via kleron_delegate_plan). */
function steeringSummary(plan: SteeringPlan): Record<string, unknown> {
  const note = reworkBudgetNote(plan)
  return {
    jobKind: plan.jobKind,
    inferred: plan.inferred,
    ...(plan.warnings.length > 0 && { warnings: plan.warnings }),
    ...(note && { reworkBudgetSpent: note }),
    ...(plan.recommended && { recommendedNotApplied: plan.recommended })
  }
}

type DelegateRuntimeSource = 'caller' | 'profile-delegate' | 'profile' | 'steering' | 'fallback'

interface DelegateRuntimeOptions {
  model: string
  caller?: OllamaRuntimeOverride
  steering?: OllamaRuntimeOverride
  taskClass?: string
  writable?: boolean
}

/** What `runDelegate` will resolve for this job; undefined off Ollama. A slow probe leaves out what depends on the model. */
async function delegateRuntime(
  opts: DelegateRuntimeOptions
): Promise<{ resolved: ResolvedOllamaRuntime; profile: OllamaModelProfile } | undefined> {
  if (!opts.model.startsWith('ollama:')) return undefined
  const model = opts.model.slice('ollama:'.length)
  let timer: NodeJS.Timeout | undefined
  const facts = await Promise.race([
    ollamaService.probeModel(model),
    new Promise<OllamaModelFacts>((done) => (timer = setTimeout(() => done({}), 1500)))
  ]).catch((): OllamaModelFacts => ({}))
  clearTimeout(timer)
  const layers = delegateRuntimeLayers(opts.steering)
  const profiles = ollamaModelProfiles()
  const think = resolveOllamaDelegateThink(
    facts,
    opts.taskClass ?? (opts.writable ? 'codegen' : 'read-digest')
  )
  return {
    resolved: resolveOllamaRuntime(
      model,
      'delegate',
      profiles,
      { ...layers.fallbacks, think },
      facts,
      opts.caller,
      layers.defaults
    ),
    profile: normalizeOllamaModelProfiles(profiles)[ollamaModelKey(model)] ?? {}
  }
}

/** Each runtime value the job will use and the layer it came from, for the plan preview. */
async function effectiveDelegateRuntime(
  opts: DelegateRuntimeOptions
): Promise<Record<string, { value: unknown; source: DelegateRuntimeSource }> | undefined> {
  const runtime = await delegateRuntime(opts)
  if (!runtime) return undefined
  const { resolved, profile } = runtime
  const layers: [DelegateRuntimeSource, OllamaRuntimeOverride | undefined][] = [
    ['caller', opts.caller],
    ['profile-delegate', profile.surfaces?.delegate],
    ['profile', profile],
    ['steering', opts.steering]
  ]
  const from = (field: 'numCtx' | 'numPredict' | 'think'): DelegateRuntimeSource =>
    layers.find(([, layer]) => layer?.[field] !== undefined && layer[field] !== 'default')?.[0] ??
    'fallback'
  return {
    numCtx: { value: resolved.numCtx ?? null, source: from('numCtx') },
    numPredict: { value: resolved.numPredict ?? null, source: from('numPredict') },
    think: { value: resolved.think ?? null, source: from('think') }
  }
}

/** The runtime the job will use, in the same words as the await reply. */
async function appliedDelegateRuntime(
  opts: DelegateRuntimeOptions
): Promise<OllamaRuntimeOverride | undefined> {
  const runtime = await delegateRuntime(opts)
  const applied = runtime && appliedOllamaRuntime(runtime.resolved)
  return applied && Object.keys(applied).length > 0 ? applied : undefined
}

/**
 * The session's cwd confines what the delegate reads and writes. Frozen when the job is made, so a
 * queued job or retry still reads the space it was asked from. The home directory never counts as
 * the folder: it is the fallback when the session's folder is missing (`resolveAgentCwd`).
 */
function delegateRoots(ctx: KleronToolContext): { cwd?: string; projectRoot?: string } {
  const root = toolRoot(ctx)
  if (!root) return {}
  return { cwd: ctx.cwd && ctx.cwd !== homedir() ? ctx.cwd : root, projectRoot: root }
}

/**
 * What a new session hears once about jobs from before it. It is a field, not a
 * nudge block, because the chat parses these replies as JSON.
 */
function earlierJobs(ctx: KleronToolContext): { earlierJobs?: string } {
  const line = earlierJobsLine(delegateJobService.takeEarlierJobs(ctx.conversationId))
  return line ? { earlierJobs: line } : {}
}

/** Verdicts on earlier jobs, as a field: the chat parses these replies as JSON, so no text block. */
function checkReport(ctx: KleronToolContext): { checkReport?: string } {
  const report = delegateJobService.takeCheckReport(ctx.conversationId)
  return report ? { checkReport: report } : {}
}

const DELEGATE_DESCRIPTION =
  'Run a bounded job on a separate CHEAPER model (a small local model or a cheap tier) and get ' +
  'a jobId back immediately; collect the result with kleron_delegate_await. Prefer this over ' +
  'spawning your own subagent for read-and-digest work: point it at large files or wiki docs ' +
  'and ask for a summary or extraction — the cheaper model does the reading, so the raw content ' +
  'never enters your context and it costs a fraction of reading it yourself or launching a ' +
  'full-price subagent. By default it is read-only: read file, grep, list dir, and wiki ' +
  'read/search, all confined to the project directory (paths outside it are rejected). ' +
  "Pass needs: ['write'] when the delegate should author files — that adds write file and " +
  'edit file, still confined to the project directory. Shell commands are refused unless the user enabled ' +
  'Settings → Delegation → Allow Shell Commands, so do not rely on builds or tests running. ' +
  'Declare the kind of job with jobKind (digest | patch | sweep | greenfield | rework | review) ' +
  'when you know it — Kleron then enforces the tool surface, runtime defaults and prompt clauses ' +
  'for that kind; omit it and Kleron infers the kind from needs/preload shape. Pass noTools: true for a ' +
  "closed preloaded digest/review so the delegate runs with zero tools. Add needs: ['shell'] only " +
  'when the delegate genuinely must run commands (still capped by the Allow Shell Commands setting). ' +
  'Give it a precise, self-contained brief — a cheap model will not infer intent — and, when ' +
  'it should author a file, say which file to write. Start several jobs and await each to run ' +
  'them in parallel. Preload files/wikiDocs to seed its context. When smart routing is on, ' +
  'omit `model` and Kleron picks a model sized to the task (retrying once on a stronger one ' +
  'if it fails); steer it with taskClass, minTier/maxTier and needs instead, and pass ' +
  '`profile` to route through a routing profile other than the default. For an Ollama model, ' +
  "pass runtime to tune this one job over the model's saved profile: think ('off' | 'on' | " +
  "'low' | 'medium' | 'high'), numPredict (output cap in tokens, reasoning included) and " +
  'numCtx (context window). The values applied come back as runtime on the result; passing ' +
  'runtime for any other brand fails the call.'

export const delegate = defineTool({
  name: 'kleron_delegate',
  // Advertised with the MODEL IDS this install can run right now (cache-only:
  // no network, no server spawn), so the orchestrator copies a real id.
  describe: () => DELEGATE_DESCRIPTION + describeDelegateIds(knownDelegateIds()),
  description: DELEGATE_DESCRIPTION,
  inputSchema: {
    prompt: z
      .string()
      .describe(
        'The task for the cheaper model — be specific about the summary/extraction you want back'
      ),
    model: z
      .string()
      .optional()
      .describe(
        'Exact brand-qualified delegate id, "<brand>:<model>", copied from the MODEL IDS list in this tool\'s description; overrides smart routing and the configured default. An id the brand cannot run fails the call and the error lists the valid ids. Omit it to let Kleron choose'
      ),
    profile: z
      .string()
      .optional()
      .describe(
        'Routing profile (id or name) whose tier ladder picks the model; omit for the default profile. Ignored when model is set'
      ),
    taskClass: z
      .enum(TASK_CLASSES)
      .optional()
      .describe('Routing hint: the kind of work. Ignored when model is set'),
    minTier: z
      .enum(TIERS)
      .optional()
      .describe('Routing hint: the cheapest tier allowed (local < cheap < standard < strong)'),
    maxTier: z
      .enum(TIERS)
      .optional()
      .describe(
        'Routing hint: the strongest tier allowed; may go above the usual one-tier-below-you cap'
      ),
    needs: z
      .array(z.enum(['write', 'shell', 'vision', 'long-context']))
      .optional()
      .describe(
        "Hard requirements. 'write' grants file-authoring tools on this call (without it the delegate is read-only), even when model is set. 'shell' opts this job into shell commands (still refused unless Settings → Delegator → Allow Shell Commands is on); without it shell tools are withheld even then. 'vision' and 'long-context' are routing hints and are ignored when model is set"
      ),
    jobKind: z
      .enum(DELEGATE_JOB_KINDS)
      .optional()
      .describe(
        'The kind of job: digest (closed preloaded question), patch (bounded edit, 1–2 files), sweep (mechanical 1-hunk-per-file), greenfield (new file/test), rework (one surgical fix pass), review (read-only adversarial pass). Kleron enforces the tool surface, runtime defaults and clauses for the kind. Omit and Kleron infers it from needs/preload shape'
      ),
    noTools: z
      .boolean()
      .optional()
      .describe(
        'Run with zero tools declared (toolless): for closed preloaded digests/reviews, where a stray read/grep call only burns rounds. Rejected with needs write/shell; digest/review kinds imply it'
      ),
    skipChecks: z
      .boolean()
      .optional()
      .describe(
        'Write jobs only: skip the project checks Kleron runs after delegates go idle. Pass true when you run your own checks on the result; the job then gets no gates or firstPass'
      ),
    reworkOf: z
      .string()
      .optional()
      .describe(
        'The jobId of the failed job this call reworks (exact gate output in the prompt). Marks the call as the one rework pass: brief reasoning on, larger output cap. Files the errors name as path:line are preloaded for you; one over 400 lines is cut to 30 lines around each error, even if you also list it in files'
      ),
    files: z
      .array(z.string())
      .optional()
      .describe('Project-relative files to preload into the delegate context'),
    wikiDocs: z
      .array(z.string())
      .optional()
      .describe('Vault-relative wiki doc names to preload into the delegate context'),
    timeoutSeconds: z
      .number()
      .optional()
      .describe(
        "Job wall-clock limit. Omit it: by default a job runs up to the user's time limit (30 min unless changed) and stops early only after 5 min with no activity. Pass a value only to cut a job shorter."
      ),
    runtime: z
      .object({
        think: z.enum(['off', 'on', 'low', 'medium', 'high']).optional(),
        numPredict: z.number().int().positive().optional(),
        numCtx: z.number().int().positive().optional()
      })
      .optional()
      .describe(
        'Ollama only: per-job reasoning (think), output cap (numPredict) and context window (numCtx), applied over the model profile. Any other brand fails the call'
      )
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    // A toolless job cannot write or shell; refuse the contradiction instead of dropping one side.
    if (args.noTools && (args.needs?.includes('write') || args.needs?.includes('shell'))) {
      return textResult(
        "noTools: true cannot combine with needs: ['write'] or needs: ['shell'] — a toolless " +
          'delegate declares no tools at all. Drop noTools (or the need) and call again.',
        true
      )
    }
    // 'shell' is a steering surface flag, not a routing hint: the router never sees it.
    const routerNeeds = args.needs?.filter((n) => n !== 'shell')
    let resolved: DelegateResolution | null
    try {
      resolved = await resolveDelegateModel({
        explicit: args.model,
        profile: args.profile,
        prompt: args.prompt,
        files: args.files,
        wikiDocs: args.wikiDocs,
        hints: {
          ...(args.taskClass && { taskClass: args.taskClass }),
          ...(args.minTier && { minTier: args.minTier }),
          ...(args.maxTier && { maxTier: args.maxTier }),
          ...(routerNeeds && { needs: routerNeeds })
        },
        conversationId: ctx.conversationId,
        ...delegateRoots(ctx)
      })
    } catch (err) {
      // DelegateIdError included: its message already names the runnable ids.
      return textResult(errMessage(err), true)
    }
    if (!resolved) {
      return textResult(
        "No delegate model is configured. Pass model (one of the MODEL IDS in this tool's " +
          'description), set a default in Settings → agents.delegator.defaultDelegate, or fill ' +
          'the router ladder.',
        true
      )
    }
    const model = resolved.id
    // `runtime` tunes one Ollama request; any other brand would silently ignore it.
    if (args.runtime && !model.startsWith('ollama:')) {
      return textResult(
        `runtime applies to Ollama models only, and this job resolved to ${model}. ` +
          'Drop runtime, or pass an ollama: model.',
        true
      )
    }
    // Same validation as a stored profile: out-of-range numbers are clamped.
    const callerRuntime: OllamaRuntimeOverride | undefined = args.runtime
      ? normalizeOllamaRuntimeOptions(args.runtime)
      : undefined
    const writable = args.needs?.includes('write') === true
    // The steering plan (after model resolution, so family mapping is exact):
    // caller runtime wins per field over policy defaults; needs win over flags.
    const roots = delegateRoots(ctx)
    const probed = await steeringModelProbe(model)
    const plan = resolveSteering({
      jobKind: args.jobKind,
      needs: args.needs,
      noTools: args.noTools,
      reworkOf: args.reworkOf,
      prompt: args.prompt,
      ...(roots.cwd && {
        reworkFiles: steeringReworkFiles(args, roots.cwd)
      }),
      files: args.files,
      wikiDocs: args.wikiDocs,
      projectPath: roots.cwd,
      manifest: steeringManifest(args.files, roots.cwd),
      model,
      ...probed,
      allowBash: steeringAllowBash(),
      targetExists: steeringTargetExists(args.prompt, roots.cwd),
      mountTsExists: steeringMountExists(roots.cwd),
      reworkBudgetSpent: steeringReworkSpent(ctx.conversationId, args.reworkOf),
      steeringEnabled: steeringEnabledSetting(),
      steeringMode: steeringModeSetting()
    })
    const runtime =
      callerRuntime && Object.keys(callerRuntime).length > 0 ? callerRuntime : undefined
    // Caller class wins; write jobs inherit the router's class, while read-only jobs keep the
    // digest default because the router often tags plain questions as reasoning and stalls small models.
    const taskClass = args.taskClass ?? (writable ? resolved.route?.profile?.taskClass : undefined)
    const { prompt, ...call } = args
    const jobId = delegateJobService.start({
      conversationId: ctx.conversationId,
      emit: ctx.emit,
      requestDecision: ctx.requestDecision,
      model,
      prompt,
      call,
      files: args.files,
      wikiDocs: args.wikiDocs,
      timeoutSeconds: args.timeoutSeconds,
      source: resolved.source,
      ...delegateRoots(ctx),
      ...(writable && { writable: true }),
      ...(plan.toolless && { toolless: true }),
      ...(plan.disallowBash && { disallowBash: true }),
      steering: plan,
      ...(args.skipChecks && { skipChecks: true }),
      ...(taskClass && { taskClass }),
      ...(runtime && { runtime }),
      ...(resolved.route && { route: resolved.route }),
      ...(resolved.escalation && { escalation: resolved.escalation })
    })
    const appliedRuntime = await appliedDelegateRuntime({
      model,
      caller: runtime,
      steering: plan.runtime,
      ...(taskClass && { taskClass }),
      writable
    })
    return textResult(
      JSON.stringify({
        jobId,
        model,
        status: 'started',
        ...(appliedRuntime && { runtime: appliedRuntime }),
        steering: steeringSummary(plan),
        ...(!ctx.startedByUser && { ...earlierJobs(ctx), ...checkReport(ctx) })
      })
    )
  }
})

export function delegateAwaitTimeoutSeconds(brand: string, requested?: number): number | undefined {
  if (brand !== 'muse') return requested
  return Math.min(requested ?? 120, 240)
}

const DIFF_NOTE =
  'Compare the diff with what you asked for before you use this work. Passing checks only shows ' +
  'that nothing they cover broke.'

export const delegateAwait = defineTool({
  name: 'kleron_delegate_await',
  description:
    "Block until a delegate job (from kleron_delegate) finishes, then return the cheaper model's " +
    'result: { success, result, model, inputTokens, outputTokens, costUsd?, durationMs, perf?, ' +
    'runtime? } or ' +
    '{ success:false, error }; every reply carries its jobId, and writtenFiles plus a size-limited ' +
    'diff when files changed. ' +
    'Local models add perf: { genTps, promptTps, loadMs, calls, doneReason }; a doneReason of ' +
    '"length" means the output cap or context limit ended the reply. runtime reports the ' +
    'Ollama runtime that applied (resolved numCtx/numPredict/think) when it ran on Ollama. ' +
    'Steered jobs add steering (the plan applied); writable ones also add firstPass (success, not length-capped, ' +
    'under 8 calls, gates pass). A job that wrote files returns as soon as the model is done, with ' +
    'checksPending: the project checks run once for the whole batch when delegates go idle. Each ' +
    'job then gets its own gates and firstPass, from the failures that are new since the last run ' +
    'and trace back to what it wrote; a gate marked unclear could not be pinned on one job. ' +
    'Verdicts you have not read arrive as checkReport on a later Kleron reply. Pass ' +
    'forChecks: true on the LAST job of a batch to wait for them. ' +
    "If the wait ends before the job does, the reply is { jobId, status: 'running' | 'queued', " +
    'elapsedMs, note } with no `success` field, and the caller should await the same jobId again. ' +
    'Call once per jobId after starting the job(s), then fold the ' +
    'result into your work. For a job that wrote files, read its diff first: passing checks ' +
    'does not mean the job did what you asked.',
  inputSchema: {
    jobId: z.string().describe('The jobId returned by kleron_delegate'),
    timeoutSeconds: z
      .number()
      .optional()
      .describe(
        'Max seconds to block waiting (default 120; capped at 240 for Muse callers, whose ' +
          'tool calls stop at 300s). If it ends first the reply says the job is still ' +
          'running; the job is not cancelled'
      ),
    forChecks: z
      .boolean()
      .optional()
      .describe(
        'Also wait for the post-write checks, and start them without the usual idle delay. One ' +
          'run covers every job since the last one. If they are not back in time the reply has checksPending'
      )
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    const result = await delegateJobService.await(
      ctx.conversationId,
      args.jobId,
      delegateAwaitTimeoutSeconds(ctx.brand, args.timeoutSeconds),
      args.forChecks
    )
    if (!result) {
      return textResult(
        JSON.stringify({
          jobId: args.jobId,
          success: false,
          ...unknownJob(ctx.conversationId, args.jobId),
          ...earlierJobs(ctx)
        })
      )
    }
    // The wait ended, the job did not: say so without a `success` field, so
    // neither the caller nor the chat card reads a healthy job as failed.
    if (isAwaitTimeout(result)) {
      return textResult(
        JSON.stringify({
          jobId: args.jobId,
          status: result.status,
          model: result.model,
          elapsedMs: result.durationMs,
          note:
            `Still ${result.status}; nothing has failed. Call kleron_delegate_await again ` +
            'with this jobId to keep waiting, or kleron_delegate_status to peek.',
          ...earlierJobs(ctx),
          ...checkReport(ctx)
        })
      )
    }
    // Renames `text` to `result` for the tool surface and drops internals.
    const { text, ...rest } = result
    // The jobId rides every reply, so a caller awaiting several jobs can tell them apart.
    return textResult(
      JSON.stringify({
        jobId: args.jobId,
        ...rest,
        ...(rest.diff && { diffNote: DIFF_NOTE }),
        result: text,
        ...earlierJobs(ctx),
        ...checkReport(ctx)
      })
    )
  }
})

export const delegateStatus = defineTool({
  name: 'kleron_delegate_status',
  description:
    'Peek at delegate jobs without blocking: pass a jobId for one job, or omit it for a summary ' +
    "of this conversation's jobs: counts, every unfinished job, recent failures, and the ids of " +
    'done jobs (dlg-ab12-1..3 means 1, 2 and 3). unreadDone ids have a result you have not ' +
    'collected: get each with kleron_delegate_await. Jobs keep running when a session ends, so ' +
    'ids from before a restart of the session still work. lost ids ended when Kleron closed and ' +
    'have no result; lostRunAgainAs gives the new id of those the user ran again.',
  inputSchema: {
    jobId: z.string().optional().describe('A specific jobId, or omit for the summary'),
    all: z.boolean().optional().describe('Without a jobId: list every job in full instead')
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    const jobs = delegateJobService.status(ctx.conversationId, args.jobId)
    // The summary already says everything the line would.
    if (Array.isArray(jobs)) {
      delegateJobService.takeEarlierJobs(ctx.conversationId)
      const lost = lostJobs(ctx.conversationId)
      const reply = args.all
        ? [...jobs, ...lost]
        : { ...summarizeJobs(jobs), ...summarizeLost(lost) }
      return textResult(JSON.stringify(reply))
    }
    const reply = jobs ?? {
      jobId: args.jobId,
      ...unknownJob(ctx.conversationId, args.jobId ?? '')
    }
    return textResult(JSON.stringify({ ...reply, ...earlierJobs(ctx) }))
  }
})

export const delegateCancel = defineTool({
  name: 'kleron_delegate_cancel',
  description:
    'Stop delegate jobs (from kleron_delegate) you no longer need: pass a jobId to cancel one ' +
    "job, or omit it to cancel all of this conversation's running and queued jobs. A running " +
    'job is aborted and a queued one never starts; awaiting a cancelled job returns ' +
    '{ success:false, error } at once. Returns { cancelled, alreadyFinished } jobIds.',
  inputSchema: {
    jobId: z.string().optional().describe('A specific jobId, or omit to cancel all jobs')
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    if (!args.jobId) {
      return textResult(
        JSON.stringify(
          delegateJobService.cancelAll(ctx.conversationId, 'all', 'Cancelled by the agent.')
        )
      )
    }
    const job = delegateJobService.status(ctx.conversationId, args.jobId)
    if (!job || Array.isArray(job)) {
      return textResult(`No delegate job "${args.jobId}" for this conversation.`, true)
    }
    const finished = job.status === 'done' || job.status === 'failed'
    if (!finished) {
      delegateJobService.cancel(ctx.conversationId, args.jobId, 'Cancelled by the agent.')
    }
    return textResult(
      JSON.stringify({
        cancelled: finished ? [] : [args.jobId],
        alreadyFinished: finished ? [args.jobId] : []
      })
    )
  }
})

// Diagnostic only — gated off by default (agents.delegator.router.exposePreviewTool).
export const delegateRoute = defineTool({
  name: 'kleron_delegate_route',
  description:
    'DIAGNOSTIC: show which model smart routing WOULD pick for a kleron_delegate call without ' +
    'running anything — the task profile, tier, model, confidence, source, reasons and ' +
    'escalation path. Use it to debug the tier ladder or to confirm a pick before delegating. ' +
    'You normally do not need it: just call kleron_delegate without `model`. Takes the same ' +
    'prompt/files/wikiDocs, profile and routing hints as kleron_delegate. Starts no job and costs no ' +
    'delegate budget (it may make one small profiling call).',
  inputSchema: {
    prompt: z.string().describe('The task you would pass to kleron_delegate'),
    profile: z
      .string()
      .optional()
      .describe('Routing profile (id or name); omit for the default profile'),
    taskClass: z.enum(TASK_CLASSES).optional().describe('Routing hint: the kind of work'),
    minTier: z.enum(TIERS).optional().describe('Routing hint: the cheapest tier allowed'),
    maxTier: z.enum(TIERS).optional().describe('Routing hint: the strongest tier allowed'),
    needs: z
      .array(z.enum(['write', 'vision', 'long-context']))
      .optional()
      .describe(
        "Same hints as kleron_delegate. 'write' is what grants file-authoring tools on a real call; without it that call is read-only"
      ),
    files: z
      .array(z.string())
      .optional()
      .describe('Project-relative files you would preload (sized, never read)'),
    wikiDocs: z
      .array(z.string())
      .optional()
      .describe('Vault-relative wiki doc names you would preload (sized, never read)')
  },
  gate: gateRoutePreview,
  async handler(args, ctx) {
    try {
      const preview = await previewDelegateRoute({
        prompt: args.prompt,
        profile: args.profile,
        files: args.files,
        wikiDocs: args.wikiDocs,
        hints: {
          ...(args.taskClass && { taskClass: args.taskClass }),
          ...(args.minTier && { minTier: args.minTier }),
          ...(args.maxTier && { maxTier: args.maxTier }),
          ...(args.needs && { needs: args.needs })
        },
        conversationId: ctx.conversationId,
        ...delegateRoots(ctx)
      })
      return textResult(JSON.stringify(preview))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const delegatePlan = defineTool({
  name: 'kleron_delegate_plan',
  description:
    'DIAGNOSTIC: show the steering plan kleron_delegate WOULD apply to a call like this one — ' +
    'the resolved jobKind (yours, or the one Kleron inferred), whether tools/shell are withheld, ' +
    'the Ollama runtime defaults, clauses, micro-spec and advisory warnings (file caps, round ' +
    'cost, missing mount.ts preload…). Call it when unsure how a job will be shaped, or to check ' +
    'an inference before burning tokens. Starts no job. Takes the same prompt/files/wikiDocs, ' +
    'model, jobKind, noTools, needs (incl. shell) and runtime as kleron_delegate.',
  inputSchema: {
    prompt: z.string().describe('The task you would pass to kleron_delegate'),
    model: z
      .string()
      .optional()
      .describe(
        'Exact brand-qualified delegate id, as on kleron_delegate; omit to let Kleron choose'
      ),
    jobKind: z
      .enum(DELEGATE_JOB_KINDS)
      .optional()
      .describe('The kind you would pass; omit to preview the inference'),
    noTools: z.boolean().optional().describe('As on kleron_delegate'),
    taskClass: z
      .enum(TASK_CLASSES)
      .optional()
      .describe('As on kleron_delegate: the task class the think fallback would use'),
    reworkOf: z.string().optional().describe('As on kleron_delegate'),
    needs: z
      .array(z.enum(['write', 'shell', 'vision', 'long-context']))
      .optional()
      .describe(
        "As on kleron_delegate ('shell' previews the opt-in; still capped by the Allow Shell Commands setting)"
      ),
    files: z
      .array(z.string())
      .optional()
      .describe('Project-relative files you would preload (sized, never read)'),
    wikiDocs: z
      .array(z.string())
      .optional()
      .describe('Vault-relative wiki doc names you would preload'),
    runtime: z
      .object({
        think: z.enum(['off', 'on', 'low', 'medium', 'high']).optional(),
        numPredict: z.number().int().positive().optional(),
        numCtx: z.number().int().positive().optional()
      })
      .optional()
      .describe('As on kleron_delegate: the caller override the plan would merge under')
  },
  gate: gateRoutePreview,
  async handler(args, ctx) {
    if (args.noTools && (args.needs?.includes('write') || args.needs?.includes('shell'))) {
      return textResult(
        "noTools: true cannot combine with needs: ['write'] or needs: ['shell'].",
        true
      )
    }
    try {
      const roots = delegateRoots(ctx)
      const routerNeeds = args.needs?.filter((n) => n !== 'shell')
      const resolved = await resolveDelegateModel({
        explicit: args.model,
        prompt: args.prompt,
        files: args.files,
        wikiDocs: args.wikiDocs,
        hints: { ...(routerNeeds && { needs: routerNeeds }) },
        conversationId: ctx.conversationId,
        ...roots
      })
      if (!resolved) {
        return textResult(
          "No delegate model is configured. Pass model (one of the MODEL IDS in kleron_delegate's " +
            'description), set a default in Settings → agents.delegator.defaultDelegate, or fill ' +
            'the router ladder.',
          true
        )
      }
      const model = resolved.id
      if (args.runtime && !model.startsWith('ollama:')) {
        return textResult(
          `runtime applies to Ollama models only, and this job resolved to ${model}.`,
          true
        )
      }
      const probed = await steeringModelProbe(model)
      const plan = resolveSteering({
        jobKind: args.jobKind,
        needs: args.needs,
        noTools: args.noTools,
        reworkOf: args.reworkOf,
        prompt: args.prompt,
        ...(roots.cwd && {
          reworkFiles: steeringReworkFiles(args, roots.cwd)
        }),
        files: args.files,
        wikiDocs: args.wikiDocs,
        projectPath: roots.cwd,
        manifest: steeringManifest(args.files, roots.cwd),
        model,
        ...probed,
        allowBash: steeringAllowBash(),
        targetExists: steeringTargetExists(args.prompt, roots.cwd),
        mountTsExists: steeringMountExists(roots.cwd),
        reworkBudgetSpent: steeringReworkSpent(ctx.conversationId, args.reworkOf),
        steeringEnabled: steeringEnabledSetting(),
        steeringMode: steeringModeSetting()
      })
      const callerRuntime = args.runtime
        ? (normalizeOllamaRuntimeOptions(args.runtime) as OllamaRuntimeOverride)
        : undefined
      const planWritable = args.needs?.includes('write') === true
      const planTaskClass =
        args.taskClass ?? (planWritable ? resolved.route?.profile?.taskClass : undefined)
      const effectiveRuntime = await effectiveDelegateRuntime({
        model,
        caller: callerRuntime,
        steering: plan.runtime,
        ...(planTaskClass && { taskClass: planTaskClass }),
        writable: planWritable
      })
      const note = reworkBudgetNote(plan)
      return textResult(
        JSON.stringify({
          model,
          plan,
          ...(callerRuntime && Object.keys(callerRuntime).length > 0 && { runtime: callerRuntime }),
          ...(effectiveRuntime && { effectiveRuntime }),
          ...(note && { reworkBudgetSpent: note })
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

const DAY_MS = 86_400_000

export const delegateStats = defineTool({
  name: 'kleron_delegate_stats',
  description:
    'How well each delegate model has done here, to help you pick one: finished jobs from every ' +
    'project, grouped by model and jobKind, with how many had project checks, the firstPassRate of ' +
    `those (passed checks, not proof of correct work; null under ${MIN_CHECKED_FOR_RATE} checked jobs, and "${NO_CHECKS_LABEL}" when no project has any), ` +
    'median time and tokens, and how many answers hit the output cap (lengthCapped). Read-only; no prompt text.',
  inputSchema: {
    days: z
      .number()
      .optional()
      .describe('How far back to look, 1 to 365 days (default 30). Older jobs may be pruned'),
    model: z.string().optional().describe('Only this brand-qualified delegate id'),
    jobKind: z.enum(DELEGATE_JOB_KINDS).optional().describe('Only this kind of job')
  },
  gate: gateDelegator,
  async handler(args) {
    try {
      const days = Math.min(365, Math.max(1, args.days ?? 30))
      const since = Date.now() - days * DAY_MS
      const everything = routeLogStore().resultsSummary(since)
      const rows = routeLogStore().resultsSummary(since, {
        model: args.model,
        jobKind: args.jobKind
      })
      return textResult(
        JSON.stringify(
          rows.map((row) => ({
            model: row.model,
            jobKind: row.jobKind,
            jobs: row.jobs,
            checked: row.checksRun,
            firstPassRate:
              row.checksRun >= MIN_CHECKED_FOR_RATE
                ? Math.round((row.firstPasses / row.checksRun) * 100) / 100
                : null,
            ...(lacksChecks(row, everything) && { checks: NO_CHECKS_LABEL }),
            medianDurationMs: row.medianDurationMs,
            medianInputTokens: row.medianInputTokens,
            medianOutputTokens: row.medianOutputTokens,
            lengthCapped: row.lengthCapped
          }))
        )
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
