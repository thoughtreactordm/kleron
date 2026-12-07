/**
 * Minimal, dependency-free frontmatter reader and writer for the renderer.
 *
 * The backend parses frontmatter with js-yaml (`src/main/util/frontmatter.ts`),
 * which doesn't belong in the renderer bundle, and the renderer only needs the
 * leading `---` block as key/value rows. Wiki docs, kanban cards and most
 * notes write a simple YAML subset — scalars, single/double-quoted scalars, and
 * block/flow sequences (e.g. a card's `labels`) — so a focused line parser
 * covers them without pulling in YAML.
 *
 * Writing (the Prose properties block, WS27-10) is surgical: untouched entries
 * keep their original lines byte for byte, and only edited entries are
 * re-serialized. Anything outside the subset is marked `complex` (shown, never
 * rewritten), and comments or anchors make the whole block read-only.
 */

/** How a value is edited. `complex` values are display-only. */
export type FrontmatterKind = 'text' | 'number' | 'boolean' | 'date' | 'list' | 'complex'

export interface FrontmatterEntry {
  key: string
  /** Scalar display value. Empty when the value is a sequence (see `items`). */
  value: string
  /** Present when the value was a YAML sequence; rendered as chips. */
  items?: string[]
  kind: FrontmatterKind
  /** The entry's original lines; written back verbatim. Cleared by an edit. */
  raw?: string[]
  /** A sequence written in flow style (`[a, b]`); kept when re-serialized. */
  flow?: boolean
}

export interface FrontmatterBlock {
  /** False when the document has no leading `---` block. */
  present: boolean
  entries: FrontmatterEntry[]
  /** Why the block can't be edited without losing YAML; null when it can. */
  readOnlyReason: string | null
}

/** The whole leading block: opener, inner YAML, closer, and the blank lines after it. */
const FRONTMATTER_BLOCK_RE =
  /^(\uFEFF?---\r?\n)(?:([\s\S]*?)\r?\n)??(---[ \t]*(?:\r?\n[ \t]*)*(?:\r?\n|$))/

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

/** Keys the parser can read back; a rename must produce one of these. */
export const FRONTMATTER_KEY_RE = /^[A-Za-z0-9_.$-]+$/
const KEY_RE = /^([A-Za-z0-9_.$-]+):(?:\s+(.*))?$/
const SEQ_ITEM_RE = /^\s*-\s+(.*)$/
const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/
const BOOLEAN_RE = /^(?:true|false)$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/** Plain scalars YAML reads as something other than text, which the editors here don't model. */
const SPECIAL_PLAIN_RE =
  /^(?:~|null|yes|no|on|off|0x[\da-f]+|0o[0-7]+|[-+]?\.(?:inf|nan)|\d{4}-\d{2}-\d{2}[Tt ].*)$/i

type Scalar =
  | { kind: Exclude<FrontmatterKind, 'list'>; value: string }
  /** A comment or anchor: the block can't be rewritten without losing it. */
  | { kind: 'unsafe'; value: string; reason: string }

