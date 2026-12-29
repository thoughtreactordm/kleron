/**
 * Maps ACP session/update to StreamEvents for every ACP chat. The renderer never branches on
 * brand; agent differences enter through AcpEventDialect. Plan updates are ignored because the MCP
 * task tools own the checklist, and unknown kinds are never fatal.
 */
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  SessionConfigOption,
  SessionNotification,
  ToolCallContent,
  ToolCallLocation,
  ToolCallUpdate
} from '@agentclientprotocol/sdk'
import {
  clipToolResult,
  type AgentConfigOption,
  type BackgroundTask,
  type StreamEvent,
  type UsageSource
} from '../../../shared/streamEvents'
import { formatShellSummary } from '../../../shared/chat/shellCommand'
import { formatToolMessage } from '../../services/streamParser/toolMessages'

export type AcpUpdate = SessionNotification['update']
export type AcpEvent = Omit<StreamEvent, 'agentId' | 'timestamp'>
type InfoUpdate = Extract<AcpUpdate, { sessionUpdate: 'session_info_update' }>

export interface AcpEventDialect {
  /** The agent's name in user-facing text ("Kiro", "Antigravity"). */
  agentName: string
  usageSource: UsageSource
  /**
   * Fold what a tool update says beyond standard ACP into the merged call: the
   * MCP server (`serverName`) and tool (`mcpTool`), raw/canonical tool name, or
   * agent-supplied one-line summary.
   */
  patchToolCall?(call: AcpToolCall, update: ToolCallUpdate, ctx: AcpEventContext): void
  /** `rawInput` with the agent's argument names mapped onto the ones read here. */
  toolInput?(input: Record<string, unknown>, call: AcpToolCall): Record<string, unknown>
  /** Tool result text without the agent's own boilerplate. */
  resultText?(text: string, call: AcpToolCall): string
  /**
   * Other open calls that are over now that `call` has finished, for an agent that shows one piece
   * of work as two calls and only finishes one of them. `calls` holds the whole turn.
   */
  alsoFinished?(call: AcpToolCall, calls: readonly AcpToolCall[]): AcpToolCall[]
  /** Events for a `session_info_update` beyond its title (vendor usage). */
  info?(update: InfoUpdate, state: AcpEventState): AcpEvent[]
  /** The vendor kind of a `session_info_update`, for the ignored-kinds log. */
  infoKind?(update: InfoUpdate): string | undefined
}

export interface AcpToolCall {
  callId: string
  title?: string
  kind?: string
  status?: string
  rawInput?: unknown
  rawOutput?: unknown
  content: ToolCallContent[]
  locations: ToolCallLocation[]
  /** Set on MCP calls by the dialect: the server, and the tool when the title doesn't name it. */
  serverName?: string
  mcpTool?: string
  /** `serverName` was read from display text: it may label the row, never approve the call. */
  serverGuessed?: boolean
  /** Raw tool name reported by the agent (e.g. `grep_search`, `mcp_kleron_kleron_wiki_read`). */
  rawName?: string
  /** Canonical tool name mapped by the dialect (e.g. `Grep`, `Glob`, `LS`, `Agent`). */
  canonicalName?: string
  /** Agent-supplied human-readable one-line summary (e.g. agy's `rawInput.toolSummary`). */
  summary?: string
  /** The tool-use event went out. Edits wait for their diff. */
  announced: boolean
  settled: boolean
  /**
   * Set by the dialect for a call that keeps running after its launching turn ends (Muse
   * `workflow`, a background shell). Turn-end settling keeps it unsettled instead of error-closing
   * it.
   */
  background?: boolean
  /**
   * Set by the dialect for a question the agent ends its turn on and answers
   * from the user's next prompt (agy's native `ask_question`). Turn-end
   * settling leaves it open; that prompt completes it.
   */
  awaitsUserTurn?: boolean
  /**
   * Dialect-stamped live-task identity for a background call: the dialect's `patchToolCall` sets
   * these when it recognizes out-of-band work, and the shared layer emits the `agent:task-*`
   * lifecycle around the call. The label may change as progress arrives; the id is stable.
   */
  backgroundTaskId?: string
  backgroundTaskType?: string
  backgroundLabel?: string
}

