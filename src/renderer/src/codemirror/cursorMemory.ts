/**
 * Cursor memory — where the caret was, the last time a file was open.
 *
 * Why this is not part of `docRegistry`
 * ------------------------------------
 * The registry is refcounted: its entry disappears the moment the last view
 * releases the path. That is exactly the moment this needs to survive, because
 * the case worth fixing is *reopening*. Preview tabs churn constantly — opening
 * a second file from the palette replaces the first tab outright — so a file
 * revisited a minute later would otherwise always land at 0:0.
 *
 * Keyed by path rather than tab id for the same reason: a reopened file gets a
 * fresh tab id, and a tab that stays open keeps its `EditorView` (and therefore
 * its selection) alive on its own — `EditorPanel` renders tabs with
 * `:unmount-on-hide="false"`, so switching tabs never tears the view down.
 *
 * Session-scoped and bounded: entries live in memory only, and the map is capped
 * so a long session spent grepping through hundreds of files cannot grow without
 * limit. Positions are plain document offsets, so this module stays free of
 * CodeMirror and the DOM and unit-tests in plain node.
 */

import { normalizePath } from '@renderer/utils/samePath'

export interface CursorPosition {
  /** Selection anchor as a document offset. */
  anchor: number
  /** Selection head as a document offset. Equal to `anchor` for a bare caret. */
  head: number
}

/**
 * Most-recently-used last. Well above the number of files anyone revisits in a
 * session, and small enough that the map stays negligible.
 */
const MAX_ENTRIES = 200

const positions = new Map<string, CursorPosition>()

/**
 * Record the caret for `filepath`, replacing any previous entry.
 *
 * Called on every selection change, so it stays allocation-free in the common
 * case and does no work beyond a map write.
 */
export function rememberCursor(filepath: string, position: CursorPosition): void {
  const path = normalizePath(filepath)

  // Re-inserting moves the key to the end, which is what makes the map an LRU.
  positions.delete(path)
  positions.set(path, position)

  if (positions.size > MAX_ENTRIES) {
    const oldest = positions.keys().next()
    if (!oldest.done) positions.delete(oldest.value)
  }
}

/**
 * The remembered caret for `filepath`, or null when the file has not been open
 * this session. Recalling counts as a use, so a file reopened repeatedly is not
 * evicted by a burst of one-off opens.
 */
export function recallCursor(filepath: string): CursorPosition | null {
  const path = normalizePath(filepath)
  const position = positions.get(path)
  if (!position) return null

  positions.delete(path)
  positions.set(path, position)
  return position
}

/** Drop the entry for `filepath`. Safe for paths that were never recorded. */
export function forgetCursor(filepath: string): void {
  positions.delete(normalizePath(filepath))
}

/** Drop every entry. Test-only. */
export function _resetCursorMemory(): void {
  positions.clear()
}
