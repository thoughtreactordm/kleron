import { STOP_MARKER_LABEL, STOP_MARKER_TOKEN, type StopMarkKind } from '@shared/chatStopMarker'
import {
  NO_OUTPUT_PLACEHOLDER,
  TOOL_CALLS_ONLY_PLACEHOLDER,
  agentContentForHistory
} from '@shared/chatTranscript'

export { NO_OUTPUT_PLACEHOLDER, TOOL_CALLS_ONLY_PLACEHOLDER, agentContentForHistory }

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