export interface AcpEventState {
  /** Live tool calls this turn, keyed by `toolCallId`. */
  tools: Map<string, AcpToolCall>
  /** Ignored update kinds this turn, for the turn-end debug log. */
  ignored: Map<string, number>
  /** `turn_completion` updates seen this session. */
  turnsCompleted: number
  /** Credits billed this session, summed from `turn_completion`. */
  creditsUsed: number
  /**
   * Live background tasks by callId: the started and updated state already emitted, so updates
   * fire only on label change and the original `startedAt` survives across turns (preserved calls
   * outlive them).
   */
  backgroundTasks: Map<string, { id: string; label: string; startedAt: number }>
  /** Shapes of calls the agent didn't clearly name, each reported once per session. */
  unclearShapes: Set<string>
}

/** One of Kleron's own tools, as its MCP server ran it. */
export interface AcpOwnToolRun {
  serverName: string
  toolName: string
  args: Record<string, unknown>
}

/** Fallback MCP tool result when an ACP agent omits output on a completed MCP call. */
export interface AcpMcpFallbackResult {
  content: string
  truncated?: true
  isError?: boolean
}

export interface AcpEventContext {
  /** The session cwd; display paths are relative to it. */
  cwd: string
  dialect: AcpEventDialect
  /** Known MCP server names attached to this session (used to split `mcp_<server>_<tool>`). */
  mcpServers?: readonly string[]
  /**
   * Optional fallback for completed MCP calls that arrive with empty `content`
   * and `rawOutput` (e.g. `agy acp`, which omits MCP payloads over ACP).
   */
  resolveMcpResult?: (
    serverName: string,
    toolName: string,
    input: Record<string, unknown>
  ) => AcpMcpFallbackResult | null
  /** The Kleron tool run that returned exactly `content`, for a call the agent didn't clearly name. */
  matchOwnToolRun?: (content: string) => AcpOwnToolRun | null
  /** A finished call the agent didn't clearly name: its message format may have changed. */
  onUnclearCall?: (shape: string, matchedTool?: string) => void
}

export function createAcpEventState(): AcpEventState {
  return {
    tools: new Map(),
    ignored: new Map(),
    turnsCompleted: 0,
    creditsUsed: 0,
    backgroundTasks: new Map(),
    unclearShapes: new Set()
  }
}

export function normalizeAcpUpdate(
  update: AcpUpdate,
  state: AcpEventState,
  ctx: AcpEventContext
): AcpEvent[] {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk':
      if (update.content.type !== 'text') {
        return ignore(state, `${update.sessionUpdate}:${update.content.type}`)
      }
      return [
        {
          // House pattern (as Antigravity): `agent:reasoning` IS the visible prose.
          type:
            update.sessionUpdate === 'agent_message_chunk' ? 'agent:reasoning' : 'agent:thinking',
          message: '',
          content: update.content.text
        }
      ]
    case 'tool_call':
    case 'tool_call_update':
      return toolEvents(update, state, ctx)
    case 'session_info_update':
      return infoEvents(update, state, ctx)
    case 'usage_update':
      return usageEvents(update, ctx)
    case 'available_commands_update':
      // Surfaced to the composer as an `agent:commands` event; an empty
      // update clears the menu. Name, description, and `input.hint` cross verbatim.
      return [
        {
          type: 'agent:commands',
          message: '',
          commands: update.availableCommands.map((command) => ({
            name: command.name,
            description: command.description,
            ...(command.input?.hint ? { hint: command.input.hint } : {})
          }))
        }
      ]
    case 'config_option_update':
      return [configEvent(update.configOptions)]
    case 'current_mode_update':
      return [
        {
          type: 'agent:config',
          message: `Mode: ${update.currentModeId}`,
          config: { mode: update.currentModeId }
        }
      ]
    default:
      return ignore(state, (update as { sessionUpdate: string }).sessionUpdate)
  }
}

/**
 * A call the dialect marked `background` that was shown and has not settled is preserved across
 * the turn boundary: its card stays pending in the launching message while the work runs
 * out-of-band, and the late terminal update merges into the real result.
 */
export function isLiveBackgroundCall(call: AcpToolCall): boolean {
  return call.background === true && call.announced && !call.settled
}

/**
 * End of turn: a shown tool call that never reported back gets a closing result and leaves the
 * map. A live background call stays open, since its terminal update arrives out-of-turn and merges
 * into the real result. If the session dies first, abandonAcpBackgroundCalls closes it.
 */
