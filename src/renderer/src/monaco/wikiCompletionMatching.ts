// ---------------------------------------------------------------------------
// Pure `[[` wikilink completion logic (B3)
// ---------------------------------------------------------------------------
// The prefix-matching / insert-text / filtering helpers used by the Monaco
// completion provider (wikiCompletion.ts). Factored out with NO `monaco-editor`
// import so the logic stays unit-testable in a plain node environment (the
// provider module pulls in Monaco, which needs a DOM).
// ---------------------------------------------------------------------------

import { WIKI_DIR } from '@shared/wiki'
import type { WikiIndexEntry } from '@shared/wiki'
import { KLERON_DIR, KANBAN_CARDS_DIR } from '@shared/kanban'

/** Posix board directory relative to the project root (`.kleron/board`). */
const BOARD_DIR = `${KLERON_DIR}/${KANBAN_CARDS_DIR}`

/**
 * True when `filepath` lives inside the wiki vault or the kanban board — the
 * only places `[[` completion should fire. Path separators are normalised so
 * Windows paths match too.
 */
export function isVaultPath(filepath: string): boolean {
  const posix = filepath.replace(/\\/g, '/')
  return posix.includes(`/${WIKI_DIR}/`) || posix.includes(`/${BOARD_DIR}/`)
}

/**
 * Parse a `[[` wikilink prefix out of the text immediately before the cursor.
 *
 * Returns the in-progress link `query` (text typed after the opening `[[`, may
 * be empty) and the column (1-based, Monaco convention) where the `[[` begins,
 * so the caller can build a replacement range. Returns `null` when the cursor
 * is not inside an open, unterminated `[[…` on the current line.
 *
 * `textBeforeCursor` is the slice of the current line from column 1 up to (not
 * including) the cursor.
 */
export function matchWikilinkPrefix(
  textBeforeCursor: string
): { query: string; bracketColumn: number } | null {
  // The last `[[` before the cursor opens the candidate link.
  const open = textBeforeCursor.lastIndexOf('[[')
  if (open === -1) return null

  const query = textBeforeCursor.slice(open + 2)
  // A `]` in the query means the link was already closed — not an open prefix.
  // A `[` means a newer bracket pair started after this one.
  if (query.includes(']') || query.includes('[')) return null

  return {
    query,
    // +1: lastIndexOf is 0-based, Monaco columns are 1-based. The replacement
    // range starts at the first `[` of the pair.
    bracketColumn: open + 1
  }
}

/**
 * Build the inserted snippet for picking `entry`. Wiki docs and cards both use
 * Obsidian alias syntax `[[<name>|<title>]]` so the link target stays stable
 * (filename / card filename) while the rendered text is the human title. When
 * the title equals the name we drop the redundant alias.
 */
export function buildInsertText(entry: WikiIndexEntry): string {
  const target = entry.name
  const alias = entry.title.trim()
  if (!alias || alias === target) return `[[${target}]]`
  return `[[${target}|${alias}]]`
}

/**
 * Filter index entries against the in-progress `query` (case-insensitive
 * substring over both filename and title). Empty query returns everything.
 */
export function filterEntries(entries: WikiIndexEntry[], query: string): WikiIndexEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries
  return entries.filter(
    (e) => e.name.toLowerCase().includes(q) || e.title.toLowerCase().includes(q)
  )
}
