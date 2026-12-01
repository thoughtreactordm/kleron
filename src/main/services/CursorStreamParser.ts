// ---------------------------------------------------------------------------
// CursorStreamParser — the Cursor `agent` CLI's stream-json
// ---------------------------------------------------------------------------
// Cursor's stream-json is Claude's (system/init, assistant, user, result) plus
// its own top-level `tool_call`, `thinking`, `tool_use` and `tool_result`
// events, so this parser is `ClaudeStreamParser` with those handlers added.
// Cursor flags only. Electron-free.

import type { StreamEvent } from '../../shared/streamEvents'
import { clipToolResult } from '../../shared/streamEvents'
import { ClaudeStreamParser } from './ClaudeStreamParser'
import {
  FILE_EDIT_TOOLS,
  extractTextContent,
  formatToolMessage,
  toolEventType
} from './streamParser/toolMessages'

/** Map from Cursor's camelCase `fooToolCall` key to a canonical tool name. */
const CURSOR_TOOL_MAP: Record<string, string> = {
  readToolCall: 'Read',
  editToolCall: 'Edit',
  writeToolCall: 'Write',
  bashToolCall: 'Bash',
  listDirToolCall: 'list_dir',
  grepToolCall: 'Grep',
  globToolCall: 'Glob',
  searchToolCall: 'Search',
  codebaseSearchToolCall: 'codebase_search',
  mcpToolCall: 'mcp_tool'
}

/** Extract a canonical tool name from the Cursor `tool_call` wrapper. */
function cursorToolName(tc: Record<string, unknown>): string {
  for (const key of Object.keys(tc)) {
    if (key === 'toolCallId' || key === 'startedAtMs' || key === 'completedAtMs') continue
    if (key === 'hookAdditionalContexts') continue
    const mapped = CURSOR_TOOL_MAP[key]
    if (mapped) return mapped
    // Unknown tool — strip trailing "ToolCall" and capitalise
    return key.replace(/ToolCall$/, '') || key
  }
  return 'unknown'
}

/** Extract args from the Cursor `tool_call` wrapper (the inner `args` object). */
function cursorToolArgs(tc: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const key of Object.keys(tc)) {
    const inner = tc[key]
    if (inner && typeof inner === 'object' && 'args' in (inner as object)) {
      return (inner as { args?: Record<string, unknown> }).args
    }
  }
  return undefined
}

/**
 * Build a `buildEditSliceDiff`-consumable toolInput from a completed Cursor
 * edit `tool_call`. Cursor's `result.success` carries `afterFullFileContent`
 * and (for updates) `beforeFullFileContent`; mapping those onto
 * `content` + `before_content` reuses the existing snapshot-diff path so the
 * edit renders as a real inline diff slice. Returns a bare `{ file_path }`
 * chip payload when the snapshot is absent, or null when there's no path.
 */
function cursorEditPayload(tc: Record<string, unknown>): Record<string, unknown> | null {
  for (const key of Object.keys(tc)) {
    const inner = tc[key]
    if (!inner || typeof inner !== 'object') continue
    const rec = inner as Record<string, unknown>
    if (!('args' in rec) && !('result' in rec)) continue
    const args = rec.args as Record<string, unknown> | undefined
    const success = (rec.result as Record<string, unknown> | undefined)?.success as
      Record<string, unknown> | undefined
    const filePath =
      (typeof success?.path === 'string' ? success.path : undefined) ??
      (typeof args?.path === 'string' ? args.path : undefined)
    if (!filePath) return null
    const after = success?.afterFullFileContent
    if (typeof after === 'string') {
      const before = success?.beforeFullFileContent
      // Always set the before_content key (null → new file) so
      // buildEditSliceDiff takes the snapshot branch rather than the
      // write-tool heuristic.
      return {
        file_path: filePath,
        content: after,
        before_content: typeof before === 'string' ? before : null
      }
    }
    return { file_path: filePath }
  }
  return null
}

/**
 * A completed Cursor tool that never ran or failed: a hook's deny comes back
 * as `rejected` (shell) or `permissionDenied` (MCP), a failure as `error`.
 */
function cursorToolFailed(tc: Record<string, unknown>): boolean {
  for (const key of Object.keys(tc)) {
    const result = (tc[key] as Record<string, unknown> | undefined)?.result
    if (!result || typeof result !== 'object') continue
    return 'rejected' in result || 'permissionDenied' in result || 'error' in result
  }
  return false
}

