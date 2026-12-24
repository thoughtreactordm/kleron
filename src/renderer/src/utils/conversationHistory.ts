import { STOP_MARKER_LABEL, STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'

/**
 * Returns the turns before the current send, dropping the trailing user message and any empty
 * agent placeholder. Without this, a new chat is handed its own first message as an interrupted
 * previous session. With no user message, the input is returned unchanged.
 */
/** Bubble text Kleron writes when a finished turn captured no text or parts. */
export const NO_OUTPUT_PLACEHOLDER = 'Agent completed with no text output.'
/** Bubble text Kleron writes when a finished turn captured only tool calls. */
export const TOOL_CALLS_ONLY_PLACEHOLDER = 'Agent completed (tool calls only — no text response).'

/**
 * The placeholders are Kleron's words, not the agent's. Replayed verbatim, they would make the
 * model believe it said nothing when the client really lost the reply, so they are marked as lost
 * instead.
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
 * The persisted `system` row recording a user Stop (tokens in `@shared/chatStopMarker`). It is a
 * separate row because SQLite has no update path; `foldStopMarkers` shows it as a badge, and
 * history builders skip it.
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
 * Folds each stop marker onto the message before it: `cancelled` onto the user prompt, `stopped`
 * onto the agent reply. A marker with no message before it stays its own row, and `interrupted`
 * always does, since it offers Continue.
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