/** Read one scalar written in the supported subset. */
function readScalar(text: string): Scalar {
  const s = text.trim()
  if (s[0] === '"') {
    if (/^"(?:[^"\\]|\\.)*"$/.test(s)) {
      try {
        return { kind: 'text', value: JSON.parse(s) as string }
      } catch {
        return { kind: 'complex', value: s.slice(1, -1) }
      }
    }
  } else if (s[0] === "'") {
    if (/^'(?:[^']|'')*'$/.test(s))
      return { kind: 'text', value: s.slice(1, -1).replace(/''/g, "'") }
  }
  if (s[0] === '#' || /\s#/.test(s)) return { kind: 'unsafe', value: s, reason: 'comments' }
  if (s[0] === '&' || s[0] === '*') return { kind: 'unsafe', value: s, reason: 'anchors' }
  if (
    s[0] === '"' ||
    s[0] === "'" ||
    /^[[\]{}|>!%@`]/.test(s) ||
    /:(\s|$)/.test(s) ||
    SPECIAL_PLAIN_RE.test(s)
  ) {
    return { kind: 'complex', value: s }
  }
  if (BOOLEAN_RE.test(s)) return { kind: 'boolean', value: s.toLowerCase() }
  if (NUMBER_RE.test(s)) return { kind: 'number', value: s }
  if (DATE_RE.test(s)) return { kind: 'date', value: s }
  return { kind: 'text', value: s }
}

/** Split a flow sequence's inner text on commas outside quotes. */
function splitFlow(inner: string): string[] {
  const parts: string[] = []
  let quote = ''
  let start = 0
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === ',') {
      parts.push(inner.slice(start, i))
      start = i + 1
    }
  }
  parts.push(inner.slice(start))
  return parts
}

/**
 * Parse the leading frontmatter block into ordered entries, plus whether it
 * can be safely rewritten.
 */
export function readFrontmatter(raw: string): FrontmatterBlock {
  const match = FRONTMATTER_BLOCK_RE.exec(raw)
  if (!match) return { present: false, entries: [], readOnlyReason: null }

  const lines = match[2] === undefined ? [] : match[2].split(/\r?\n/)
  const entries: FrontmatterEntry[] = []
  const reasons = new Set<string>()
  let leading: string[] = []
  let current: FrontmatterEntry | null = null
  /** The current entry is a bare `key:` or a block sequence, so `- item` lines extend it. */
  let inSequence = false

  const markComplex = (entry: FrontmatterEntry): void => {
    entry.kind = 'complex'
    entry.items = undefined
  }

  for (const line of lines) {
    if (!line.trim()) {
      if (current) current.raw!.push(line)
      else leading.push(line)
      continue
    }
    if (line.trimStart().startsWith('#')) {
      reasons.add('comments')
      if (current) current.raw!.push(line)
      else leading.push(line)
      continue
    }

    const m = KEY_RE.exec(line)
    if (m) {
      const key = m[1]
      if (entries.some((e) => e.key === key)) reasons.add('duplicate keys')
      const rest = (m[2] ?? '').trim()
      current = { key, value: '', kind: 'text', raw: [...leading, line] }
      leading = []
      entries.push(current)
      inSequence = rest === ''

      if (rest.startsWith('[') && rest.endsWith(']')) {
        // Inline flow sequence: [a, b, c].
        const inner = rest.slice(1, -1)
        const items = splitFlow(inner)
          .filter((p) => p.trim())
          .map(readScalar)
        for (const item of items) if (item.kind === 'unsafe') reasons.add(item.reason)
        const nested = items.some((i) => i.kind === 'complex' || /[[\]{}]/.test(i.value))
        current.flow = true
        if (nested) {
          current.kind = 'complex'
          current.value = rest
        } else {
          current.kind = 'list'
          current.items = items.map((i) => i.value)
        }
      } else if (rest !== '') {
        const scalar = readScalar(rest)
        if (scalar.kind === 'unsafe') {
          reasons.add(scalar.reason)
          current.kind = 'complex'
        } else {
          current.kind = scalar.kind
        }
        current.value = scalar.value
      }
      continue
    }

    // A line that continues the current entry: a block sequence item, or
    // something nested this parser doesn't model.
    if (!current) {
      reasons.add('YAML this editor can’t read')
      leading.push(line)
      continue
    }
    current.raw!.push(line)
    const seq = SEQ_ITEM_RE.exec(line)
    if (seq && inSequence) {
      const item = readScalar(seq[1])
      if (item.kind === 'unsafe') reasons.add(item.reason)
      if (item.kind === 'complex') markComplex(current)
      else if (current.kind !== 'complex') {
        current.kind = 'list'
        current.items = [...(current.items ?? []), item.value]
      }
    } else {
      if (/(^|\s)[&*][^\s]/.test(line)) reasons.add('anchors')
      inSequence = false
      markComplex(current)
    }
  }

  // Blank lines before the first key belong to the first entry; with no keys
  // at all, anything left over can't be represented.
  if (leading.some((l) => l.trim())) reasons.add('YAML this editor can’t read')

  return {
    present: true,
    entries,
    readOnlyReason: reasons.size ? `This block has ${[...reasons].join(' and ')}` : null
  }
}

/** Ordered key/value rows for display. Empty when the document has no frontmatter. */
export function parseFrontmatter(raw: string): FrontmatterEntry[] {
  return readFrontmatter(raw).entries
}

/** A scalar as YAML that reads back as the same string. */
function yamlString(value: string, inFlow = false): string {
  const plain =
    value !== '' &&
    value === value.trim() &&
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(value) &&
    !/:(\s|$)|\s#|[\n\r\t]/.test(value) &&
    !(inFlow && /[,[\]{}]/.test(value)) &&
    !BOOLEAN_RE.test(value) &&
    !NUMBER_RE.test(value) &&
    !/^\d{4}-\d{2}-\d{2}/.test(value) &&
    !SPECIAL_PLAIN_RE.test(value)
  return plain ? value : JSON.stringify(value)
}

/** Fresh YAML lines for an edited entry. */
function serializeEntry(entry: FrontmatterEntry): string[] {
  if (entry.kind === 'list') {
    const items = entry.items ?? []
    if (entry.flow || items.length === 0) {
      return [`${entry.key}: [${items.map((i) => yamlString(i, true)).join(', ')}]`]
    }
    return [`${entry.key}:`, ...items.map((i) => `  - ${yamlString(i)}`)]
  }
  if (entry.kind === 'text') return [`${entry.key}: ${yamlString(entry.value)}`]
  return [entry.value ? `${entry.key}: ${entry.value}` : `${entry.key}:`]
}

/**
 * Replace `content`'s frontmatter with `entries`, keeping the delimiters,
 * line endings and every untouched entry's lines exactly. No entries removes
 * the block; a document without one gains it.
 */
export function writeFrontmatter(content: string, entries: FrontmatterEntry[]): string {
  const match = FRONTMATTER_BLOCK_RE.exec(content)
  const eol = (match ? match[0] : content).includes('\r\n') ? '\r\n' : '\n'
  const lines = entries.flatMap((e) => e.raw ?? serializeEntry(e))

  if (!match) {
    if (lines.length === 0) return content
    return `---${eol}${lines.join(eol)}${eol}---${eol}${eol}${content}`
  }
  const body = content.slice(match[0].length)
  if (lines.length === 0) return (content.startsWith('\uFEFF') ? '\uFEFF' : '') + body
  return match[1] + lines.join(eol) + eol + match[3] + body
}

/** `entry` under a new key, its value lines untouched (so complex values can be renamed too). */
export function renameFrontmatterEntry(entry: FrontmatterEntry, key: string): FrontmatterEntry {
  if (!entry.raw) return { ...entry, key }
  const at = entry.raw.findIndex((l) => l.startsWith(`${entry.key}:`))
  const raw = entry.raw.map((l, i) => (i === at ? key + l.slice(entry.key.length) : l))
  return { ...entry, key, raw }
}

/** The default value a new property of `kind` starts with. */
export function newFrontmatterEntry(
  kind: Exclude<FrontmatterKind, 'complex'>,
  taken: string[]
): FrontmatterEntry {
  let key = kind === 'list' ? 'tags' : 'property'
  for (let n = 2; taken.includes(key); n++) key = `${kind === 'list' ? 'tags' : 'property'}-${n}`
  const value =
    kind === 'number'
      ? '0'
      : kind === 'boolean'
        ? 'false'
        : kind === 'date'
          ? new Date().toISOString().slice(0, 10)
          : ''
  return kind === 'list' ? { key, value: '', kind, items: [] } : { key, value, kind }
}

/** Whitespace-insensitive markdown form used by the Prose fidelity guard and echo filter. */
export function normalizeMarkdown(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}
