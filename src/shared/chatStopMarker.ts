/**
 * A user Stop leaves one persisted `system` row after the message it marks. Its
 * `content` is a machine token, never the wording shown to the user, so prose
 * cannot collide with it and the label can change without touching stored rows.
 * The main process uses the prefix to keep these rows out of previews and search.
 */
export type StopMarkKind = 'cancelled' | 'stopped'

export const STOP_MARKER_PREFIX = 'kleron:stop-marker:'

/** Stored row content per kind. */
export const STOP_MARKER_TOKEN: Record<StopMarkKind, string> = {
  cancelled: `${STOP_MARKER_PREFIX}cancelled`,
  stopped: `${STOP_MARKER_PREFIX}stopped`
}

/** What the user sees: the badge, and the fallback row of a marker that cannot fold. */
export const STOP_MARKER_LABEL: Record<StopMarkKind, string> = {
  cancelled: 'Cancelled',
  stopped: 'Stopped by you'
}

/** SQL LIKE pattern matching every marker row's content. */
export const STOP_MARKER_LIKE = `${STOP_MARKER_PREFIX}%`
