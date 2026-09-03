import type { StreamEvent } from '@shared/streamEvents'
import { isOuroStreamTerminalId } from '@shared/loop'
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
  'agent:tool-result',
  'agent:thinking',
  'agent:file-edit',
  'agent:shell-cmd',
  'agent:complete',
  'agent:error',
  'agent:handoff',
  'agent:artifact',
  'agent:screenshot',
  'turn:start',
  'turn:end',
  'turn:waiting'
])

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
      // A turn that starts with no live streaming bubble is an unsolicited
      // auto-resume (the CLI woke after a background task completed). Recreate
      // the bubble so the resumed content has somewhere to render; no-op for
      // user-initiated turns that already opened one.
      if (event.type === 'turn:start') chatStore.ensureResumeMessage(terminalId)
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
      // The task-tracking tools (TaskCreate / TaskUpdate, plus read-only Task*
      // queries) drive the live checklist above the composer rather than inline
      // chips. Ingest the state-changing ones and suppress every Task* chip.
      if (event.toolName?.startsWith('Task')) {
        if (event.toolName === 'TaskCreate') {
          chatStore.ingestTaskCreate(terminalId, {
            subject: String(input?.subject ?? ''),
            activeForm: input?.activeForm as string | undefined
          })
        } else if (event.toolName === 'TaskUpdate') {
          chatStore.ingestTaskUpdate(terminalId, {
            taskId: String(input?.taskId ?? ''),
            status: input?.status as 'pending' | 'in_progress' | 'completed' | undefined,
            subject: input?.subject as string | undefined,
            activeForm: input?.activeForm as string | undefined
          })
        }
        break
      }
      const filePath =
        event.type === 'agent:file-edit' && input
          ? ((input.file_path ?? input.path ?? input.filePath ?? input.file) as string | undefined)
          : undefined
      chatStore.appendPart(terminalId, {
        type: 'tool-use',
        toolName: event.toolName ?? 'unknown',
        callId: event.callId,
        summary: event.message,
        ...(filePath && { filePath }),
        ...(input && { toolInput: input })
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
    case 'agent:artifact':
      // Inline artifact reference (WS14-7). The panel is routed separately by
      // the `kleron:open-artifact` broadcast — this only lands the card.
      if (event.artifact) {
        chatStore.appendPart(terminalId, {
          type: 'artifact',
          artifactId: event.artifact.id,
          artifactType: event.artifact.type,
          title: event.artifact.title,
          version: event.artifact.version
        })
      }
      break
    case 'agent:screenshot':
      // Inline preview screenshot (WS18-3) — the visible proof the agent really
      // captured the running app. Reuses the `image` transcript part (base64
      // data URI, persists via message_parts) so it renders and survives reload.
      if (event.screenshot) {
        chatStore.appendPart(terminalId, {
          type: 'image',
          dataUri: event.screenshot.dataUri,
          mediaType: event.screenshot.mediaType,
          ...(event.screenshot.caption ? { caption: event.screenshot.caption } : {})
        })
      }
      break
    case 'agent:complete':
      chatStore.completeAgentMessage(terminalId, true, 'completed')
      break
    case 'agent:error':
      if (event.message) {
        chatStore.appendPart(terminalId, { type: 'error', text: event.message })
      }
      chatStore.completeAgentMessage(terminalId, true, 'error')
      break
    case 'turn:end':
      chatStore.completeAgentMessage(terminalId, false)
      break
    case 'turn:waiting':
      // The turn's content is finished, but the CLI is parked on background
      // work and will auto-resume. Close the streaming bubble like turn:end,
      // then record the waiting state so the composer area shows a chip
      // instead of looking idle/done.
      chatStore.completeAgentMessage(terminalId, false)
      chatStore.setBackgroundWaiting(terminalId, event.pendingTasks ?? [])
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
    // Ouro loop turns reuse the stream transport with synthetic `ouro-*`
    // conversation ids. LocalAgentExecutor already aggregates those events;
    // routing them into chat would create phantom bubbles and FK-fail on
    // persist (no conversations row).
    if (isOuroStreamTerminalId(event.agentId)) return

    // Usage snapshots feed the chat HUD only.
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

    // Permission requests (can_use_tool) — route to the owning conversation's
    // queue regardless of focus so concurrent sessions each surface their own
    // prompts. The CLI blocks the turn until we answer.
    if (event.type === 'agent:permission-request') {
      if (event.permission) chatStore.ingestPermissionRequest(event.agentId, event.permission)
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
      event.type === 'turn:end' ||
      event.type === 'turn:waiting' ||
      event.type === 'turn:start'
    if (alwaysRoute || chatStore.hasActiveTerminal(event.agentId)) {
      routeEventToChat(chatStore, event)
    }
  })

  // Per-agent cost updates: route replay costs to the usage store so the HUD
  // can show a summary (E2). Run-level cost aggregation lives in agentRuns.
  const unsubCost = window.api.onParserCost((cost) => {
    if (chatStore.isReplayingHistory && cost.agentId === chatStore.replayTerminalId) {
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
