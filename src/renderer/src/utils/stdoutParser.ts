import type { TimelineEventType } from '../types/timeline'
import type { StreamEvent, AgentCostData, HandoffData } from '@shared/streamEvents'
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
// Map StreamEvent types → TimelineEventType
// ---------------------------------------------------------------------------

const STREAM_TO_TIMELINE: Record<string, TimelineEventType> = {
  'agent:started': 'agent:started',
  'agent:reasoning': 'agent:reasoning',
  'agent:tool-use': 'agent:tool-use',
  'agent:tool-result': 'agent:tool-result',
  'agent:thinking': 'agent:thinking',
  'agent:file-edit': 'agent:file-edit',
  'agent:shell-cmd': 'agent:shell-cmd',
  'agent:cost-update': 'agent:cost-update',
  'agent:complete': 'agent:complete',
  'agent:error': 'agent:error',
  'agent:handoff': 'agent:handoff'
}

/** Event types too noisy for the timeline — raw unparseable PTY output. */
const TIMELINE_SUPPRESSED = new Set(['agent:raw'])

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

let cleanupFn: (() => void) | null = null

/**
 * Initialize the stdout parser. Call once from App.vue on mount.
 *
 * - Listens for typed StreamEvents from the main-process StreamParserService
 *   via the `parser:event` IPC channel and maps them to timeline events.
 * - Buffers raw terminal data for the terminal output display.
 * - Confirm-mode terminals: regex heuristic for agent start banners.
 */
export function initStdoutParser(): void {
  if (cleanupFn) return

  const timelineStore = useTimelineStore()
  const terminalStore = useTerminalStore()

  // Buffer raw terminal data for display (all terminals)
  const unsubBuffer = window.api.onTerminalData(({ id, data }) => {
    terminalStore.appendOutput(id, data)
  })

  // Confirm-mode heuristic — detect agent start banners in interactive terminals
  const unsubConfirm = window.api.onTerminalData(({ id, data }) => {
    const tab = terminalStore.allTabs.find((t) => t.id === id)
    if (!tab?.agentId || tab.executionMode !== 'confirm') return

    const matched = AGENT_START_PATTERNS.some((pattern) => pattern.test(data))
    if (!matched) return

    timelineStore.addEvent({
      type: 'agent:output',
      terminalId: id,
      agentLabel: tab.agentId,
      message: data.trim().slice(0, 200)
    })
  })

  // Main-process parser events — typed StreamEvents via IPC
  const unsubParser = window.api.onParserEvent((event: StreamEvent) => {
    // Skip noisy event types that would spam the timeline
    if (TIMELINE_SUPPRESSED.has(event.type)) return

    const timelineType = STREAM_TO_TIMELINE[event.type]
    if (!timelineType) return

    const tab = terminalStore.allTabs.find((t) => t.id === event.agentId)

    timelineStore.addEvent({
      type: timelineType,
      terminalId: event.agentId,
      agentLabel: event.agentLabel ?? tab?.agentId,
      message: event.message,
      worktreeId: tab?.worktreeId,
      ...(event.costUsd != null && { costUsd: event.costUsd }),
      ...(event.inputTokens != null && { inputTokens: event.inputTokens }),
      ...(event.outputTokens != null && { outputTokens: event.outputTokens })
    })
  })

  // Per-agent cost updates from main process
  const unsubCost = window.api.onParserCost((cost: AgentCostData) => {
    timelineStore.updateAgentCost(cost)
  })

  // Structured handoff data on agent completion
  const unsubHandoff = window.api.onParserHandoff((handoff: HandoffData) => {
    timelineStore.storeHandoff(handoff)
  })

  cleanupFn = () => {
    unsubBuffer()
    unsubConfirm()
    unsubParser()
    unsubCost()
    unsubHandoff()
  }
}

/**
 * Tear down stdout parser subscriptions. Safe to call multiple times.
 */
export function destroyStdoutParser(): void {
  cleanupFn?.()
  cleanupFn = null
}
