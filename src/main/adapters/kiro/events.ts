/**
 * ACP `session/update` → Kleron StreamEvents (spec `kiro-cli-acp-integration`,
 * "ACP-to-StreamEvent normalization", KIRO-3).
 *
 * Kiro turns render through the paths every brand already uses (prose,
 * thinking, tool chips, diff slices, shell chips, usage HUD), so the renderer
 * never branches on the Kiro brand. Tools are named the way the renderer
 * already recognises them (`Read`, `Edit`, `Write`, `Bash`, `mcp__<server>__<tool>`)
 * and every path is workspace-relative. ACP diff paths are `file://` URIs;
 * none survive into an event.
 *
 * Pure apart from the per-entry {@link KiroEventState} it patches: tool updates
 * are patches, merged by `toolCallId` until the call settles.
 *
 * Deliberately ignored, counted for the turn-end debug log:
 * - `plan`: Kiro's `taskSource` is `'mcp'`, so Kleron's checklist comes from
 *   the MCP task tools; a second one from ACP plans would compete with it.
 *   No WS28-1 capture contains a plan update.
 * - `user_message_chunk` (Kleron already has the user's message),
 *   `available_commands_update`, the informational `session_info_update`
 *   kinds, and anything newer than this mapping. Never fatal.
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
  type StreamEvent
} from '../../../shared/streamEvents'
import { kiroMeta, type KiroInfoMeta, type KiroToolMeta } from './types'

export type KiroUpdate = SessionNotification['update']
export type KiroEvent = Omit<StreamEvent, 'agentId' | 'timestamp'>

export interface KiroToolCall {
  callId: string
  title?: string
  kind?: string
  status?: string
  rawInput?: unknown
  rawOutput?: unknown
  content: ToolCallContent[]
  locations: ToolCallLocation[]
  serverName?: string
  /** The tool-use event went out. Edits wait for their diff. */
  announced: boolean
  /** The tool-result event went out. */
  settled: boolean
}

export interface KiroEventState {
  /** Live tool calls this turn, keyed by `toolCallId`. */
  tools: Map<string, KiroToolCall>
  /** Ignored update kinds this turn, for the turn-end debug log. */
  ignored: Map<string, number>
  /** `turn_completion` updates seen this session. */
  turnsCompleted: number
  /** Credits billed this session, summed from `turn_completion`. */
  creditsUsed: number
}

export interface KiroEventContext {
  /** The session cwd; display paths are relative to it. */
  cwd: string
}

export function createKiroEventState(): KiroEventState {
  return { tools: new Map(), ignored: new Map(), turnsCompleted: 0, creditsUsed: 0 }
}