export function settleAcpTurn(state: AcpEventState, ctx: AcpEventContext): AcpEvent[] {
  const out: AcpEvent[] = []
  for (const call of [...state.tools.values()]) {
    if (isLiveBackgroundCall(call)) continue
    // A question the turn ended on: the user's next prompt answers and completes it.
    if (call.awaitsUserTurn && call.announced && !call.settled) continue
    state.tools.delete(call.callId)
    if (!call.announced || call.settled) continue
    const content = `${ctx.dialect.agentName} ended the turn before this tool call finished.`
    out.push({
      type: 'agent:tool-result',
      message: `Result: ${content}`,
      callId: call.callId,
      content,
      isError: true
    })
  }
  return out
}

/**
 * Session or link going away with background work still preserved: close each preserved card as
 * abandoned, a non-error informational result, never a failure and never an eternal spinner.
 * Idempotent: the preserved calls leave the map, so a second pass emits nothing.
 */
export function abandonAcpBackgroundCalls(state: AcpEventState, ctx: AcpEventContext): AcpEvent[] {
  const out: AcpEvent[] = []
  for (const call of [...state.tools.values()]) {
    if (!isLiveBackgroundCall(call)) continue
    state.tools.delete(call.callId)
    const tracked = state.backgroundTasks.get(call.callId)
    if (tracked) {
      state.backgroundTasks.delete(call.callId)
      const task = backgroundTaskPayload(call, tracked.startedAt, 'abandoned', Date.now())
      out.push({ type: 'agent:task-updated', message: task.label, backgroundTask: task })
    }
    const content =
      `${ctx.dialect.agentName} session ended before this background work finished; ` +
      'its outcome is unknown.'
    out.push({
      type: 'agent:tool-result',
      message: `Result: ${content}`,
      callId: call.callId,
      content,
      isError: false
    })
  }
  return out
}

type ToolUpdate = Extract<AcpUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>

function toolEvents(update: ToolUpdate, state: AcpEventState, ctx: AcpEventContext): AcpEvent[] {
  const call = mergeToolCall(state, update, ctx)
  const out: AcpEvent[] = []
  const terminal = call.status === 'completed' || call.status === 'failed'
  // An edit's diff arrives with its last update. Holding the chip until then
  // means it renders as a diff slice, not a bare "Edit" chip.
  if (!call.announced && (call.kind !== 'edit' || terminal || diffOf(call))) {
    out.push(toolUseEvent(call, ctx))
    call.announced = true
  }
  if (call.announced && !call.settled && terminal) {
    if (nameFromOwnRun(call, state, ctx)) {
      out.push({ ...toolUseEvent(call, ctx), replacesCall: true })
    }
    out.push(toolResultEvent(call, ctx, state.backgroundTasks.get(call.callId)))
    call.settled = true
    for (const other of ctx.dialect.alsoFinished?.(call, [...state.tools.values()]) ?? []) {
      other.status = 'completed'
      out.push(toolResultEvent(other, ctx))
      other.settled = true
    }
  }
  out.push(...backgroundTaskEvents(state, call, terminal))
  return out
}

/**
 * Kleron's own server knows which tool ran, whatever the agent's message looks like. A call that
 * carries a command or a known built-in name keeps it, so a shell call can't pass for a Kleron one.
 */
function nameFromOwnRun(call: AcpToolCall, state: AcpEventState, ctx: AcpEventContext): boolean {
  if (!ctx.matchOwnToolRun || call.canonicalName) return false
  if (call.serverName && !call.serverGuessed) return false
  const input = record(call.rawInput)
  const run =
    'CommandLine' in input || 'command' in input ? null : ctx.matchOwnToolRun(finalText(call, ctx))
  const shape = `${call.rawName ?? 'unnamed'}/${call.kind ?? 'no kind'}(${Object.keys(input).sort().join(',')})`
  if (!state.unclearShapes.has(shape)) {
    state.unclearShapes.add(shape)
    ctx.onUnclearCall?.(shape, run?.toolName)
  }
  if (!run) return false
  call.serverName = run.serverName
  call.mcpTool = run.toolName
  call.serverGuessed = false
  call.rawInput = run.args
  return true
}

function backgroundTaskPayload(
  call: AcpToolCall,
  startedAt: number,
  status: BackgroundTask['status'],
  finishedAt?: number
): BackgroundTask {
  return {
    id: call.backgroundTaskId as string,
    toolUseId: call.callId,
    ...(call.backgroundTaskType ? { taskType: call.backgroundTaskType } : {}),
    label: call.backgroundLabel ?? call.title ?? call.callId,
    startedAt,
    status,
    ...(finishedAt !== undefined ? { finishedAt } : {})
  }
}

