// delegate.ts — kleron_delegate_* tools (gated by agents.delegator.enabled).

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
import { TASK_CLASSES, TIERS } from '../../shared/delegate/route'
import { DELEGATE_JOB_KINDS, type SteeringPlan } from '../../shared/delegate/steering'
import { promptPathHints, resolveSteering } from '../services/delegate/steering/policy'
import { settingsService } from '../services/SettingsService'
import {
  normalizeOllamaRuntimeOptions,
  type OllamaRuntimeOverride
} from '../../shared/ollamaRuntime'
import { toolRoot, textResult, errMessage, defineTool, type KleronToolContext } from './core'
import { gateDelegator, gateRoutePreview } from './gate'

// ── Delegator tools (gated by agents.delegator.enabled) ──────────────────────

/**
 * Where a session's delegate reads and writes: confined to the session's
 * working directory (its worktree, when it has one), with wiki reads and the
 * route log against its project. Frozen when the job is made: a queued job or
 * a retry may run after the user switched spaces, and must still read the
 * space it was asked from (WS35-11). Empty only with no project at all.
 *
 * The home directory is what a session falls back to when its folder is
 * missing (`resolveAgentCwd`), so it never counts as the session's folder.
 */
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
  const hint = promptPathHints(prompt).find((p) => /\.test\.ts$/.test(p))
  if (!hint) return undefined
  try {
    return existsSync(join(cwd, hint))
  } catch {
    return undefined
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
  return {
    jobKind: plan.jobKind,
    inferred: plan.inferred,
    ...(plan.warnings.length > 0 && { warnings: plan.warnings })
  }
}

function delegateRoots(ctx: KleronToolContext): { cwd?: string; projectRoot?: string } {
  const root = toolRoot(ctx)
  if (!root) return {}
  return { cwd: ctx.cwd && ctx.cwd !== homedir() ? ctx.cwd : root, projectRoot: root }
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
  'Settings → Delegator → Allow Shell Commands, so do not rely on builds or tests running. ' +
  'Declare the kind of job with jobKind (digest | patch | sweep | greenfield | rework | review) ' +
  'when you know it — Kleron then enforces the tool surface, runtime defaults and prompt clauses ' +
  'for that kind; omit it and Kleron infers the kind from needs/preload shape (call ' +
  'kleron_delegate_plan to preview the resolution, warnings included). Pass noTools: true for a ' +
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
        'The kind of job: digest (closed preloaded question), patch (bounded edit, 1–2 files), sweep (mechanical 1-hunk-per-file), greenfield (new file/test), rework (one surgical fix pass), review (read-only adversarial pass). Kleron enforces the tool surface, runtime defaults and clauses for the kind. Omit and Kleron infers it from needs/preload shape — preview with kleron_delegate_plan'
      ),
    noTools: z
      .boolean()
      .optional()
      .describe(
        'Run with zero tools declared (toolless): for closed preloaded digests/reviews, where a stray read/grep call only burns rounds. Rejected with needs write/shell; digest/review kinds imply it'
      ),
    reworkOf: z
      .string()
      .optional()
      .describe(
        'The jobId of the failed job this call reworks (exact gate output in the prompt). Marks the call as the one rework pass: brief reasoning on, larger output cap'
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
    // A toolless job cannot write or shell by definition; refuse the contradiction
    // up front instead of silently dropping one side (filed card 01MA2JZZ…).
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
    const plan = resolveSteering({
      jobKind: args.jobKind,
      needs: args.needs,
      noTools: args.noTools,
      reworkOf: args.reworkOf,
      prompt: args.prompt,
      files: args.files,
      manifest: steeringManifest(args.files, roots.cwd),
      model,
      allowBash: steeringAllowBash(),
      targetExists: steeringTargetExists(args.prompt, roots.cwd)
    })
    const mergedRuntime: OllamaRuntimeOverride | undefined =
      plan.runtime || callerRuntime
        ? normalizeOllamaRuntimeOptions({ ...plan.runtime, ...callerRuntime })
        : undefined
    const runtime =
      mergedRuntime && Object.keys(mergedRuntime).length > 0 ? mergedRuntime : undefined
    // The caller's class wins. A write job with none takes the class the router
    // gave it, so its think level follows the task. A read-only job keeps the
    // read-digest default: the router classes many plain questions as reasoning,
    // and a small local model at high thinking stalls on them.
    const taskClass = args.taskClass ?? (writable ? resolved.route?.profile?.taskClass : undefined)
    const jobId = delegateJobService.start({
      conversationId: ctx.conversationId,
      emit: ctx.emit,
      requestDecision: ctx.requestDecision,
      model,
      prompt: args.prompt,
      files: args.files,
      wikiDocs: args.wikiDocs,
      timeoutSeconds: args.timeoutSeconds,
      source: resolved.source,
      ...delegateRoots(ctx),
      ...(writable && { writable: true }),
      ...(plan.toolless && { toolless: true }),
      ...(plan.disallowBash && { disallowBash: true }),
      steering: plan,
      ...(taskClass && { taskClass }),
      ...(runtime && { runtime }),
      ...(resolved.route && { route: resolved.route }),
      ...(resolved.escalation && { escalation: resolved.escalation })
    })
    return textResult(
      JSON.stringify({ jobId, model, status: 'started', steering: steeringSummary(plan) })
    )
  }
})

