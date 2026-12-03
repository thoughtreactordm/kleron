// =============================================================================
// Spec anchors (spec-spec-to-ship K40): pure parsing shared by WikiService
// (resolution, the block-id writer) and the renderer (chips, pickers).
// =============================================================================
// A card's `specRef` cites a place in a spec doc in one of two forms:
//   spec-hub#H21              a decision id: the table row whose first cell is H21
//   spec-x#^csv-writer        an Obsidian block id: the block carrying `^csv-writer`
// Kleron writes block ids the Obsidian way (`## Heading ^id`), so
// `[[spec-x#^csv-writer]]` opens the same place in Obsidian.
//
// Lines are 1-based and relative to the doc body (frontmatter excluded), the
// text the Wiki panel renders. Lines inside fenced code never count.
// =============================================================================

import { normalizeWikiKey } from './wiki'

export type WikiAnchorKind = 'decision' | 'block'

/** A parsed `specRef`: `doc#H21` or `doc#^id`. */
export interface WikiAnchorRef {
  /** Wiki doc link target (a doc name or anything `[[...]]` resolves). */
  doc: string
  kind: WikiAnchorKind
  /** The decision id, or the block id without its `^`. */
  id: string
}

/** Where an anchor sits in its doc. */
export interface WikiAnchorResult {
  found: boolean
  /** 1-based body line of the row, heading or block start; null when not found. */
  line: number | null
  kind: WikiAnchorKind
  /**
   * The cited text, with block-id markers stripped: a decision row's cells
   * after the id, a heading's whole section, or a paragraph/list block.
   */
  excerpt: string
}

/** The outcome of `ensureAnchor`: the block id now on that heading. */
export interface WikiEnsureAnchorResult {
  /** The block id, without its `^`. */
  id: string
  /** The `specRef` to store on the card: `<doc>#^<id>`. */
  ref: string
  /** 1-based body line of the heading. */
  line: number
  /** False when the heading already carried an id (nothing was written). */
  created: boolean
}

const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*$/
const FENCE = /^ {0,3}(```|~~~)/
const MAX_SLUG = 60

/**
 * Parse a `specRef` (`doc#H21`, `doc#^id`, or the same wrapped as a wikilink
 * with an optional alias). Null when the doc or the anchor is missing.
 */
export function parseSpecRef(ref: string): WikiAnchorRef | null {
  const inner = ref.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0]
  const hash = inner.indexOf('#')
  if (hash < 0) return null
  const doc = inner.slice(0, hash).trim()
  const anchor = inner.slice(hash + 1).trim()
  if (!doc || !anchor) return null
  if (anchor.startsWith('^')) {
    const id = anchor.slice(1).trim()
    return id ? { doc, kind: 'block', id } : null
  }
  return { doc, kind: 'decision', id: anchor }
}

/** Find an anchor in a doc body. */
export function findAnchor(body: string, kind: WikiAnchorKind, id: string): WikiAnchorResult {
  const lines = scanLines(body)
  const hit = kind === 'decision' ? findDecision(lines, id) : findBlock(lines, id)
  return hit ? { found: true, kind, ...hit } : { found: false, line: null, kind, excerpt: '' }
}

/** Every block id in a body, lowercased (for collision checks). */
export function blockIdsIn(body: string): Set<string> {
  const ids = new Set<string>()
  for (const l of scanLines(body)) {
    const id = l.fenced ? null : blockIdOf(l.text)
    if (id) ids.add(id.toLowerCase())
  }
  return ids
}

/** A block id slug for a heading: lowercase, dashed, ASCII only. */
export function anchorSlug(heading: string): string {
  const slug = normalizeWikiKey(heading).slice(0, MAX_SLUG).replace(/-+$/, '')
  return slug || 'section'
}

/**
 * Give the heading matching `sectionHeading` a block id. A heading that
 * already has one keeps it (ids are never rewritten); otherwise `^<slug>` is
 * appended, with `-2`, `-3`… on collision. `body` is null when nothing
 * changed; the result is null when no heading matches.
 */
