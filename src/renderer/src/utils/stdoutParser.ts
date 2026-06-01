import type { TimelineEventType } from '../types/timeline'
import type { StreamEvent, AgentCostData, HandoffData } from '@shared/streamEvents'
import { useTimelineStore } from '../stores/timeline'
import { useTerminalStore } from '../stores/terminal'
import { useChatStore } from '../stores/chat'
import { useUsageStore } from '../stores/usage'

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
  'agent:handoff': 'agent:handoff',
  'turn:start': 'turn:start',
  'turn:end': 'turn:end'
}

/** Event types too noisy for the timeline — raw unparseable PTY output, plus
 * usage snapshots which are routed to the usage store instead.
 */
const TIMELINE_SUPPRESSED = new Set(['agent:raw', 'agent:usage'])

// ---------------------------------------------------------------------------
// Chat store event routing
// ---------------------------------------------------------------------------

function routeEventToChat(chatStore: ReturnType<typeof useChatStore>, event: StreamEvent): void {
  const terminalId = event.agentId

  // During history replay (D2 retry), suppress content events so replayed
  // turns don't appear in the chat UI. Lifecycle events still flow through
  // for session-ID capture and turn-completion detection.
  if (chatStore.isReplayingHistory && terminalId === chatStore.replayTerminalId) {
    if (event.type === 'agent:started' || event.type === 'turn:start') {
      if (event.sessionId) chatStore.setClaudeSessionId(event.sessionId, terminalId)
    }
    return
  }

  switch (event.type) {
    case 'agent:started':
    case 'turn:start':
      if (event.sessionId) chatStore.setClaudeSessionId(event.sessionId, terminalId)
      break
    case 'agent:reasoning':
      chatStore.appendPart(terminalId, { type: 'text', text: event.content ?? event.message })
      break
    case 'agent:thinking':
      chatStore.appendPart(terminalId, { type: 'thinking', text: event.content ?? event.message })
      break
    case 'agent:tool-use':
    case 'agent:file-edit':
    case 'agent:shell-cmd': {
      const input = event.toolInput as Record<string, unknown> | undefined
      const filePath =
        event.type === 'agent:file-edit' && input
          ? ((input.file_path ?? input.path ?? input.filePath ?? input.file) as string | undefined)
          : undefined
      chatStore.appendPart(terminalId, {
        type: 'tool-use',
        toolName: event.toolName ?? 'unknown',
        callId: event.callId,
        summary: event.message,
        ...(filePath && { filePath })
      })
      break
    }
    case 'agent:tool-result':
      chatStore.appendPart(terminalId, {
        type: 'tool-result',
        callId: event.callId,
        content: event.content ?? event.message,
        isError: event.isError
      })
      break
    case 'agent:complete':
      chatStore.completeAgentMessage(terminalId, true, 'completed')
      break
    case 'agent:error':
      chatStore.completeAgentMessage(terminalId, true, 'error')
      break
    case 'turn:end':
      chatStore.completeAgentMessage(terminalId, false)
      break
  }
}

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
  const chatStore = useChatStore()
  const usageStore = useUsageStore()

  // Single listener for raw terminal data — buffers output and checks confirm-mode heuristics
  const unsubBuffer = window.api.onTerminalData(({ id, data }) => {
    terminalStore.appendOutput(id, data)

    // Confirm-mode heuristic — detect agent start banners in interactive terminals
    const tab = terminalStore.allTabs.find((t) => t.id === id)
    if (tab?.agentId && tab.executionMode === 'confirm') {
      const matched = AGENT_START_PATTERNS.some((pattern) => pattern.test(data))
      if (matched) {
        timelineStore.addEvent({
          type: 'agent:output',
          terminalId: id,
          agentLabel: tab.agentId,
          message: data.trim().slice(0, 200)
        })
      }
    }
  })

  // Main-process parser events — typed StreamEvents via IPC
  const unsubParser = window.api.onParserEvent((event: StreamEvent) => {
    // Usage snapshots feed the chat HUD, not the timeline.
    if (event.type === 'agent:usage') {
      usageStore.ingest(event)
      return
    }

    // E2: track replay turn completions and fresh session starts for the cost HUD.
    if (chatStore.isReplayingHistory && event.agentId === chatStore.replayTerminalId) {
      if (event.type === 'agent:started') {
        // New CLI session — reset any prior replay cost for this conversation
        usageStore.resetReplayCost(event.agentId)
      } else if (event.type === 'turn:end') {
        usageStore.incrementReplayTurnCount(event.agentId)
      }
    }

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

    // Route events to chat store for streaming agent messages.
    // Completion/error/turn-lifecycle events must always be routed so that
    // completeAgentMessage (and MCQ injection) runs even if a new
    // terminal has become active before this event arrived. turn:start is
    // always routed so stream-session ID propagation works.
    const alwaysRoute =
      event.type === 'agent:complete' ||
      event.type === 'agent:error' ||
      event.type === 'turn:end' ||
      event.type === 'turn:start'
    if (alwaysRoute || chatStore.hasActiveTerminal(event.agentId)) {
      routeEventToChat(chatStore, event)
    }
  })

  // Per-agent cost updates from main process
  const unsubCost = window.api.onParserCost((cost: AgentCostData) => {
    timelineStore.updateAgentCost(cost)
    // Route replay costs to the usage store so the HUD can show a summary (E2)
    if (chatStore.isReplayingHistory && cost.agentId === chatStore.replayTerminalId) {
      usageStore.ingestReplayCost(cost.agentId, cost.costUsd)
    }
  })

  // Structured handoff data on agent completion
  const unsubHandoff = window.api.onParserHandoff((handoff: HandoffData) => {
    timelineStore.storeHandoff(handoff)
  })

  cleanupFn = () => {
    unsubBuffer()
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
