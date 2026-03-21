import type { TimelineEventType } from '../types/timeline'
import { useTimelineStore } from '../stores/timeline'
import { useTerminalStore } from '../stores/terminal'
import { stripAnsi } from './terminalTitleParser'

// ---------------------------------------------------------------------------
// Confirm-mode: regex heuristics for interactive TUI banners
// ---------------------------------------------------------------------------

const AGENT_START_PATTERNS: RegExp[] = [
  /Welcome to Claude Code/i,
  /claude\s+v?\d+\.\d+/i,
  /Composer\s+v?\d+\.\d+/i
]

// ---------------------------------------------------------------------------
// Auto-mode: stream-json line parser
// ---------------------------------------------------------------------------

/** Tool names that map to agent:file-edit events. */
const FILE_EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** Tool names that map to agent:shell-cmd events. */
const SHELL_CMD_TOOLS = new Set(['Bash'])

/**
 * Format a human-readable message for a tool_use block.
 * File-edit tools show the file path; shell tools show the truncated command.
 */
function formatToolMessage(name: string, input: Record<string, unknown> | undefined): string {
  if (FILE_EDIT_TOOLS.has(name)) {
    const filePath = (input?.path ?? input?.file_path ?? '') as string
    return `${name}: ${filePath || 'file'}`
  }
  if (SHELL_CMD_TOOLS.has(name)) {
    const cmd = (input?.command ?? '') as string
    return `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '\u2026' : ''}`
  }
  return name
}

function summarizeToolUse(event: Record<string, unknown>): string {
  // Claude: tool_use with event.tool / event.name
  const claude = (event.tool as string) ?? (event.name as string)
  if (claude) return claude
  // Cursor: tool_call with tool_call.readToolCall | tool_call.writeToolCall
  const tc = event.tool_call as Record<string, unknown> | undefined
  if (tc?.readToolCall) return 'read'
  if (tc?.writeToolCall) return 'write'
  if (tc?.function) {
    const fn = tc.function as { name?: string }
    return fn.name ?? 'function'
  }
  return 'unknown tool'
}

type ParsedEventResult = {
  type: TimelineEventType
  message: string
  costUsd?: number
  inputTokens?: number
  outputTokens?: number
}

/**
 * Process a single parsed stream-json object from Claude `--print --output-format stream-json`.
 * Returns one or more timeline event payloads, or null if the event should be ignored.
 *
 * The `assistant` event can contain multiple content blocks (thinking, text, tool_use) —
 * returns an array so every block produces a discrete timeline event.
 */