export function addHeadingAnchor(
  body: string,
  sectionHeading: string
): { body: string | null; id: string; line: number; created: boolean } | null {
  const wanted = normalizeWikiKey(stripBlockId(sectionHeading.trim().replace(/^#+\s*/, '')))
  if (!wanted) return null
  const lines = scanLines(body)
  const index = lines.findIndex(
    (l) => l.heading && normalizeWikiKey(stripBlockId(l.heading.text)) === wanted
  )
  if (index < 0) return null

  const line = lines[index]
  const existing = blockIdOf(line.text)
  if (existing) return { body: null, id: existing, line: index + 1, created: false }

  const taken = blockIdsIn(body)
  const slug = anchorSlug(stripBlockId(line.heading!.text))
  let id = slug
  for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`

  const raw = body.split('\n')
  const cr = raw[index].endsWith('\r') ? '\r' : ''
  raw[index] = `${raw[index].trimEnd()} ^${id}${cr}`
  return { body: raw.join('\n'), id, line: index + 1, created: true }
}

// ── Picker options and titles (K5) ───────────────────────────────────────────

/** One place a card can cite, as the specRef picker lists it. */
export interface SpecAnchorOption {
  /**
   * `decision`: a decision row. `block`: a heading or block that already has
   * a block id. `heading`: a heading with no id yet; citing it runs `ensureAnchor`.
   */
  kind: 'decision' | 'block' | 'heading'
  /** The anchor as written after `#` (`H21`, `^csv-writer`); null for a bare heading. */
  anchor: string | null
  /** Human label: the heading text, or the decision id and its summary. */
  label: string
  /** Heading level (1–6), for headings only. */
  level?: number
  /** The heading's text as written (block id stripped), what `ensureAnchor` matches. */
  heading?: string
  /** 1-based body line. */
  line: number
}

/** A decision id: a short letter prefix and a number (H21, K5, WS3, S10b). */
const DECISION_ID = /^[A-Z][A-Za-z]{0,3}\d+[a-z]?$/
const TITLE_MAX = 80

/**
 * Everything in a spec body a card can cite, in body order: decision rows,
 * headings (with or without a block id) and other blocks with a block id.
 */
export function listSpecAnchors(body: string): SpecAnchorOption[] {
  const out: SpecAnchorOption[] = []
  scanLines(body).forEach((l, i) => {
    if (l.fenced) return
    const line = i + 1
    const blockId = blockIdOf(l.text)
    if (l.heading) {
      out.push({
        kind: blockId ? 'block' : 'heading',
        anchor: blockId ? `^${blockId}` : null,
        label: plainSnippet(stripBlockId(l.heading.text)),
        level: l.heading.level,
        heading: stripBlockId(l.heading.text),
        line
      })
      return
    }
    const trimmed = l.text.trim()
    if (trimmed.startsWith('|')) {
      const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|')
      const id = cells[0].replace(/[*`]/g, '').trim()
      if (DECISION_ID.test(id)) {
        const summary = cells
          .slice(1)
          .map((c) => c.trim())
          .find(Boolean)
        out.push({ kind: 'decision', anchor: id, label: decisionLabel(id, summary ?? ''), line })
        return
      }
    }
    if (blockId) {
      const text = trimmed === `^${blockId}` ? `^${blockId}` : stripBlockId(trimmed)
      out.push({ kind: 'block', anchor: `^${blockId}`, label: plainSnippet(text), line })
    }
  })
  return out
}

/**
 * A short title for a resolved anchor, from `findAnchor`'s excerpt: a
 * decision's id and the start of its text, else the block's first line.
 */
export function anchorTitle(kind: WikiAnchorKind, id: string, excerpt: string): string {
  if (kind === 'decision') return decisionLabel(id, excerpt.split(' | ')[0] ?? '')
  const first = excerpt.split('\n').find((l) => l.trim()) ?? ''
  return plainSnippet(first.replace(/^\s*#{1,6}\s+/, '')) || `^${id}`
}

function decisionLabel(id: string, summary: string): string {
  const text = plainSnippet(summary)
  return text ? `${id} · ${text}` : id
}

/** Markdown emphasis, code ticks and link syntax dropped, cut to one short line. */
function plainSnippet(text: string, max = TITLE_MAX): string {
  const plain = text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain
}

// ── Internals ────────────────────────────────────────────────────────────────

interface ScannedLine {
  text: string
  /** Inside (or opening/closing) a fenced code block. */
  fenced: boolean
  heading: { level: number; text: string } | null
}

function scanLines(body: string): ScannedLine[] {
  let inFence = false
  return body.split('\n').map((raw) => {
    const text = raw.replace(/\r$/, '')
    if (FENCE.test(text)) {
      inFence = !inFence
      return { text, fenced: true, heading: null }
    }
    if (inFence) return { text, fenced: true, heading: null }
    const h = HEADING.exec(text)
    return { text, fenced: false, heading: h ? { level: h[1].length, text: h[2] } : null }
  })
}

function blockIdOf(text: string): string | null {
  return BLOCK_ID.exec(text)?.[1] ?? null
}

function stripBlockId(text: string): string {
  return text.replace(BLOCK_ID, '').trimEnd()
}

const isBlank = (l: ScannedLine): boolean => !l.text.trim()

/** The table row whose first cell (emphasis and code ticks aside) is `id`. */
function findDecision(lines: ScannedLine[], id: string): { line: number; excerpt: string } | null {
  const wanted = id.trim().toLowerCase()
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.fenced || !l.text.trim().startsWith('|')) continue
    const cells = l.text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
    const first = cells[0].replace(/[*`]/g, '').trim().toLowerCase()
    if (first !== wanted) continue
    const excerpt = cells
      .slice(1)
      .map((c) => c.trim())
      .filter(Boolean)
      .join(' | ')
    return { line: i + 1, excerpt: stripBlockId(excerpt) }
  }
  return null
}

/**
 * The block carrying `^id`: a heading (its whole section), the paragraph or
 * list it ends, or, for an id on its own line, the block just above it.
 */
function findBlock(lines: ScannedLine[], id: string): { line: number; excerpt: string } | null {
  const at = lines.findIndex((l) => !l.fenced && blockIdOf(l.text) === id)
  if (at < 0) return null

  let start = at
  let end = at
  if (lines[at].heading) {
    const level = lines[at].heading!.level
    while (end + 1 < lines.length) {
      const next = lines[end + 1].heading
      if (next && next.level <= level) break
      end++
    }
  } else {
    if (lines[at].text.trim() === `^${id}`) {
      // Standalone id (tables, lists, quotes): it marks the block above.
      end = at - 1
      while (end >= 0 && isBlank(lines[end])) end--
      if (end < 0) return { line: at + 1, excerpt: '' }
      start = end
    }
    while (start > 0 && !isBlank(lines[start - 1]) && !lines[start - 1].heading) start--
  }

  const excerpt = lines
    .slice(start, end + 1)
    .map((l) => stripBlockId(l.text))
    .join('\n')
    .trim()
  return { line: start + 1, excerpt }
}

// ── Section chips (K32) ──────────────────────────────────────────────────────

/** The cards citing one anchor of a doc, and where that anchor sits. */
export interface SpecAnchorGroup<C> {
  kind: WikiAnchorKind
  /** The decision id, or the block id without its `^`, as first cited. */
  id: string
  /** The anchor as written after `#`: `H21` or `^csv-writer`. */
  label: string
  /** 1-based body line; null when the anchor no longer resolves. */
  line: number | null
  cards: C[]
}

/**
 * Group the cards whose `specRef` points into one doc by anchor, and resolve
 * each anchor against the doc body. `isDoc` says whether a ref's doc target is
 * this doc. Decision ids group case-insensitively (as `findAnchor` matches
 * them); block ids are exact. Resolved groups come back in body order, the
 * rest (stale anchors) in `missing`, sorted by label.
 */
export function groupSpecRefs<C extends { specRef?: string }>(
  cards: readonly C[],
  isDoc: (doc: string) => boolean,
  body: string
): { found: SpecAnchorGroup<C>[]; missing: SpecAnchorGroup<C>[] } {
  const groups = new Map<string, SpecAnchorGroup<C>>()
  for (const card of cards) {
    const ref = card.specRef ? parseSpecRef(card.specRef) : null
    if (!ref || !isDoc(ref.doc)) continue
    const key = ref.kind === 'block' ? `^${ref.id}` : ref.id.toLowerCase()
    let group = groups.get(key)
    if (!group) {
      const label = ref.kind === 'block' ? `^${ref.id}` : ref.id
      group = { kind: ref.kind, id: ref.id, label, line: null, cards: [] }
      groups.set(key, group)
    }
    group.cards.push(card)
  }

  const found: SpecAnchorGroup<C>[] = []
  const missing: SpecAnchorGroup<C>[] = []
  for (const group of groups.values()) {
    const hit = findAnchor(body, group.kind, group.id)
    if (hit.found) found.push({ ...group, line: hit.line })
    else missing.push(group)
  }
  found.sort((a, b) => a.line! - b.line!)
  missing.sort((a, b) => a.label.localeCompare(b.label))
  return { found, missing }
}
