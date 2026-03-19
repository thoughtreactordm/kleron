import { useTimelineStore } from '../stores/timeline'
import { useTerminalStore } from '../stores/terminal'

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

/**
 * Extracts plain text from a Claude stream-json assistant message.
 * The `message.content` array contains typed blocks; we only care about text.
 */
function extractAssistantText(content: unknown[]): string {
  return content
    .filter((b): b is { type: 'text'; text: string } => (b as { type: string }).type === 'text')
    .map((b) => b.text)
    .join('')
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

/**
 * Process a single parsed stream-json object from Claude `--print --output-format stream-json`.
 * Returns a timeline event payload or null if the event should be ignored.
 */
function processStreamEvent(
  event: Record<string, unknown>
): { type: 'agent:output' | 'agent:tool-use'; message: string } | null {
  const eventType = event.type as string | undefined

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
      const text = extractAssistantText(msg.content).trim()
      if (!text) return null
      return {
        type: 'agent:output',
        message: text.slice(0, 300)
      }
    }

    case 'result': {
      const cost = event.total_cost_usd as number | undefined
      const duration = event.duration_ms as number | undefined
      const parts: string[] = ['Agent finished']
      if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
      if (cost != null) parts.push(`$${cost.toFixed(4)}`)
      return {
        type: 'agent:output',
        message: parts.join(' — ')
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
        const trimmed = line.trim()
        if (!trimmed) continue

        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(trimmed)
        } catch {
          continue
        }

        const result = processStreamEvent(parsed)
        if (result) {
          timelineStore.addEvent({
            type: result.type,
            terminalId: id,
            agentLabel: tab.agentId,
            message: result.message
          })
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