export const delegateAwait = defineTool({
  name: 'kleron_delegate_await',
  description:
    "Block until a delegate job (from kleron_delegate) finishes, then return the cheaper model's " +
    'result: { success, result, model, inputTokens, outputTokens, costUsd?, durationMs, perf?, ' +
    'runtime? } or ' +
    '{ success:false, error }; every reply carries its jobId, and writtenFiles when files changed. ' +
    'Local models add perf: { genTps, promptTps, loadMs, calls, doneReason }; a doneReason of ' +
    '"length" means the output cap or context limit ended the reply. runtime echoes the ' +
    "job's runtime override when it applied. " +
    'Steered jobs add steering (the plan applied), gates (post-write check outcomes for writable ' +
    'jobs; a writable job whose files changed is only first-pass when its gates passed) and ' +
    'firstPass (the A5 definition: success, not length-capped, under 8 calls, gates pass). ' +
    "If the wait ends before the job does, the reply is { jobId, status: 'running' | 'queued', " +
    'elapsedMs, note } with no `success` field, and the caller should await the same jobId again. ' +
    'Call once per jobId after starting the job(s), then fold the ' +
    'result into your work — you never had to read the source yourself.',
  inputSchema: {
    jobId: z.string().describe('The jobId returned by kleron_delegate'),
    timeoutSeconds: z
      .number()
      .optional()
      .describe(
        'Max seconds to block waiting (default 120). If it ends first the reply says the job ' +
          'is still running; the job is not cancelled'
      )
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    const result = await delegateJobService.await(
      ctx.conversationId,
      args.jobId,
      args.timeoutSeconds
    )
    if (!result) {
      return textResult(
        JSON.stringify({
          jobId: args.jobId,
          success: false,
          error: `No delegate job "${args.jobId}" for this conversation.`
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
            'with this jobId to keep waiting, or kleron_delegate_status to peek.'
        })
      )
    }
    // Rename `text` → `result` for the tool surface (design Q3); drop internals.
    const { text, ...rest } = result
    // The jobId rides every reply, so a caller awaiting several jobs can tell them apart.
    return textResult(JSON.stringify({ jobId: args.jobId, ...rest, result: text }))
  }
})

export const delegateStatus = defineTool({
  name: 'kleron_delegate_status',
  description:
    'Peek at delegate jobs without blocking: pass a jobId for one job, or omit it to list all ' +
    "of this conversation's jobs (queued/running/done/failed).",
  inputSchema: {
    jobId: z.string().optional().describe('A specific jobId, or omit to list all jobs')
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    return textResult(JSON.stringify(delegateJobService.status(ctx.conversationId, args.jobId)))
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
      return textResult(JSON.stringify(delegateJobService.cancelAll(ctx.conversationId)))
    }
    const job = delegateJobService.status(ctx.conversationId, args.jobId)
    if (!job || Array.isArray(job)) {
      return textResult(`No delegate job "${args.jobId}" for this conversation.`, true)
    }
    const finished = job.status === 'done' || job.status === 'failed'
    if (!finished) delegateJobService.cancel(ctx.conversationId, args.jobId)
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

// Diagnostic, gated like the route preview: shows the steering plan a call
// would run under — resolved kind (inferred or yours), tool surface, runtime
// defaults and cap warnings — without starting a job.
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
      const plan = resolveSteering({
        jobKind: args.jobKind,
        needs: args.needs,
        noTools: args.noTools,
        reworkOf: args.reworkOf,
        prompt: args.prompt,
        files: args.files,
        manifest: steeringManifest(args.files, roots.cwd),
        model,
        allowBash: steeringAllowBash(),
        targetExists: steeringTargetExists(args.prompt, roots.cwd)
      })
      const callerRuntime = args.runtime ? normalizeOllamaRuntimeOptions(args.runtime) : undefined
      const runtime =
        plan.runtime || callerRuntime
          ? normalizeOllamaRuntimeOptions({ ...plan.runtime, ...callerRuntime })
          : undefined
      return textResult(JSON.stringify({ model, plan, ...(runtime && { runtime }) }))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
