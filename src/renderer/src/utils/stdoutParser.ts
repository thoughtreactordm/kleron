import { useCapabilitiesStore } from '../stores/capabilities'
import type { StreamEvent } from '@shared/streamEvents'
import { isExecutorStreamTerminalId } from '@shared/executors'
import { useTerminalStore } from '../stores/terminal'
import { useChatStore } from '../stores/chat'
import { useUsageStore } from '../stores/usage'

/** Event types whose chat routing is meaningless — raw unparseable PTY output,
 * plus usage snapshots which are routed to the usage store instead.
 */
const NON_CHAT_EVENTS = new Set(['agent:raw', 'agent:usage'])

/** Stream event types that carry chat-relevant content. Other types (e.g.
 * `agent:cost-update`) are handled by their own store subscriptions.
 */
const CHAT_ROUTED_EVENTS = new Set([
  'agent:started',
  'agent:reasoning',
  'agent:tool-use',
  'agent:tool-progress',
  'agent:tool-result',
  'agent:thinking',
  'agent:file-edit',
  'agent:shell-cmd',
  'agent:complete',
  'agent:error',
  'agent:warning',
  'agent:handoff',
  'agent:artifact',
  'agent:screenshot',
  'agent:background-complete',
  'agent:compaction',
  'turn:start',
  'turn:end',
  'turn:waiting'
])

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

let cleanupFn: (() => void) | null = null

/**
 * Initialize the stdout parser. Call once from App.vue on mount.
 *
 * - Listens for typed StreamEvents from the main-process StreamParserService
 *   via the `parser:event` IPC channel and routes them to the chat store.
 * - Buffers raw terminal data for the terminal output display.
 * - Routes usage snapshots / replay costs to the usage store for the cost HUD.
 *
 * Run-level aggregation (the Agents panel) subscribes to the same parser IPC
 * channels independently in `stores/agentRuns.ts`.
 */
export function initStdoutParser(): void {
  if (cleanupFn) return

  const terminalStore = useTerminalStore()
  const chatStore = useChatStore()
  const usageStore = useUsageStore()

  // Single listener for raw terminal data — buffers output for the terminal display.
  const unsubBuffer = window.api.onTerminalData(({ id, data }) => {
    terminalStore.appendOutput(id, data)
  })

  // Main-process parser events — typed StreamEvents via IPC
  const unsubParser = window.api.onParserEvent((event: StreamEvent) => {
    // Executor turns (e.g. artifact Refine) reuse the stream transport with
    // synthetic `exec-*` conversation ids. LocalAgentExecutor already aggregates those events;
    // routing them into chat would create phantom bubbles and FK-fail on
    // persist (no conversations row).
    if (isExecutorStreamTerminalId(event.agentId)) return

    if (event.codexModels) useCapabilitiesStore().codexModels = event.codexModels
    // Usage snapshots feed the chat HUD only. Replay events must not stamp the
    // conversation's live snapshot; route them to replay cost tracking instead (F14).
    if (event.type === 'agent:usage') {
      if (chatStore.isReplayTerminal(event.agentId)) {
        if (event.costUsd != null || event.turnCount != null) {
          usageStore.ingestReplayCost(event.agentId, event.costUsd, event.turnCount)
        }
        return
      }
      // A sharp context drop with no native compaction reported is a silent
      // one (spec-chat-compaction CC9): route it like the harness had said so.
      const detected = usageStore.ingest(event)
      if (detected) chatStore.ingestStreamEvent(detected)
      return
    }

    // E2: track replay turn completions and fresh session starts for the cost HUD.
    if (chatStore.isReplayTerminal(event.agentId)) {
      if (event.type === 'agent:started') {
        // New CLI session — reset any prior replay cost for this conversation
        usageStore.resetReplayCost(event.agentId)
      } else if (event.type === 'turn:end') {
        usageStore.incrementReplayTurnCount(event.agentId)
      }
    }

    // Permission requests (can_use_tool) — route to the owning conversation's
    // queue regardless of focus so concurrent sessions each surface their own
    // prompts. The CLI blocks the turn until we answer.
    if (event.type === 'agent:permission-request') {
      if (event.permission) chatStore.ingestPermissionRequest(event.agentId, event.permission)
      return
    }

    // An agent's own title and model/mode changes belong to the conversation,
    // not the streaming bubble, so they land whether or not it is focused.
    if (event.type === 'agent:title') {
      if (event.title) void chatStore.applyAgentTitle(event.agentId, event.title)
      return
    }
    if (event.type === 'agent:config') {
      if (event.config) chatStore.ingestAgentConfig(event.agentId, event.config)
      return
    }
    if (event.type === 'agent:commands') {
      chatStore.ingestAgentCommands(event.agentId, event.commands ?? [])
      return
    }

    // Skip event types with no chat-relevant content.
    if (NON_CHAT_EVENTS.has(event.type)) return
    if (!CHAT_ROUTED_EVENTS.has(event.type)) return

    // Route events to chat store for streaming agent messages.
    // Completion/error/turn-lifecycle events must always be routed so that
    // completeAgentMessage (and MCQ injection) runs even if a new
    // terminal has become active before this event arrived. turn:start is
    // always routed so stream-session ID propagation works.
    const alwaysRoute =
      event.type === 'agent:complete' ||
      event.type === 'agent:error' ||
      // A preserved background call's late terminal result arrives with no
      // turn active (WS31-13); ingest routes it into the launching message
      // by callId, and drops it there if no message owns the call.
      event.type === 'agent:tool-result' ||
      // Explicit background completions bypass `hasActiveTerminal` to ensure they are routed
      // even when the turn is no longer active (e.g., after `turn:end`).
      event.type === 'agent:background-complete' ||
      // A compaction is the conversation's whether or not a turn is open on it.
      event.type === 'agent:compaction' ||
      event.type === 'turn:end' ||
      event.type === 'turn:waiting' ||
      event.type === 'turn:start'
    if (alwaysRoute || chatStore.hasActiveTerminal(event.agentId)) {
      chatStore.ingestStreamEvent(event)
    }
  })

  // Per-agent cost updates: route replay costs to the usage store so the HUD
  // can show a summary (E2). Run-level cost aggregation lives in agentRuns.
  const unsubCost = window.api.onParserCost((cost) => {
    if (chatStore.isReplayTerminal(cost.agentId)) {
      usageStore.ingestReplayCost(cost.agentId, cost.costUsd)
    }
  })

  cleanupFn = () => {
    unsubBuffer()
    unsubParser()
    unsubCost()
  }
}

/**
 * Tear down stdout parser subscriptions. Safe to call multiple times.
 */
export function destroyStdoutParser(): void {
  cleanupFn?.()
  cleanupFn = null
}
