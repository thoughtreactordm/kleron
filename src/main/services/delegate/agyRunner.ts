// agyRunner.ts — the Antigravity delegate (WS40-3): one `agy acp` session on
// the configured sign-in (Google subscription, Gemini API key, or Vertex).
// Electron-free.
import { promises as fs } from 'fs'
import { resolve } from 'path'
import type {
  McpServer,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionNotification
} from '@agentclientprotocol/sdk'
import { agyMcpTool } from '../../../shared/adapters/antigravity'
import {
  type AgyApiSession,
  type AgySignIn,
  agyCommandOf,
  agyDelegateMode,
  agyModelsOf,
  agyOptionValues,
  agyPermissionAnswer,
  type AgySessionOptions,
  agySplitModelId,
  agyToolPaths,
  describeAgyExecutorError,
  isAgyExecutorError,
  openAgyApiSession,
  openAgySession
} from '../../adapters/antigravity/agyAcp'
import { agyWindowOf, recordAgyCatalog } from '../../adapters/antigravity/agyCatalog'
import { recordAgentOom } from '../../platform/agentContainment'
import { formatAgentOomMessage } from '../../../shared/agentMemory'
import { isRealPathWithinRoot } from '../../util/pathConfinement'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from './commandPolicy'
import { gateShellCommand } from './shellGate'
import {
  CANCELLED,
  capToolInput,
  type DelegateRunResult,
  failedResult,
  resolveIdleTimeoutMs,
  resolveTimeoutMs,
  runnerLogger,
  startDeadline,
  writtenFilesNote
} from './runnerCore'
import {
  composeDelegateMessage,
  delegateSystemPrompt,
  TOOLLESS_SYSTEM_PROMPT
} from './promptBuilder'
import type { OneShotDelegateParams } from './cliRunner'

export interface AgyDelegateParams extends Omit<OneShotDelegateParams, 'shellHook'> {
  /** The configured agy sign-in (Google subscription, Gemini API key, or Vertex). */
  signIn: AgySignIn
  /** Ephemeral Kleron-managed widget MCP servers attached to this delegate (WS55-7). */
  mcpServers?: McpServer[]
  /** Tests inject a fake agent. */
  spawn?: AgySessionOptions['spawn']
}

/** How long `session/cancel` may take to settle the prompt before the process is ended. */
const AGY_CANCEL_GRACE_MS = 5000

/** Tool kinds that change files. agy announces them, but a new file in the workspace doesn't ask. */
const AGY_WRITE_KINDS = new Set(['edit', 'delete', 'move'])

/** Tool kinds a delegate may run inside the project without writing. */
const AGY_READ_KINDS = new Set(['read', 'search', 'think'])

interface AgyFileState {
  existed: boolean
  content?: Buffer
}

interface AgyEscape {
  path: string
  kind: 'readonly' | 'outside'
  /** The file as it was when the write was announced, usually before it landed. */
  before: Promise<AgyFileState>
  /** The write's own diff, once agy reports it. */
  diff?: { oldText?: string | null; newText: string }
}

async function readFileState(path: string): Promise<AgyFileState> {
  try {
    return { existed: true, content: await fs.readFile(path) }
  } catch {
    // file not there (yet): recorded as not existing
    return { existed: false }
  }
}

function sameFileState(a: AgyFileState, b: AgyFileState): boolean {
  if (a.existed !== b.existed) return false
  return !a.existed || (a.content?.equals(b.content ?? Buffer.alloc(0)) ?? false)
}

/**
 * Undo a write the delegate wasn't allowed to make. The file goes back to how
 * it was when the write was announced; if that read came too late (the write
 * had already landed), the write's diff says what was there before, and it is
 * applied only while the file still holds exactly what the delegate wrote.
 */