export function normalizeKiroUpdate(
  update: KiroUpdate,
  state: KiroEventState,
  ctx: KiroEventContext
): KiroEvent[] {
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
      return infoEvents(update, state)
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
 * End of turn: any tool call that was shown but never reported back gets an
 * error result so its card stops spinning, and the tool map is cleared.
 */
export function settleKiroTurn(state: KiroEventState): KiroEvent[] {
  const out: KiroEvent[] = []
  for (const call of state.tools.values()) {
    if (!call.announced || call.settled) continue
    const content = 'Kiro ended the turn before this tool call finished.'
    out.push({
      type: 'agent:tool-result',
      message: `Result: ${content}`,
      callId: call.callId,
      content,
      isError: true
    })
  }
  state.tools.clear()
  return out
}

// ── Tool calls ───────────────────────────────────────────────────────────────

type ToolUpdate = Extract<KiroUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>

function toolEvents(update: ToolUpdate, state: KiroEventState, ctx: KiroEventContext): KiroEvent[] {
  const call = mergeToolCall(state, update)
  const out: KiroEvent[] = []
  const terminal = call.status === 'completed' || call.status === 'failed'
  // An edit's diff arrives with its last update. Holding the chip until then
  // means it renders as a diff slice, not a bare "Edit" chip.
  if (!call.announced && (call.kind !== 'edit' || terminal || diffOf(call))) {
    out.push(toolUseEvent(call, ctx))
    call.announced = true
  }
  if (call.announced && !call.settled && terminal) {
    out.push(toolResultEvent(call))
    call.settled = true
  }
  return out
}

function mergeToolCall(state: KiroEventState, update: ToolUpdate): KiroToolCall {
  let call = state.tools.get(update.toolCallId)
  if (!call) {
    call = newToolCall(update.toolCallId)
    state.tools.set(update.toolCallId, call)
  }
  return patchToolCall(call, update)
}

/**
 * A tool call as merged so far, with `patch` laid over a copy. The state is
 * left alone: the permission bridge reads the call a request names this way.
 */
export function peekKiroToolCall(state: KiroEventState, patch: ToolCallUpdate): KiroToolCall {
  const known = state.tools.get(patch.toolCallId)
  return patchToolCall(known ? { ...known } : newToolCall(patch.toolCallId), patch)
}

function newToolCall(callId: string): KiroToolCall {
  return { callId, content: [], locations: [], announced: false, settled: false }
}

function patchToolCall(call: KiroToolCall, update: ToolCallUpdate): KiroToolCall {
  if (update.title != null) call.title = update.title
  if (update.kind != null) call.kind = update.kind
  if (update.status != null) call.status = update.status
  if (update.rawInput !== undefined) call.rawInput = update.rawInput
  if (update.rawOutput !== undefined) call.rawOutput = update.rawOutput
  if (update.content != null) call.content = update.content
  if (update.locations != null) call.locations = update.locations
  const serverName = kiroMeta<KiroToolMeta>(update)?.serverName
  if (typeof serverName === 'string') call.serverName = serverName
  return call
}

/** The name and input a tool call's chip shows, for a permission card about it. */
export function kiroToolDisplay(
  call: KiroToolCall,
  ctx: KiroEventContext
): { toolName: string; toolInput: Record<string, unknown>; message: string } {
  const event = toolUseEvent(call, ctx)
  return {
    toolName: event.toolName ?? call.title ?? 'Tool',
    toolInput: record(event.toolInput),
    message: event.message
  }
}

function toolUseEvent(call: KiroToolCall, ctx: KiroEventContext): KiroEvent {
  const input = record(call.rawInput)
  const base = { callId: call.callId }
  const file = (): string =>
    displayPath(str(input.path) ?? str(input.targetFile) ?? call.locations[0]?.path, ctx)

  switch (call.kind) {
    case 'execute': {
      const command = str(input.command) ?? call.title ?? ''
      const cwd = str(input.cwd)
      return {
        ...base,
        type: 'agent:shell-cmd',
        toolName: 'Bash',
        message: `Shell: ${clip(command, 80)}`,
        toolInput: {
          command,
          ...(str(input.description) ? { description: str(input.description) } : {}),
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
        message: path ? `${toolName}: ${path}` : (call.title ?? toolName),
        toolInput: {
          ...(path ? { file_path: path } : {}),
          ...(typeof input.offset === 'number' ? { offset: input.offset } : {}),
          ...(typeof input.limit === 'number' ? { limit: input.limit } : {})
        }
      }
    }
  }

  const mcp = mcpToolName(call)
  const toolName =
    mcp ?? (call.kind ? KIND_TOOL_NAMES[call.kind] : undefined) ?? call.title ?? 'Tool'
  const args = mcp && 'arguments' in input ? record(input.arguments) : withoutMeta(input)
  return {
    ...base,
    type: 'agent:tool-use',
    toolName,
    message: call.title ?? toolName,
    toolInput: relativizePaths(args, ctx)
  }
}

const KIND_TOOL_NAMES: Record<string, string> = { search: 'Grep', fetch: 'WebFetch' }

/**
 * An edit as the diff slice renders it: `Edit` with the changed region, or
 * `Write` with the content for a new file. A failed edit (rejected, or Kiro
 * couldn't apply it) is a plain chip, so no diff claims a change that never
 * landed.
 */
function editEvent(
  call: KiroToolCall,
  input: Record<string, unknown>,
  ctx: KiroEventContext
): Pick<KiroEvent, 'type' | 'toolName' | 'message' | 'toolInput'> {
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

function toolResultEvent(call: KiroToolCall): KiroEvent {
  const output = record(call.rawOutput)
  const exitCode = typeof output.exitCode === 'number' ? output.exitCode : undefined
  const isError = call.status === 'failed' || (exitCode !== undefined && exitCode !== 0)
  const text = resultText(call, output) || (call.status === 'failed' ? 'Tool call failed.' : '')
  const clipped = clipToolResult(text)
  return {
    type: 'agent:tool-result',
    message: `Result: ${clip(clipped.content, 100)}`,
    callId: call.callId,
    ...clipped,
    isError,
    ...(exitCode !== undefined && { exitCode })
  }
}

/** Shell output first (its content is only a terminal reference), then text content, then rawOutput. */
function resultText(call: KiroToolCall, output: Record<string, unknown>): string {
  if (call.kind === 'execute' && typeof output.output === 'string') return output.output
  const texts = call.content.flatMap((c) =>
    c.type === 'content' && c.content.type === 'text' ? [c.content.text] : []
  )
  if (texts.length) return texts.join('\n')
  if (typeof call.rawOutput === 'string') return call.rawOutput
  return str(output.output) ?? str(output.message) ?? ''
}

/** The diff an edit reports, once it names a file (Kiro's pending placeholder doesn't). */
function diffOf(call: KiroToolCall): Extract<ToolCallContent, { type: 'diff' }> | undefined {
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

/** `@kleron/kleron_wiki_read` with server `kleron` → `mcp__kleron__kleron_wiki_read`. */
function mcpToolName(call: KiroToolCall): string | undefined {
  if (!call.serverName) return undefined
  const prefix = `@${call.serverName}/`
  const tool = call.title?.startsWith(prefix) ? call.title.slice(prefix.length) : call.title
  return tool ? `mcp__${call.serverName}__${tool}` : undefined
}

// ── Session info, config ────────────────────────────────────────────────────

type InfoUpdate = Extract<KiroUpdate, { sessionUpdate: 'session_info_update' }>

function infoEvents(update: InfoUpdate, state: KiroEventState): KiroEvent[] {
  const out: KiroEvent[] = []
  const title = update.title?.trim()
  if (title) out.push({ type: 'agent:title', message: title, title })
  const kiro = kiroMeta<KiroInfoMeta>(update)
  if (kiro?.kind === 'context_usage') {
    const pct = kiro.contextUsage?.usagePercentage
    if (typeof pct === 'number' && Number.isFinite(pct)) {
      out.push({
        type: 'agent:usage',
        message: 'usage snapshot',
        usageSource: 'kiro',
        contextPercentUsed: pct
      })
    }
  } else if (kiro?.kind === 'turn_completion') {
    state.turnsCompleted++
    const billed = (kiro.promptTurnSummaries ?? []).filter(
      (s) => typeof s.usage === 'number' && Number.isFinite(s.usage)
    )
    const turnCredits = billed.reduce((sum, s) => sum + (s.usage ?? 0), 0)
    state.creditsUsed += turnCredits
    out.push({
      type: 'agent:usage',
      message: 'usage snapshot',
      usageSource: 'kiro',
      turnCount: state.turnsCompleted,
      ...(billed.length && {
        turnCreditsUsed: turnCredits,
        creditsUsed: state.creditsUsed,
        creditUnit: billed[0].unitPlural ?? 'credits'
      })
    })
  }
  if (out.length) return out
  return ignore(state, `session_info_update:${kiro?.kind ?? 'none'}`)
}

function configEvent(options: SessionConfigOption[]): KiroEvent {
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
      options: kiroConfigOptions(options)
    }
  }
}

/** Kiro's select options, flattened: what the composer and the mode mapping read. */
export function kiroConfigOptions(options: readonly SessionConfigOption[]): AgentConfigOption[] {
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

// ── Helpers ─────────────────────────────────────────────────────────────────

function ignore(state: KiroEventState, kind: string): KiroEvent[] {
  state.ignored.set(kind, (state.ignored.get(kind) ?? 0) + 1)
  return []
}

/**
 * Workspace-relative display path for an absolute path or `file://` URI.
 * Normalized first (`/ws/../x`), and left absolute when outside the cwd,
 * where no relative form exists. Forward slashes on every platform.
 */
export function displayPath(path: string | undefined, ctx: KiroEventContext): string {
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
    try {
      const url = new URL(uri)
      return url.host ? undefined : decodeURIComponent(url.pathname)
    } catch {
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
  ctx: KiroEventContext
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
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}