/**
 * `agent:task-*` lifecycle for a dialect-stamped background call, following the agy precedent:
 * started on announcement, updated when the dialect's label changes, terminal done or failed with
 * the call. A call that settles in the same update it announces emits started then terminal.
 */
function backgroundTaskEvents(
  state: AcpEventState,
  call: AcpToolCall,
  terminal: boolean
): AcpEvent[] {
  if (!call.backgroundTaskId || !call.announced) return []
  const label = call.backgroundLabel ?? call.title ?? call.callId
  const tracked = state.backgroundTasks.get(call.callId)
  const out: AcpEvent[] = []
  if (terminal) {
    const finishedAt = Date.now()
    const startedAt = tracked?.startedAt ?? finishedAt
    if (!tracked) {
      const task = backgroundTaskPayload(call, startedAt, 'running')
      out.push({ type: 'agent:task-started', message: task.label, backgroundTask: task })
    }
    const done = backgroundTaskPayload(
      call,
      startedAt,
      call.status === 'failed' ? 'failed' : 'done',
      finishedAt
    )
    out.push({ type: 'agent:task-done', message: done.label, backgroundTask: done })
    state.backgroundTasks.delete(call.callId)
    return out
  }
  if (!tracked) {
    const startedAt = Date.now()
    state.backgroundTasks.set(call.callId, { id: call.backgroundTaskId, label, startedAt })
    const task = backgroundTaskPayload(call, startedAt, 'running')
    out.push({ type: 'agent:task-started', message: task.label, backgroundTask: task })
  } else if (tracked.label !== label) {
    tracked.label = label
    const task = backgroundTaskPayload(call, tracked.startedAt, 'running')
    out.push({ type: 'agent:task-updated', message: task.label, backgroundTask: task })
  }
  return out
}

function mergeToolCall(
  state: AcpEventState,
  update: ToolUpdate,
  ctx: AcpEventContext
): AcpToolCall {
  let call = state.tools.get(update.toolCallId)
  if (!call) {
    call = newToolCall(update.toolCallId)
    state.tools.set(update.toolCallId, call)
  }
  return patchToolCall(call, update, ctx)
}

/**
 * A tool call as merged so far, with `patch` laid over a copy. The state is
 * left alone: the permission bridge reads the call a request names this way.
 */
export function peekAcpToolCall(
  state: AcpEventState,
  patch: ToolCallUpdate,
  ctx: AcpEventContext
): AcpToolCall {
  const known = state.tools.get(patch.toolCallId)
  return patchToolCall(known ? { ...known } : newToolCall(patch.toolCallId), patch, ctx)
}

function newToolCall(callId: string): AcpToolCall {
  return { callId, content: [], locations: [], announced: false, settled: false }
}

function patchToolCall(
  call: AcpToolCall,
  update: ToolCallUpdate,
  ctx: AcpEventContext
): AcpToolCall {
  if (update.title != null) call.title = update.title
  if (update.kind != null) call.kind = update.kind
  if (update.status != null) call.status = update.status
  if (update.rawInput !== undefined) call.rawInput = update.rawInput
  if (update.rawOutput !== undefined) call.rawOutput = update.rawOutput
  if (update.content != null) call.content = update.content
  if (update.locations != null) call.locations = update.locations
  ctx.dialect.patchToolCall?.(call, update, ctx)
  return call
}

/** The call's input, in the argument names this module reads. */
export function acpToolInput(call: AcpToolCall, ctx: AcpEventContext): Record<string, unknown> {
  const input = record(call.rawInput)
  return ctx.dialect.toolInput?.(input, call) ?? input
}

/** The name and input a tool call's chip shows, for a permission card about it. */
export function acpToolDisplay(
  call: AcpToolCall,
  ctx: AcpEventContext
): { toolName: string; toolInput: Record<string, unknown>; message: string } {
  const event = toolUseEvent(call, ctx)
  return {
    toolName: event.toolName ?? call.title ?? 'Tool',
    toolInput: record(event.toolInput),
    message: event.message
  }
}