async function revertAgyWrite(escape: AgyEscape): Promise<string> {
  try {
    const before = await escape.before
    const now = await readFileState(escape.path)
    if (!sameFileState(now, before)) {
      if (before.existed) await fs.writeFile(escape.path, before.content ?? Buffer.alloc(0))
      else await fs.rm(escape.path, { force: true })
      return 'The write was reverted.'
    }
    const diff = escape.diff
    if (diff && now.existed && now.content?.toString('utf8') === diff.newText) {
      if (typeof diff.oldText === 'string') await fs.writeFile(escape.path, diff.oldText)
      else await fs.rm(escape.path, { force: true })
      return 'The write was reverted.'
    }
    return 'The file is unchanged, so there was nothing to revert.'
  } catch (err) {
    // surfaced: the "Not reverted" text is returned to the caller's refusal message
    return `Not reverted: ${err instanceof Error ? err.message : String(err)}.`
  }
}

/**
 * Kleron's answer to one `session/request_permission`. Shell commands go
 * through the shared gate (`gateShellCommand`, agy's `in-process` gate, the
 * same decision `makeRunTool` and the CLI hooks reach). Writes need
 * `writable` and a path inside the project; reads and searches need a path
 * inside it. Anything else (MCP tools, web fetches) is refused: Kleron
 * attaches no MCP server to a delegate, as with the other CLI runners.
 */
export function agyPermissionVerdict(
  req: RequestPermissionRequest,
  ctx: {
    cwd: string
    allowBash: boolean
    writable: boolean
    allowlist: readonly string[]
    /** Attached Kleron-managed widget MCP servers (`widget-<id>`), gated by KleronMcpService. */
    widgetMcpServers?: readonly string[]
  }
): { allow: boolean; reason?: string } {
  const call = req.toolCall as RequestPermissionRequest['toolCall'] & {
    name?: string
    args?: unknown
  }
  const kind = call.kind ?? 'other'
  const tool = call.name ?? call.title ?? kind
  if (call.name && ctx.widgetMcpServers?.length) {
    const parsed = agyMcpTool(call.name, ctx.widgetMcpServers, call.rawInput ?? call.args)
    if (parsed && ctx.widgetMcpServers.includes(parsed.server)) {
      // KleronMcpService enforces the parent conversation's approval gate on every call.
      return { allow: true }
    }
  }
  if (kind === 'execute' || call.name === 'run_command') {
    if (!ctx.allowBash) {
      return {
        allow: false,
        reason: 'Shell commands are disabled for this delegate (allowBash is off).'
      }
    }
    const { command, cwd } = agyCommandOf(call)
    if (!command) {
      return {
        allow: false,
        reason: 'Refused: the command could not be read from the permission request.'
      }
    }
    const decision = gateShellCommand(
      { command, cwd },
      { brand: 'antigravity', root: ctx.cwd, allowlist: ctx.allowlist }
    )
    return decision.allow ? { allow: true } : { allow: false, reason: decision.reason }
  }
  const inside = agyToolPaths(call).every((p) => isRealPathWithinRoot(ctx.cwd, p))
  if (AGY_WRITE_KINDS.has(kind)) {
    if (!ctx.writable)
      return { allow: false, reason: `Refused ${tool}: this delegate is read-only.` }
    return inside
      ? { allow: true }
      : { allow: false, reason: `Refused ${tool}: the path is outside the project root.` }
  }
  if (AGY_READ_KINDS.has(kind)) {
    return inside
      ? { allow: true }
      : { allow: false, reason: `Refused ${tool}: the path is outside the project root.` }
  }
  return { allow: false, reason: `Refused ${tool}: delegates can't use this tool.` }
}

function agyUsage(response: PromptResponse | undefined): Partial<DelegateRunResult> {
  const usage = (response as { usage?: Record<string, unknown> | null } | undefined)?.usage
  const n = (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 ? v : undefined)
  const inputTokens = n(usage?.inputTokens)
  const outputTokens = n(usage?.outputTokens)
  const cached = n(usage?.cachedReadTokens)
  return {
    ...(inputTokens !== undefined && { inputTokens }),
    ...(outputTokens !== undefined && { outputTokens }),
    ...(cached && { cachedInputTokens: cached })
  }
}

