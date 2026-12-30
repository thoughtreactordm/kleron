// ---------------------------------------------------------------------------
// chatEventNotifier — main fires a chat's notifications when no renderer can (R1-3)
// ---------------------------------------------------------------------------
// "Needs your input" and "Turn finished" are built in the renderer and handed to
// `notify()` (`stores/chat/permissions.ts`). A phone runs that same renderer, but
// `notifications:notify` is a send no device may make — the payload would be the
// device's own words, and the desk is the thing that would show them. So with the
// desktop window closed, which D6 allows, a turn driven from a phone finished in
// silence: the push the person switched on never fired, because the only process
// left running had no part in it.
//
// Main sees the two events it needs on the same `parser:event` tap R1-10 writes
// the reply row from, and `chatNotifyRequest` is shared, so this is the renderer's
// own request built in main and passed to the same `notify()`. It fires only when
// no window exists, which is exactly when no renderer will: a hidden window still
// has a live renderer and still fires its own.
// ---------------------------------------------------------------------------

import { agentBrandLabel } from '@shared/agentBrands'
import { chatNotifyRequest, type ChatNotificationEvent } from '@shared/chatNotification'
import { serializeError } from '@shared/diagnostics'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '@shared/streamEvents'
import { isExecutorSessionId } from '@shared/executors/executor'
import { basename } from 'node:path'
import { recordDiagnostic } from '../diagnostics/record'
import { getConversation } from './ChatDatabase'
import type { ChatDbRouter } from './chatDbRouting'

/** The renderer's draft bucket (`stores/chat/shared.ts`): it has no row to open. */
const DRAFT_KEY = '__draft__'

export interface ChatEventNotifierDeps {
  router: Pick<ChatDbRouter, 'projectFor'>
  /** Whether some renderer is up and will fire this event itself. */
  hasRenderer: () => boolean
  /** The brand and model a conversation's session was started with. */
  agentOf: (conversationId: string) => { brand: string; model?: string } | undefined
  readConversation: typeof getConversation
  notify: (req: ReturnType<typeof chatNotifyRequest>) => void
}

export interface ChatEventNotifier {
  /** One batch of `parser:event`, as the tap receives it. */
  onEvents(events: StreamEvent[]): void
  /** One finished journal entry, `turn:start` first. */
  onTurnComplete(events: StreamEvent[]): void
}

export function createChatEventNotifier(deps: ChatEventNotifierDeps): ChatEventNotifier {
  function conversationIdOf(terminalId: string): string | null {
    if (!terminalId.startsWith(STREAM_TERMINAL_PREFIX)) return null
    const convId = terminalId.slice(STREAM_TERMINAL_PREFIX.length)
    if (!convId || convId === DRAFT_KEY || isExecutorSessionId(convId)) return null
    return convId
  }

  function fire(conversationId: string, event: ChatNotificationEvent, agentLabel?: string): void {
    if (deps.hasRenderer()) return
    const projectKey = deps.router.projectFor(conversationId)
    if (!projectKey) return
    try {
      const agent = deps.agentOf(conversationId)
      const brandLabel = agent ? agentBrandLabel(agent.brand) : 'Agent'
      deps.notify(
        chatNotifyRequest(event, {
          conversationId,
          // The OS half only, and there is no desktop to show it on in this
          // case; the push half never carries a chat title.
          chatTitle: deps.readConversation(projectKey, conversationId)?.title || 'Untitled chat',
          agentName: agentLabel ?? agent?.model ?? brandLabel,
          brandLabel,
          projectName: basename(projectKey) || null
        })
      )
    } catch (err) {
      // As in `turnReplyWriter`: this runs inside the stream tap, where a throw
      // would take the broadcast with it.
      recordDiagnostic({
        level: 'warn',
        tag: 'chat:notify-failed',
        msg: 'could not raise a chat notification from main',
        data: { conversationId, event: event.type, error: serializeError(err) }
      })
    }
  }

  function onEvents(events: StreamEvent[]): void {
    for (const event of events) {
      if (event.type !== 'agent:permission-request' || !event.toolName) continue
      const convId = conversationIdOf(event.agentId)
      if (convId) fire(convId, { type: 'attention', toolName: event.toolName }, event.agentLabel)
    }
  }

  function onTurnComplete(events: StreamEvent[]): void {
    const start = events[0]
    if (!start) return
    const convId = conversationIdOf(start.agentId)
    const last = events.at(-1)
    // A turn that a permission prompt paused ends as `turn:waiting`, and the
    // renderer does not call it finished either — the prompt's own "needs you"
    // is the event that matters there, and a "finished" beside it would be two
    // pushes for one pause.
    // Nor is one the agent ran by itself after a background task, with nothing to say.
    if (!convId || last?.type === 'turn:waiting' || last?.answeredNothing) return
    // `agent:error` closes a turn too (`TurnJournal`'s TURN_TERMINAL), and a
    // turn that died did not finish: the renderer raises "Agent error" for it,
    // so main raises the same rather than "Turn finished" (review).
    const event: ChatNotificationEvent =
      last?.type === 'agent:error'
        ? { type: 'turnError', message: last.message }
        : { type: 'turnComplete' }
    fire(convId, event, start.agentLabel ?? last?.agentLabel)
  }

  return { onEvents, onTurnComplete }
}