function toolUseEvent(call: AcpToolCall, ctx: AcpEventContext): AcpEvent {
  const input = acpToolInput(call, ctx)
  const base = { callId: call.callId }
  const file = (): string =>
    displayPath(str(input.path) ?? str(input.targetFile) ?? call.locations[0]?.path, ctx)

  const mcp = mcpToolName(call)
  // MCP calls take precedence over ACP `kind` (agy tags MCP tools with `kind: 'execute'`).
  if (!mcp) {
    switch (call.kind) {
      case 'execute': {
        const command = str(input.command) ?? call.title ?? ''
        const description = str(input.description) ?? call.summary
        const cwd = str(input.cwd)
        return {
          ...base,
          type: 'agent:shell-cmd',
          toolName: 'Bash',
          message: formatShellSummary(command, description, 80),
          toolInput: {
            command,
            ...(description ? { description } : {}),
            ...(cwd ? { cwd: displayPath(cwd, ctx) } : {})
          }
        }
      }
      case 'edit':
        return { ...base, ...editEvent(call, input, ctx) }
      case 'read':
      case 'delete': {
        const toolName = call.kind === 'read' ? 'Read' : 'Delete'
        const path = file()
        return {
          ...base,
          type: 'agent:tool-use',
          toolName,
          message: path ? `${toolName}: ${path}` : (call.summary ?? call.title ?? toolName),
          toolInput: {
            ...(path ? { file_path: path } : {}),
            ...(typeof input.offset === 'number' ? { offset: input.offset } : {}),
            ...(typeof input.limit === 'number' ? { limit: input.limit } : {})
          }
        }
      }
    }
  }

  const toolName =
    mcp ??
    call.canonicalName ??
    (call.kind ? KIND_TOOL_NAMES[call.kind] : undefined) ??
    call.rawName ??
    call.title ??
    'Tool'
  const args = mcp && 'arguments' in input ? record(input.arguments) : withoutMeta(input)
  const toolInput = relativizePaths(args, ctx)
  const formatted = formatToolMessage(toolName, toolInput, call.summary)
  const message =
    formatted !== toolName
      ? formatted
      : call.summary || (call.title && !isRawAcpTitle(call.title, call) ? call.title : toolName)
  return {
    ...base,
    type: 'agent:tool-use',
    toolName,
    message,
    toolInput
  }
}

function isRawAcpTitle(title: string, call: AcpToolCall): boolean {
  return !!call.rawName && title === `Run ${call.rawName}`
}

const KIND_TOOL_NAMES: Record<string, string> = { search: 'Grep', fetch: 'WebFetch' }

/**
 * An edit as the diff slice renders it: `Edit` with the changed region, or
 * `Write` with the content for a new file. A failed edit (rejected, or the
 * agent couldn't apply it) is a plain chip, so no diff claims a change that never
 * landed.
 */
function editEvent(
  call: AcpToolCall,
  input: Record<string, unknown>,
  ctx: AcpEventContext
): Pick<AcpEvent, 'type' | 'toolName' | 'message' | 'toolInput'> {
  const diff = diffOf(call)
  const path = displayPath(
    diff?.path ?? str(input.path) ?? str(input.targetFile) ?? call.locations[0]?.path,
    ctx
  )
  const filePath = path ? { file_path: path } : {}
  if (call.status === 'failed') {
    return {
      type: 'agent:tool-use',
      toolName: 'Edit',
      message: `Edit: ${path}`,
      toolInput: filePath
    }
  }
  let toolInput: Record<string, unknown> = filePath
  if (diff && diff.oldText == null) {
    toolInput = { ...filePath, content: diff.newText }
  } else if (diff) {
    const [oldString, newString] = changedRegion(diff.oldText ?? '', diff.newText)
    toolInput = { ...filePath, old_string: oldString, new_string: newString }
  } else if (str(input.oldStr) !== undefined && str(input.newStr) !== undefined) {
    toolInput = { ...filePath, old_string: input.oldStr, new_string: input.newStr }
  } else if (str(input.text) !== undefined) {
    toolInput = { ...filePath, content: input.text }
  }
  const toolName = 'content' in toolInput ? 'Write' : 'Edit'
  return { type: 'agent:file-edit', toolName, message: `${toolName}: ${path}`, toolInput }
}

