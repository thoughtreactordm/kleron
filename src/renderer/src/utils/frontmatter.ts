/**
 * Minimal, dependency-free frontmatter reader for the wiki/card read view.
 *
 * The backend already parses frontmatter with gray-matter (a Node library that
 * doesn't belong in the renderer bundle), but the read view only needs to
 * *display* the leading `---` block as key/value rows. Both wiki docs and
 * kanban cards write a simple YAML subset — scalars, single/double-quoted
 * scalars, and block/flow sequences (e.g. a card's `labels`) — so a focused
 * line parser covers every file the reader can open without pulling in YAML.
 */

export interface FrontmatterEntry {
  key: string
  /** Scalar display value. Empty when the value is a sequence (see `items`). */
  value: string
  /** Present when the value was a YAML sequence; rendered as chips. */
  items?: string[]
}

const FRONTMATTER_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/
/** The whole leading block: delimiters, an empty block, and the blank lines after it. */
const FRONTMATTER_BLOCK_RE =
  /^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n[ \t]*)*(?:\r?\n|$)/

/**
 * Split a document into its raw frontmatter block and the markdown body, so an
 * editor that doesn't understand frontmatter can work on the body alone.
 * `frontmatter + body` always reproduces the input exactly.
 */
export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const match = FRONTMATTER_BLOCK_RE.exec(raw)
  if (!match) return { frontmatter: '', body: raw }
  return { frontmatter: match[0], body: raw.slice(match[0].length) }
}
const KEY_RE = /^([A-Za-z0-9_.$-]+):\s*(.*)$/
const SEQ_ITEM_RE = /^\s*-\s+(.*)$/

/** Strip a single matching pair of surrounding quotes. */
function unquote(raw: string): string {
  const s = raw.trim()
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) {
    return s.slice(1, -1)
  }
  return s
}

/**
 * Extract the leading frontmatter block as ordered key/value entries. Returns
 * an empty array when the document has no frontmatter.
 */
export function parseFrontmatter(raw: string): FrontmatterEntry[] {
  const match = FRONTMATTER_RE.exec(raw)
  if (!match) return []

  const lines = match[1].split(/\r?\n/)
  const entries: FrontmatterEntry[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || line.trimStart().startsWith('#')) continue

    const m = KEY_RE.exec(line)
    if (!m) continue

    const key = m[1]
    const rest = m[2].trim()

    if (rest === '') {
      // A bare `key:` may head a block sequence on the following lines.
      const items: string[] = []
      while (i + 1 < lines.length) {
        const seq = SEQ_ITEM_RE.exec(lines[i + 1])
        if (!seq) break
        items.push(unquote(seq[1]))
        i++
      }
      entries.push(items.length ? { key, value: '', items } : { key, value: '' })
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      // Inline flow sequence: [a, b, c].
      const items = rest
        .slice(1, -1)
        .split(',')
        .map(unquote)
        .filter((s) => s.length > 0)
      entries.push({ key, value: '', items })
    } else {
      entries.push({ key, value: unquote(rest) })
    }
  }

  return entries
}
