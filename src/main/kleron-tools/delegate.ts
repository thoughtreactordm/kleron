// delegate.ts — kleron_delegate_* tools (gated by agents.delegator.enabled).

import { homedir } from 'os'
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
import {
  normalizeOllamaRuntimeOptions,
  type OllamaRuntimeOverride
} from '../../shared/ollamaRuntime'
import { toolRoot, textResult, errMessage, defineTool, type KleronToolContext } from './core'
import { gateDelegator, gateRoutePreview } from './gate'
import { lostJobs, summarizeLost, unknownJob } from './lostJobs'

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
      .array(z.enum(['write', 'vision', 'long-context']))
      .optional()
      .describe(
        "Hard requirements. 'write' grants file-authoring tools on this call (without it the delegate is read-only), even when model is set. 'vision' and 'long-context' are routing hints and are ignored when model is set"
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
          ...(args.needs && { needs: args.needs })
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
    const runtime: OllamaRuntimeOverride | undefined = args.runtime
      ? normalizeOllamaRuntimeOptions(args.runtime)
      : undefined
    const writable = args.needs?.includes('write') === true
    // The caller's class wins. A write job with none takes the class the router
    // gave it, so its think level follows the task. A read-only job keeps the
    // read-digest default: the router classes many plain questions as reasoning,
    // and a small local model at high thinking stalls on them.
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
      ...(taskClass && { taskClass }),
      ...(runtime && Object.keys(runtime).length > 0 && { runtime }),
      ...(resolved.route && { route: resolved.route }),
      ...(resolved.escalation && { escalation: resolved.escalation })
    })
    return textResult(JSON.stringify({ jobId, model, status: 'started', ...earlierJobs(ctx) }))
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
          ...earlierJobs(ctx)
        })
      )
    }
    // Rename `text` → `result` for the tool surface (design Q3); drop internals.
    const { text, ...rest } = result
    // The jobId rides every reply, so a caller awaiting several jobs can tell them apart.
    return textResult(
      JSON.stringify({ jobId: args.jobId, ...rest, result: text, ...earlierJobs(ctx) })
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