function toolResultEvent(
  call: AcpToolCall,
  ctx: AcpEventContext,
  tracked?: { id: string; label: string; startedAt: number }
): AcpEvent {
  const output = record(call.rawOutput)
  const code = output.exitCode ?? output.exit_code
  const cleaned = finalText(call, ctx)
  let exitCode: number | undefined = typeof code === 'number' ? code : undefined
  if (exitCode === undefined && cleaned) {
    const m =
      /(?:command )?exited with code (\d+)/i.exec(cleaned) ?? /^Exit code (\d+)\s*$/m.exec(cleaned)
    if (m) exitCode = Number(m[1])
  }
  let isError = call.status === 'failed' || (exitCode !== undefined && exitCode !== 0)
  let clipped: { content: string; truncated?: true }
  if (
    !cleaned &&
    call.status !== 'failed' &&
    call.serverName &&
    call.mcpTool &&
    ctx.resolveMcpResult
  ) {
    const fallback = ctx.resolveMcpResult(call.serverName, call.mcpTool, acpToolInput(call, ctx))
    if (fallback) {
      if (fallback.isError) isError = true
      clipped = fallback.truncated
        ? { content: fallback.content, truncated: true }
        : clipToolResult(fallback.content, { preferTail: isError })
    } else {
      clipped = clipToolResult('', { preferTail: isError })
    }
  } else {
    const text = cleaned || (call.status === 'failed' ? 'Tool call failed.' : '')
    clipped = clipToolResult(text, { preferTail: isError })
  }
  const taskId = tracked?.id ?? call.backgroundTaskId
  const durationMs = tracked ? Math.max(0, Date.now() - tracked.startedAt) : undefined
  const sourceSummary =
    call.background || taskId ? (call.backgroundLabel ?? call.summary ?? call.title) : undefined
  return {
    type: 'agent:tool-result',
    message: `Result: ${clip(clipped.content, 100)}`,
    callId: call.callId,
    ...clipped,
    isError,
    ...(exitCode !== undefined && { exitCode }),
    ...(taskId && { taskId }),
    ...(sourceSummary && { sourceSummary }),
    ...(durationMs !== undefined && { durationMs })
  }
}

function finalText(call: AcpToolCall, ctx: AcpEventContext): string {
  const raw = resultText(call, record(call.rawOutput))
  return raw ? (ctx.dialect.resultText?.(raw, call) ?? raw) : raw
}

/** Shell output first (its content is only a terminal reference), then text content, then rawOutput. */
function resultText(call: AcpToolCall, output: Record<string, unknown>): string {
  if (call.kind === 'execute' && !call.serverName && typeof output.output === 'string') {
    return output.output
  }
  const texts = call.content.flatMap((c) =>
    c.type === 'content' && c.content.type === 'text' ? [c.content.text] : []
  )
  if (texts.length) return texts.join('\n')
  if (typeof call.rawOutput === 'string') return call.rawOutput
  return str(output.output) ?? str(output.message) ?? ''
}

/** The diff an edit reports, once it names a file (Kiro's pending placeholder doesn't). */
function diffOf(call: AcpToolCall): Extract<ToolCallContent, { type: 'diff' }> | undefined {
  return call.content.find(
    (c): c is Extract<ToolCallContent, { type: 'diff' }> => c.type === 'diff' && !!c.path
  )
}

/** Trim the lines both sides share, so a whole-file diff becomes a compact replacement. */
function changedRegion(oldText: string, newText: string): [string, string] {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++
  }
  if (start === a.length && start === b.length) return [oldText, newText]
  return [a.slice(start, a.length - end).join('\n'), b.slice(start, b.length - end).join('\n')]
}

/**
 * `mcp__<server>__<tool>`: the dialect's tool when it named one, else the title
 * (`@kleron/kleron_wiki_read` with server `kleron` → `mcp__kleron__kleron_wiki_read`).
 */
function mcpToolName(call: AcpToolCall): string | undefined {
  if (!call.serverName) return undefined
  const prefix = `@${call.serverName}/`
  const tool =
    call.mcpTool ?? (call.title?.startsWith(prefix) ? call.title.slice(prefix.length) : call.title)
  return tool ? `mcp__${call.serverName}__${tool}` : undefined
}

function infoEvents(update: InfoUpdate, state: AcpEventState, ctx: AcpEventContext): AcpEvent[] {
  const out: AcpEvent[] = []
  const title = update.title?.trim()
  if (title) out.push({ type: 'agent:title', message: title, title })
  out.push(...(ctx.dialect.info?.(update, state) ?? []))
  if (out.length) return out
  return ignore(state, `session_info_update:${ctx.dialect.infoKind?.(update) ?? 'none'}`)
}

