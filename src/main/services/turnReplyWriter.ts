// ---------------------------------------------------------------------------
// turnReplyWriter — main writes a streamed turn's reply row (R1-10)
// ---------------------------------------------------------------------------
// A transcript row used to be written only by a renderer: `chat:addMessage` is
// the single writer, and a device may only send `role: 'user'` through it
// (`remote/argGuards.ts`, deliberately — an `agent` row from a phone would be
// prompt injection with a role the model trusts). So a turn driven from a phone
// was persisted only while some desktop renderer happened to be ingesting the
// same stream: with the window closed, the reply showed live on the phone and
// was gone on the next hydrate, while the phone's own question stayed.
//
// Main sees every brand's `parser:event` and already keeps the turn in
// `TurnJournal`, so it writes the row itself when the turn ends. A renderer
// that is watching still writes its own, richer bubble — under the same derived
// id (`replyIdForTurn`), with `onConflict: 'replace'`, so the two are one row
// and the desk's version wins. Main's row is the answer's text; tool chips,
// diff cards and the other completion-time injections stay the renderer's, and
// a phone-only turn keeps its text without them until the parts reducer is
// shared (§7, "A phone's turn is recorded only while a desktop renderer is
// listening").
// ---------------------------------------------------------------------------

import { isExecutorSessionId } from '@shared/executors/executor'
import type { ChatMessagePart } from '@shared/chat'
import {
  STREAM_TERMINAL_PREFIX,
  backgroundReplyId,
  replyIdForTurn,
  type RewindPoint,
  type StreamEvent
} from '@shared/streamEvents'
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { createMessage } from './ChatDatabase'
import { chatDbRouter, type ChatDbRouter } from './chatDbRouting'

/** The renderer's draft bucket (`stores/chat/shared.ts`): never a row. */
const DRAFT_KEY = '__draft__'

export interface TurnReplyWriterDeps {
  router: Pick<ChatDbRouter, 'projectFor'>
  write: typeof createMessage
}

export interface TurnReplyWriter {
  /** One finished journal entry: the turn's events, `turn:start` first. */
  onTurnComplete(events: StreamEvent[]): void
  /** One `agent:background-complete`, which opens no turn of its own. */
  onBackgroundCompletion(event: StreamEvent): void
}