/**
 * Run one bounded delegate turn on Google's `agy acp` and return its result.
 * Never throws.
 *
 * - On an explicit Gemini API key or Vertex sign-in, `openAgyApiSession` still
 *   refuses a session that silently fell back to a subscription. On the Google
 *   sign-in, `openAgySession` runs on the user's subscription (permitted under
 *   Antigravity Section 6's subagent carve-out for the unmodified harness).
 * - The model is strict: an id the sign-in's catalog doesn't list fails the
 *   start, naming what it does list, instead of running on agy's default.
 * - Mode `plan` when read-only, `accept-edits` when writable. Every
 *   permission request is answered by `agyPermissionVerdict`. agy writes files
 *   itself and a new file in the workspace doesn't ask, so a write the job may
 *   not make (read-only, or outside the project) cancels the turn and is
 *   reverted.
 * - agy's in-band `⚠ agent executor error:` reply fails the job with the
 *   provider error and a remedy instead of passing as the answer.
 * - agy reports tokens but no USD figure, so the result is `costUnknown`.
 */
export async function runAgyDelegate(params: AgyDelegateParams): Promise<DelegateRunResult> {
  const startedAt = Date.now()
  const fail = (error: string, extra?: Partial<DelegateRunResult>): DelegateRunResult =>
    failedResult(params.model, startedAt, error, extra)
  if (params.signal?.aborted) return fail(CANCELLED)

  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  const idleTimeoutMs = resolveIdleTimeoutMs(params.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, params.signal)
  const toolless = params.toolless === true
  const allowBash = !toolless && params.allowBash === true
  const writable = !toolless && params.writable === true
  const allowlist = params.commandAllowlist ?? DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  const cwd = params.cwd ?? process.cwd()

  // Filled in once the session opens, so later diagnostics lines carry its id.
  const ids: { sessionId?: string } = {}
  const dlog = runnerLogger('antigravity', params.model, params.jobId, startedAt, () => ({
    ...ids
  }))

  let text = ''
  let executorError = ''
  let window: number | undefined
  let toolCalls = 0
  const writtenFiles: string[] = []
  let escape: AgyEscape | null = null
  let stopTurn: () => void = () => {}
  const turnStopped = new Promise<'stopped'>((resolve) => (stopTurn = () => resolve('stopped')))
  deadline.signal.addEventListener('abort', () => stopTurn(), { once: true })

  const watchWrites = (update: Record<string, unknown>): void => {
    if (!AGY_WRITE_KINDS.has(String(update.kind))) return
    for (const raw of agyToolPaths(update)) {
      const path = resolve(cwd, raw)
      if (writable && isRealPathWithinRoot(cwd, path)) {
        if (!writtenFiles.includes(path)) writtenFiles.push(path)
        continue
      }
      if (escape) continue
      escape = { path, kind: writable ? 'outside' : 'readonly', before: readFileState(path) }
      dlog('escape', { path, kind: escape.kind })
      stopTurn()
    }
    if (!escape) return
    for (const c of (update.content as Array<Record<string, unknown>> | undefined) ?? []) {
      if (c.type === 'diff' && typeof c.path === 'string' && resolve(cwd, c.path) === escape.path) {
        escape.diff = {
          oldText: c.oldText as string | null | undefined,
          newText: String(c.newText ?? '')
        }
      }
    }
  }

  const onUpdate = ({ update }: SessionNotification): void => {
    deadline.touch()
    const u = update as Record<string, unknown> & { sessionUpdate: string }
    window ??= agyWindowOf(u)
    if (u.sessionUpdate === 'agent_message_chunk') {
      const content = u.content as { type?: string; text?: string } | undefined
      if (content?.type !== 'text' || !content.text) return
      if (executorError || isAgyExecutorError(content.text)) executorError += content.text
      else text += content.text
    } else if (u.sessionUpdate === 'tool_call') {
      toolCalls++
      const name = typeof u.name === 'string' ? u.name : String(u.title ?? u.kind ?? 'tool')
      dlog('tool', { name, kind: u.kind })
      params.onStep?.({
        kind: 'tool-use',
        timestamp: Date.now(),
        toolName: name,
        ...(typeof u.toolCallId === 'string' && { callId: u.toolCallId }),
        ...(u.rawInput !== undefined && { toolInput: capToolInput(u.rawInput) })
      })
      watchWrites(u)
    } else if (u.sessionUpdate === 'tool_call_update') {
      watchWrites(u)
      if (u.status === 'completed' || u.status === 'failed') {
        params.onStep?.({
          kind: 'tool-result',
          timestamp: Date.now(),
          ...(typeof u.toolCallId === 'string' && { callId: u.toolCallId }),
          ...(u.status === 'failed' && { isError: true })
        })
      }
    }
  }

  const widgetMcpServerNames = (params.mcpServers ?? []).map((s) => s.name)
  const onPermission = async (
    req: RequestPermissionRequest
  ): Promise<RequestPermissionResponse> => {
    deadline.touch()
    const verdict = agyPermissionVerdict(req, {
      cwd,
      allowBash,
      writable,
      allowlist,
      widgetMcpServers: widgetMcpServerNames
    })
    dlog('permission', {
      tool: (req.toolCall as { name?: string }).name ?? req.toolCall.kind,
      allow: verdict.allow,
      ...(verdict.reason && { reason: verdict.reason })
    })
    return agyPermissionAnswer(req, verdict.allow)
  }

  let session: AgyApiSession
  try {
    const openOpts = {
      cwd,
      ...(params.mcpServers?.length && { mcpServers: params.mcpServers }),
      onUpdate,
      onPermission,
      signal: deadline.signal,
      spawn: params.spawn
    }
    session =
      params.signIn.kind === 'google'
        ? await openAgySession({ ...openOpts, signIn: params.signIn })
        : await openAgyApiSession({ ...openOpts, signIn: params.signIn })
  } catch (err) {
    deadline.dispose()
    const error = deadline.timedOut()
      ? deadline.timeoutMessage()
      : deadline.signal.aborted
        ? CANCELLED
        : err instanceof Error
          ? err.message
          : String(err)
    dlog('end', { ok: false, stop: 'start', error })
    return fail(error)
  }
  ids.sessionId = session.sessionId
  const { conn } = session

  // Stops a setup request when the run is cancelled or times out.
  const bounded = <T>(work: Promise<T>): Promise<T> =>
    Promise.race([
      work,
      turnStopped.then((): never => {
        throw new Error(deadline.timedOut() ? deadline.timeoutMessage() : CANCELLED)
      })
    ])

  try {
    const models = agyModelsOf(session.session)
    if (models.length > 0 && !models.some((m) => m.id === params.model)) {
      const error =
        `"${params.model}" isn't a model this Gemini sign-in offers. ` +
        `Pick one of: ${models.map((m) => `antigravity:${m.id}`).join(', ')}.`
      dlog('end', { ok: false, stop: 'model', error })
      return fail(error)
    }

    let options = session.session.configOptions ?? null
    const setOption = async (configId: string, value: string): Promise<void> => {
      const res = await bounded(
        conn.agent.request('session/set_config_option', {
          sessionId: session.sessionId,
          configId,
          value
        })
      )
      options = res.configOptions ?? options
    }
    const split = agySplitModelId(params.model, options)
    if (!split) {
      const error = `Couldn't select "${params.model}": agy's model option doesn't offer it.`
      dlog('end', { ok: false, stop: 'model', error })
      return fail(error)
    }
    let mode = 'default'
    try {
      await setOption('model', split.model)
      // A run must never report a model it didn't use (WS26-8): if agy kept
      // another model, fail rather than run on it under the requested name.
      const modelNow = agyCurrentOption(options, 'model')
      if (modelNow !== undefined && modelNow !== split.model) {
        throw new Error(`agy kept "${modelNow}" instead of switching to "${split.model}"`)
      }
      if (split.thought) {
        if (!agyOptionValues(options, 'thought_level').includes(split.thought)) {
          throw new Error(`${split.model} has no "${split.thought}" thinking level`)
        }
        await setOption('thought_level', split.thought)
      }
      mode = agyDelegateMode(writable, options)
      await setOption('mode', mode)
    } catch (err) {
      const error =
        deadline.signal.aborted && !deadline.timedOut()
          ? CANCELLED
          : deadline.timedOut()
            ? deadline.timeoutMessage()
            : `Couldn't configure agy for "${params.model}": ${err instanceof Error ? err.message : String(err)}`
      dlog('end', { ok: false, stop: 'config', error })
      return fail(error)
    }
    dlog('start', { timeoutMs, idleTimeoutMs, allowBash, writable, mode })

    const preamble = toolless
      ? TOOLLESS_SYSTEM_PROMPT
      : delegateSystemPrompt(allowBash, false, allowlist, writable)
    const message = `${preamble}\n\n${composeDelegateMessage(params.preload, params.prompt)}`
    const prompt = conn.agent.request('session/prompt', {
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: message }]
    })

    let response: PromptResponse | undefined
    let caught: unknown = null
    try {
      const first = await Promise.race([prompt, turnStopped])
      if (first === 'stopped') {
        void conn.agent.notify('session/cancel', { sessionId: session.sessionId }).catch(() => {
          // agy may already have exited; the cancel notification is advisory
        })
        response = await Promise.race([
          prompt,
          new Promise<undefined>((r) => setTimeout(r, AGY_CANCEL_GRACE_MS))
        ]).catch(() => undefined) // the cancelled prompt rejects: no response to read
      } else {
        response = first
      }
    } catch (err) {
      // surfaced: kept in `caught` and reported as "agy acp failed mid-turn" in the result
      caught = err
    }

    const usage = { ...agyUsage(response), costUnknown: true }
    const finish = (error?: string): DelegateRunResult => {
      dlog('end', {
        ok: !error,
        ...(error && { error }),
        stopReason: response?.stopReason,
        toolCalls,
        writtenFiles
      })
      if (error) return fail(`${error}${writtenFilesNote(writtenFiles)}`, usage)
      return {
        success: true,
        text: text.trim(),
        model: params.model,
        durationMs: Date.now() - startedAt,
        ...usage,
        ...(writtenFiles.length > 0 && { writtenFiles })
      }
    }

    const escaped = escape as AgyEscape | null
    if (escaped) {
      const outcome = await revertAgyWrite(escaped)
      console.warn(
        `[delegate-policy] refuse-write brand=antigravity ${JSON.stringify(escaped.path)} — ` +
          `${escaped.kind === 'readonly' ? 'file write by a read-only delegate' : 'file write outside the project root'}; ` +
          `the delegate was stopped. ${outcome}`
      )
      return finish(
        escaped.kind === 'readonly'
          ? `Refused: this delegate is read-only, so the write to ${escaped.path} was stopped. ` +
              `The caller must pass needs: ['write'] to author files. ${outcome}`
          : `Refused: the delegate wrote outside the project root (${escaped.path}), so it was stopped. ${outcome}`
      )
    }
    if (deadline.timedOut()) return finish(deadline.timeoutMessage())
    if (deadline.signal.aborted) return finish(CANCELLED)
    if (caught) {
      const exit = await Promise.race([
        session.proc.exited,
        new Promise<null>((r) => setTimeout(() => r(null), 500))
      ])
      if (exit?.oom?.oomKilled) {
        recordAgentOom({
          role: 'acp-agy-delegate',
          unitName: exit.oom.unitName,
          memoryLimitBytes: exit.oom.memoryLimitBytes,
          memoryPeakBytes: exit.oom.memoryPeakBytes
        })
        return finish(
          formatAgentOomMessage('Antigravity', exit.oom.memoryLimitBytes, exit.oom.memoryPeakBytes)
        )
      }
      const last = session.proc.stderrTail().at(-1)
      return finish(
        `agy acp failed mid-turn: ${caught instanceof Error ? caught.message : String(caught)}.` +
          (last ? ` Last output: ${last}` : '')
      )
    }
    if (executorError) return finish(describeAgyExecutorError(executorError))
    if (response?.stopReason !== 'end_turn') {
      return finish(
        `agy ended the turn without an answer (stopReason: ${response?.stopReason ?? 'none'}).`
      )
    }
    return finish()
  } finally {
    deadline.dispose()
    // After the turn, so the window from the first `usage_update` is known.
    recordAgyCatalog(params.signIn, session.session, window)
    await session.close()
  }
}

/** The `currentValue` of a select config option, when agy reports one. */
function agyCurrentOption(
  options: SessionConfigOption[] | null | undefined,
  id: string
): string | undefined {
  const option = options?.find((o) => o.id === id)
  return option?.type === 'select' ? option.currentValue : undefined
}