/** Extract the result content from a completed Cursor `tool_call`. */
function cursorToolResult(tc: Record<string, unknown>): unknown {
  for (const key of Object.keys(tc)) {
    const inner = tc[key] as Record<string, unknown> | undefined
    if (!inner || typeof inner !== 'object') continue
    const result = inner.result as Record<string, unknown> | undefined
    if (!result) continue
    // Success path: { result: { success: { content: "..." } } }
    const success = result.success as Record<string, unknown> | undefined
    if (success) return success.content ?? success
    // Error path
    const error = result.error as Record<string, unknown> | undefined
    if (error) return error.message ?? error
    return result
  }
  return undefined
}

export class CursorStreamParser extends ClaudeStreamParser {
  /** Accumulates thinking deltas until `thinking/completed`. */
  private thinkingBuffer = ''

  constructor(...args: ConstructorParameters<typeof ClaudeStreamParser>) {
    super(...args)
    this.handlers.set('tool_call', (o) => this.onToolCall(o))
    this.handlers.set('thinking', (o) => this.onThinking(o))
    this.handlers.set('tool_use', (o) => this.onToolUse(o))
    this.handlers.set('tool_result', (o) => this.onToolResult(o))
  }

  /**
   * Cursor `agent` CLI stream-json tool events: the tool name is a key inside
   * the `tool_call` object (e.g. `readToolCall`, `editToolCall`).
   */
  private onToolCall(obj: Record<string, unknown>): StreamEvent[] {
    const callId = obj.call_id as string | undefined
    const tc = obj.tool_call as Record<string, unknown> | undefined
    if (!tc) return []
    const name = cursorToolName(tc)

    if (obj.subtype === 'started') {
      // File-edit tools carry no before/after in the `started` frame — only
      // `{ path, streamContent }`, which `buildEditSliceDiff` can't consume.
      // Defer them to the `completed` frame, whose result carries the
      // before/after snapshots, so the edit renders as a real inline diff
      // slice instead of a bare chip.
      if (FILE_EDIT_TOOLS.has(name)) return []
      const args = cursorToolArgs(tc)
      return [
        this.makeEvent(toolEventType(name), formatToolMessage(name, args), {
          toolName: name,
          toolInput: args,
          callId
        })
      ]
    }

    if (obj.subtype === 'completed') {
      // Promote a completed file edit into a diff-slice-capable file-edit
      // event using Cursor's before/after snapshots. Emitted here (not on
      // `started`) because only the completed frame carries them.
      if (FILE_EDIT_TOOLS.has(name)) {
        const payload = cursorEditPayload(tc)
        if (payload) {
          return [
            this.makeEvent('agent:file-edit', formatToolMessage(name, payload), {
              toolName: name,
              toolInput: payload,
              callId
            })
          ]
        }
      }
      const result = cursorToolResult(tc)
      const content = typeof result === 'string' ? result : JSON.stringify(result)
      return [
        this.makeEvent(
          'agent:tool-result',
          `Result: ${content.slice(0, 100)}${content.length > 100 ? '…' : ''}`,
          {
            callId,
            toolName: name,
            ...clipToolResult(content),
            isError: cursorToolFailed(tc)
          }
        )
      ]
    }
    return []
  }

  /** Cursor `agent` CLI streaming thinking deltas, shown whole at `completed`. */
  private onThinking(obj: Record<string, unknown>): StreamEvent[] {
    if (obj.subtype === 'delta') {
      const text = obj.text as string | undefined
      if (!text) return []
      this.thinkingBuffer += text
      return []
    }
    if (obj.subtype === 'completed') {
      const full = this.thinkingBuffer
      this.thinkingBuffer = ''
      if (!full) return []
      const preview = full.slice(0, 150)
      return [
        this.makeEvent('agent:thinking', `Thinking: ${preview}${full.length > 150 ? '…' : ''}`, {
          content: full
        })
      ]
    }
    return []
  }

  /** Top-level tool_use (Cursor format). */
  private onToolUse(obj: Record<string, unknown>): StreamEvent[] {
    const name = (obj.tool as string) ?? (obj.name as string) ?? 'unknown tool'
    const evType = toolEventType(name)
    return [
      this.makeEvent(evType, formatToolMessage(name, obj.input as Record<string, unknown>), {
        toolName: name,
        toolInput: obj.input,
        callId: obj.id as string
      })
    ]
  }

  /** Top-level tool_result (Cursor format; Claude wraps its results in `user` lines). */
  private onToolResult(obj: Record<string, unknown>): StreamEvent[] {
    const content = extractTextContent(obj.content)
    const isError = (obj.is_error as boolean) ?? false
    return [
      this.makeEvent(
        'agent:tool-result',
        `Result: ${content.slice(0, 100)}${content.length > 100 ? '\u2026' : ''}`,
        {
          callId: obj.tool_use_id as string,
          ...clipToolResult(content),
          isError
        }
      )
    ]
  }
}