export function createTurnReplyWriter(deps: TurnReplyWriterDeps): TurnReplyWriter {
  /**
   * One finished journal entry: `events` starts with the turn's own `turn:start`
   * and ends with whatever closed it. One entry is one bubble, which is how the
   * renderer reads it too — a permission prompt closes the turn (`turn:waiting`)
   * and the bubble with it (`completeAgentMessage`), and the decision opens a
   * fresh one below the echo for the continuation. So a paused turn is two rows
   * in both processes, under the id each of its `turn:start`s names.
   */
  function onTurnComplete(events: StreamEvent[]): void {
    const start = events[0]
    if (!start) return
    const terminalId = start.agentId
    const convId = conversationIdOf(terminalId)
    if (!convId) return

    const parts: ChatMessagePart[] = []
    let agentLabel = start.agentLabel
    for (const event of events) {
      agentLabel ??= event.agentLabel
      appendText(parts, event)
    }
    // An empty reply is not written: a turn that produced no text has nothing
    // to lose, and the renderer deletes some of those bubbles outright (a
    // `/compact` command bubble with no parts), which would leave a row here
    // that the desk never shows.
    if (!parts.length || events.at(-1)?.answeredNothing) return
    // Where the reply ends in the agent's own session. A later Retry or rewind at the desk goes
    // back to it, and for a turn driven from a phone no renderer saves it.
    const end = events.findLast((event) => event.sessionEntry)?.sessionEntry
    writeRow(convId, {
      id: replyIdForTurn(start),
      timestamp: new Date(start.timestamp).toISOString(),
      terminalId,
      agentLabel,
      parts,
      ...(end && { rewindPoint: { end } })
    })
  }

  /**
   * An out-of-turn background completion (WS31-12). It opens no turn, so the
   * journal never carries it; the event holds the whole text by itself.
   */
  function onBackgroundCompletion(event: StreamEvent): void {
    const convId = conversationIdOf(event.agentId)
    const text = event.content ?? event.message
    if (!convId || !text) return
    writeRow(convId, {
      id: backgroundReplyId(event),
      timestamp: new Date(event.timestamp).toISOString(),
      terminalId: event.agentId,
      agentLabel: event.agentLabel,
      parts: [{ type: 'text', text }]
    })
  }

  function writeRow(
    conversationId: string,
    row: {
      id: string
      timestamp: string
      terminalId: string
      agentLabel?: string
      parts: ChatMessagePart[]
      rewindPoint?: RewindPoint
    }
  ): void {
    // Same routing the `chat:addMessage` handler uses: a conversation keeps
    // writing to its own space's db, and null means that space is gone.
    const projectKey = deps.router.projectFor(conversationId)
    if (!projectKey) return
    try {
      deps.write(projectKey, conversationId, {
        id: row.id,
        role: 'agent',
        content: flatten(row.parts),
        timestamp: row.timestamp,
        terminalId: row.terminalId,
        agentLabel: row.agentLabel,
        parts: row.parts,
        rewindPoint: row.rewindPoint,
        // A renderer may have written the richer bubble already; its row stands.
        onConflict: 'ignore'
      })
    } catch (err) {
      // `recordDiagnostic` over the log directly: this runs inside the stream
      // tap, where a throw from the recorder would take the broadcast with it.
      recordDiagnostic({
        level: 'warn',
        tag: 'chat:reply-write-failed',
        msg: 'could not write a streamed reply from main',
        data: { conversationId, messageId: row.id, error: serializeError(err) }
      })
    }
  }

  return { onTurnComplete, onBackgroundCompletion }
}

/**
 * The conversation a terminal's turn belongs to, or null when main cannot tell.
 * Only stream terminals carry it (`stream:<conversationId>`); a TerminalTab's
 * owner lives in the desktop renderer's `terminalOwner` map, and a phone has no
 * TerminalTab, so those turns stay the renderer's to persist.
 */
function conversationIdOf(terminalId: string): string | null {
  if (!terminalId.startsWith(STREAM_TERMINAL_PREFIX)) return null
  const convId = terminalId.slice(STREAM_TERMINAL_PREFIX.length)
  if (!convId || convId === DRAFT_KEY || isExecutorSessionId(convId)) return null
  return convId
}

/**
 * Reply and thinking text, merged the way `appendPart` merges it in the
 * renderer: consecutive parts of one type are one part, and a segment the brand
 * revises (`replaceSegment`) overwrites its own text rather than appending.
 */
function appendText(parts: ChatMessagePart[], event: StreamEvent): void {
  if (event.type !== 'agent:reasoning' && event.type !== 'agent:thinking') return
  const text = event.content ?? event.message
  if (!text) return
  const type = event.type === 'agent:thinking' ? 'thinking' : 'text'
  if (event.segmentId) {
    const segment = parts.find(
      (p) => (p.type === 'text' || p.type === 'thinking') && p.segmentId === event.segmentId
    )
    if (segment && (segment.type === 'text' || segment.type === 'thinking')) {
      segment.text = event.replaceSegment ? text : segment.text + text
      return
    }
    parts.push({ type, text, segmentId: event.segmentId })
    return
  }
  const last = parts[parts.length - 1]
  if (last && last.type === type && !last.segmentId) {
    last.text += text
    return
  }
  parts.push({ type, text })
}

/** `buildFlatContent` for the two part types main builds: thinking reads as ''. */
function flatten(parts: ChatMessagePart[]): string {
  return parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .filter(Boolean)
    .join('\n\n')
}

export const turnReplyWriter = createTurnReplyWriter({
  router: chatDbRouter,
  write: createMessage
})
