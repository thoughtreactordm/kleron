import { STOP_MARKER_LABEL, STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'

/**
 * Return the conversation turns that PRECEDE the current send — i.e. everything
 * before the trailing user message.
 *
 * A chat send appends the current user message (and, on the stream path, an
 * empty agent placeholder) to the conversation BEFORE the prompt is built. If
 * that current message is then fed to the history-injection builders
 * (`buildContextEnrichedPrompt` / `buildMultiTurnPrompt`), a brand-new or
 * freshly-cleared conversation gets handed its OWN first message wrapped as
 * `<conversation_history>` with a "previous session that was interrupted"
 * framing — so the agent insists it has prior context even though there is
 * none. Dropping from the last user message onward removes the current turn
 * (and any trailing placeholder), leaving only genuine prior history.
 *
 * When there is no user message at all (never happens for a real chat send),
 * the input is returned unchanged.
 */
/** Bubble text Kleron writes when a finished turn captured no text or parts. */
export const NO_OUTPUT_PLACEHOLDER = 'Agent completed with no text output.'
/** Bubble text Kleron writes when a finished turn captured only tool calls. */
export const TOOL_CALLS_ONLY_PLACEHOLDER = 'Agent completed (tool calls only — no text response).'

/**
 * An agent message's content as it should be replayed to a model inside
 * `<conversation_history>`. The placeholders above are Kleron's words, not the
 * agent's. Replayed verbatim, they make the model believe it said nothing when
 * the reply was really lost by the client, so they are marked as such instead.
 */
export function agentContentForHistory(content: string): string {
  if (content === NO_OUTPUT_PLACEHOLDER) {
    return '[output lost by client: Kleron did not capture this reply]'
  }
  if (content === TOOL_CALLS_ONLY_PLACEHOLDER) return '[tool calls only, no text reply]'
  return content
}

export type { StopMarkKind }

/**
 * The persisted `system` row that records a user Stop (tokens in
 * `@shared/chatStopMarker`). It is a separate row (SQLite has no update-message
 * path), but the transcript never shows it as a line of its own:
 * `foldStopMarkers` turns it into a badge on the message it follows. As a
 * `system` row it is skipped by every history builder, so no agent ever sees it.
 */

/** The marker kind a message records, or null for any other message. */
export function stopMarkerKind(msg: { role: string; content: string }): StopMarkKind | null {
  if (msg.role !== 'system') return null
  if (msg.content === STOP_MARKER_TOKEN.cancelled) return 'cancelled'
  if (msg.content === STOP_MARKER_TOKEN.stopped) return 'stopped'
  if (msg.content === STOP_MARKER_TOKEN.interrupted) return 'interrupted'
  return null
}

/** The wording to show for a message: a marker's label (never its token), else its content. */
export function displayTextOf(msg: { role: string; content: string }): string {
  const kind = stopMarkerKind(msg)
  return kind ? STOP_MARKER_LABEL[kind] : msg.content
}

/**
 * Transcript rows with each stop marker folded onto the message it follows:
 * `cancelled` onto the user prompt, `stopped` onto the agent reply. A marker
 * with no matching message before it stays a row of its own, and `interrupted`
 * always does: it says why and offers Continue.
 */
export function foldStopMarkers<T extends { role: string; content: string }>(
  messages: readonly T[]
): { msg: T; mark?: StopMarkKind }[] {
  const rows: { msg: T; mark?: StopMarkKind }[] = []
  for (const msg of messages) {
    const kind = stopMarkerKind(msg)
    const prev = rows[rows.length - 1]
    const target = kind === 'cancelled' ? 'user' : 'agent'
    const folds = kind === 'cancelled' || kind === 'stopped'
    if (folds && prev && !prev.mark && prev.msg.role === target) prev.mark = kind
    else rows.push({ msg })
  }
  return rows
}

export function historyBeforeCurrentTurn<T extends { role: string }>(messages: readonly T[]): T[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages.slice(0, i)
  }
  return messages.slice()
}