function processStreamEvent(
  event: Record<string, unknown>
): ParsedEventResult | ParsedEventResult[] | null {
  const eventType = event.type as string | undefined

  // Unwrap stream_event envelope from Claude CLI
  if (eventType === 'stream_event') {
    const inner = event.event as Record<string, unknown> | undefined
    if (!inner) return null
    return processStreamEvent(inner)
  }

  switch (eventType) {
    case 'tool_call':
      // Cursor uses tool_call; Claude uses tool_use
      return {
        type: 'agent:tool-use',
        message: summarizeToolUse(event)
      }

    case 'tool_use':
      return {
        type: 'agent:tool-use',
        message: summarizeToolUse(event)
      }

    case 'assistant': {
      const msg = event.message as { content?: unknown[] } | undefined
      if (!msg?.content) return null

      const results: ParsedEventResult[] = []

      for (const block of msg.content) {
        const b = block as {
          type: string
          text?: string
          thinking?: string
          name?: string
          input?: Record<string, unknown>
        }

        if (b.type === 'thinking' && b.thinking) {
          const preview = b.thinking.slice(0, 150)
          results.push({
            type: 'agent:thinking',
            message: `Thinking: ${preview}${b.thinking.length > 150 ? '\u2026' : ''}`
          })
        } else if (b.type === 'tool_use' && b.name) {
          const evType: TimelineEventType = FILE_EDIT_TOOLS.has(b.name)
            ? 'agent:file-edit'
            : SHELL_CMD_TOOLS.has(b.name)
              ? 'agent:shell-cmd'
              : 'agent:tool-use'
          results.push({ type: evType, message: formatToolMessage(b.name, b.input) })
        } else if (b.type === 'text' && b.text?.trim()) {
          results.push({ type: 'agent:output', message: b.text.trim().slice(0, 300) })
        }
      }

      return results.length > 0 ? results : null
    }

    case 'result': {
      const cost = event.total_cost_usd as number | undefined
      const duration = event.duration_ms as number | undefined
      const usage = event.usage as { input_tokens?: number; output_tokens?: number } | undefined
      const parts: string[] = ['Agent finished']
      if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
      if (cost != null) parts.push(`$${cost.toFixed(4)}`)
      return {
        type: 'agent:complete' as TimelineEventType,
        message: parts.join(' \u2014 '),
        costUsd: cost,
        inputTokens: usage?.input_tokens,
        outputTokens: usage?.output_tokens
      }
    }

    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

let cleanupFn: (() => void) | null = null

/**
 * Initialize the stdout parser. Call once from App.vue on mount.
 *
 * - Auto-mode terminals: buffers newline-delimited JSON, parses each line,
 *   and emits structured timeline events.
 * - Confirm-mode terminals: regex heuristic for agent start banners.
 *
 * terminal:exit → agent:complete / agent:error events are handled by
 * useTerminalStore to avoid duplicates.
 */
export function initStdoutParser(): void {
  if (cleanupFn) return

  const timelineStore = useTimelineStore()
  const terminalStore = useTerminalStore()

  // Per-terminal line buffer for incomplete JSON lines
  const lineBuffers = new Map<string, string>()

  const unsubBuffer = window.api.onTerminalData(({ id, data }) => {
    terminalStore.appendOutput(id, data)
  })

  const unsubData = window.api.onTerminalData(({ id, data }) => {
    const tab = terminalStore.allTabs.find((t) => t.id === id)
    if (!tab?.agentId) return

    if (tab.executionMode === 'auto') {
      // Buffer and split on newlines — PTY chunks don't align with JSON lines
      const buf = (lineBuffers.get(id) ?? '') + data
      const lines = buf.split('\n')
      // Last element is either empty (line ended with \n) or an incomplete line
      lineBuffers.set(id, lines.pop()!)

      for (const line of lines) {
        // Strip ANSI escape codes injected by PTY (ConPTY on Windows)
        const trimmed = stripAnsi(line).trim()
        if (!trimmed) continue

        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(trimmed)
        } catch (e) {
          console.warn('[stdoutParser] Failed to parse stream-json line:', trimmed.slice(0, 120), e)
          continue
        }

        const result = processStreamEvent(parsed)
        if (result) {
          const results = Array.isArray(result) ? result : [result]
          for (const r of results) {
            timelineStore.addEvent({
              type: r.type,
              terminalId: id,
              agentLabel: tab.agentId,
              message: r.message,
              worktreeId: tab.worktreeId,
              ...(r.costUsd != null && { costUsd: r.costUsd }),
              ...(r.inputTokens != null && { inputTokens: r.inputTokens }),
              ...(r.outputTokens != null && { outputTokens: r.outputTokens })
            })
          }
        }
      }
    } else {
      // Confirm mode — legacy regex heuristics
      const matched = AGENT_START_PATTERNS.some((pattern) => pattern.test(data))
      if (!matched) return

      timelineStore.addEvent({
        type: 'agent:output',
        terminalId: id,
        agentLabel: tab.agentId,
        message: data.trim().slice(0, 200)
      })
    }
  })

  // Clean up line buffers when terminals exit
  const unsubExit = window.api.onTerminalExit(({ id }) => {
    lineBuffers.delete(id)
  })

  cleanupFn = () => {
    unsubBuffer()
    unsubData()
    unsubExit()
    lineBuffers.clear()
  }
}

/**
 * Tear down stdout parser subscriptions. Safe to call multiple times.
 */
export function destroyStdoutParser(): void {
  cleanupFn?.()
  cleanupFn = null
}
