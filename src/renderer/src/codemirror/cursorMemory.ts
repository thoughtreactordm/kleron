/**
 * Remembers the caret per path for files reopened this session. Not in `docRegistry`, whose entry
 * vanishes when the last view releases a path, just when reopening needs it. Keyed by path, not
 * tab id, because a reopened file gets a new tab id.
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
 * Record the caret for `filepath`, replacing any previous entry. Called on every selection change,
 * so it stays cheap: a map delete, a map set and at most one eviction.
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