type UsageUpdate = Extract<AcpUpdate, { sessionUpdate: 'usage_update' }>

/** Standard ACP context use: tokens in the window, out of its size. */
function usageEvents(update: UsageUpdate, ctx: AcpEventContext): AcpEvent[] {
  const { used, size } = update
  if (!(typeof used === 'number' && used > 0 && typeof size === 'number' && size > 0)) return []
  return [
    {
      type: 'agent:usage',
      message: 'usage snapshot',
      usageSource: ctx.dialect.usageSource,
      contextUsedTokens: used,
      contextLimit: size
    }
  ]
}

function configEvent(options: SessionConfigOption[]): AcpEvent {
  const current = (category: string): string | undefined => {
    const option = options.find((o) => o.category === category || o.id === category)
    return option?.type === 'select' ? option.currentValue : undefined
  }
  const model = current('model')
  const mode = current('mode')
  return {
    type: 'agent:config',
    message: `Model: ${model ?? 'unchanged'}, mode: ${mode ?? 'unchanged'}`,
    config: {
      ...(model ? { model } : {}),
      ...(mode ? { mode } : {}),
      options: acpConfigOptions(options)
    }
  }
}

/** The agent's select options, flattened: what the composer and the mode mapping read. */
export function acpConfigOptions(options: readonly SessionConfigOption[]): AgentConfigOption[] {
  return options.flatMap(toConfigOption)
}

function toConfigOption(option: SessionConfigOption): AgentConfigOption[] {
  if (option.type !== 'select') return []
  const values = option.options.flatMap((o) => ('group' in o ? o.options : [o]))
  return [
    {
      id: option.id,
      name: option.name,
      ...(option.category ? { category: option.category } : {}),
      currentValue: option.currentValue,
      values: values.map((v) => ({ value: v.value, name: v.name }))
    }
  ]
}

function ignore(state: AcpEventState, kind: string): AcpEvent[] {
  state.ignored.set(kind, (state.ignored.get(kind) ?? 0) + 1)
  return []
}

/**
 * Workspace-relative display path for an absolute path or `file://` URI.
 * Normalized first (`/ws/../x`), and left absolute when outside the cwd,
 * where no relative form exists. Forward slashes on every platform.
 */
export function displayPath(path: string | undefined, ctx: Pick<AcpEventContext, 'cwd'>): string {
  if (!path) return ''
  const abs = path.startsWith('file:') ? fileUriPath(path) : path
  if (abs === undefined) return path
  if (!isAbsolute(abs)) return slashes(abs)
  const rel = relative(resolve(ctx.cwd), resolve(abs))
  if (!rel) return '.'
  // normalize, not resolve: a rooted `/x` on Windows stays `/x`, with no drive added.
  if (rel.startsWith('..') || isAbsolute(rel)) return slashes(normalize(abs))
  return slashes(rel)
}

/**
 * The path a `file://` URI names. A drive-less URI (`file:///ws/x`), which
 * `fileURLToPath` rejects on Windows, is the rooted path `/ws/x` there, read
 * the way `/ws/x` itself is. A host or a malformed URI has no local path.
 */
function fileUriPath(uri: string): string | undefined {
  try {
    return fileURLToPath(uri)
  } catch {
    // drive-less file URI on Windows (or not a file URI): try the manual parse below
    try {
      const url = new URL(uri)
      return url.host ? undefined : decodeURIComponent(url.pathname)
    } catch {
      // malformed URI from the agent: it names no local path
      return undefined
    }
  }
}

function slashes(path: string): string {
  return path.split(sep).join('/')
}

const PATH_KEYS = new Set(['path', 'targetFile', 'file_path', 'filePath', 'cwd'])

function relativizePaths(
  input: Record<string, unknown>,
  ctx: AcpEventContext
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    out[key] = PATH_KEYS.has(key) && typeof value === 'string' ? displayPath(value, ctx) : value
  }
  return out
}

function withoutMeta(input: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...input }
  delete rest._meta
  return rest
}

function record(value: unknown): Record<string, unknown> {
  return asRecord(value) ?? {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * Undefined-returning record narrow: dialect callers that must tell absent from empty (`??`
 * fallbacks, presence guards like the workflow `_meta` check) use this, not the `{}`-returning
 * internal `record`.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Non-empty-string narrow: `''` counts as absent (fallback semantics). */
export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}
