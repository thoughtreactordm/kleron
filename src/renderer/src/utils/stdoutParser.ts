import { useTimelineStore } from '../stores/timeline'
import { useTerminalStore } from '../stores/terminal'

/**
 * Phase 1 heuristic patterns for recognized agent start signals.
 * Only chunks matching one of these patterns emit a timeline event.
 * Calibrated against Claude Code and Composer CLI output — update as real
 * samples are gathered.
 */
const AGENT_START_PATTERNS: RegExp[] = [
  /Welcome to Claude Code/i,
  /claude\s+v?\d+\.\d+/i, // e.g. "claude 1.2.3" version header
  /Composer\s+v?\d+\.\d+/i // e.g. "Composer v1.5.0"
]

let cleanupFn: (() => void) | null = null

/**
 * Initialize the stdout parser. Call once from App.vue on mount.
 *
 * Subscribes to terminal:data events and emits a single agent:output
 * Timeline event when a recognized agent banner is detected in a chunk.
 * Ordinary stdout lines produce no events.
 *
 * Note: terminal:exit → agent:complete / agent:error events are handled
 * by useTerminalStore to avoid duplicates.
 */
export function initStdoutParser(): void {
  if (cleanupFn) return // guard: already initialized

  const timelineStore = useTimelineStore()
  const terminalStore = useTerminalStore()

  const unsubData = window.api.onTerminalData(({ id, data }) => {
    // Only inspect agent terminals — plain terminals are not signal sources
    const tab = terminalStore.tabs.find((t) => t.id === id)
    if (!tab?.agentId) return

    const matched = AGENT_START_PATTERNS.some((pattern) => pattern.test(data))
    if (!matched) return

    timelineStore.addEvent({
      type: 'agent:output',
      terminalId: id,
      agentLabel: tab.agentId,
      message: data.trim().slice(0, 200)
    })
  })

  cleanupFn = unsubData
}

/**
 * Tear down stdout parser subscriptions. Safe to call multiple times.
 */
export function destroyStdoutParser(): void {
  cleanupFn?.()
  cleanupFn = null
}
