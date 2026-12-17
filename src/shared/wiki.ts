// ---------------------------------------------------------------------------
// Wiki store — shared types
// ---------------------------------------------------------------------------
// The `.kleron/wiki/` vault: a git-tracked, Obsidian-compatible knowledge base
// whose wikilinks resolve across BOTH wiki docs (`wiki/**/*.md`) and kanban
// cards (`board/*.md`). These types are the contract shared by the main process
// (WikiService, WikiWatcher, IPC, MCP tools) and the renderer (WikiPanel + the
// markdown-it wikilink plugin).
//
// This module is intentionally free of Electron/Node imports so the wikilink
// regex and types can be reused by the renderer.
// ---------------------------------------------------------------------------

/** Vault directory, relative to the project root. */
export const WIKI_DIR = '.kleron/wiki'

/**
 * Vault subfolder for docs that are the owner's alone (a Familiar's quiz log,
 * say). Readable like any other doc, but the folder ignores itself in git, so
 * nothing in it is committed or shows in `git status`.
 */
export const PERSONAL_WIKI_FOLDER = 'personal'

/** Renderer ⇆ main broadcast channel fired when the on-disk vault changes. */
export const WIKI_CHANGED_CHANNEL = 'wiki:changed'

// ── Wikilink regex (single source of truth) ─────────────────────────────────
//
// Matches `[[target]]`, `[[target|alias]]`, `[[target#heading]]` and
// `[[target#heading|alias]]`. Capture groups:
//   1 — target  (filename / card title / ULID; never contains `[`, `]`, `|`, `#`)
//   2 — heading (optional, without the leading `#`)
//   3 — alias   (optional display text, without the leading `|`)
//
// Reused verbatim by the watcher, MCP tools, and the renderer plugin (B2).
// Because a global regex carries `lastIndex`, callers should mint a fresh one
// via `createWikilinkRegex()` rather than sharing a single stateful instance.
export const WIKILINK_PATTERN = String.raw`\[\[([^[\]|#]+?)(?:#([^[\]|]+))?(?:\|([^[\]]+))?\]\]`

/** A fresh global wikilink regex (own `lastIndex`) for `matchAll`/`exec` loops. */
export function createWikilinkRegex(): RegExp {
  return new RegExp(WIKILINK_PATTERN, 'g')
}

/** A single `[[...]]` occurrence parsed out of markdown. */
export interface WikiLink {
  /** Link target before any `#`/`|` (filename, card filename, card title, ULID). */
  target: string
  /** Optional heading anchor (without the leading `#`). */
  heading?: string
  /** Optional alias / display text (without the leading `|`). */
  alias?: string
  /** The full matched `[[...]]` source text. */
  raw: string
}

/** Parse every wikilink occurrence out of a block of markdown, in document order. */
export function parseWikilinks(text: string): WikiLink[] {
  const links: WikiLink[] = []
  const re = createWikilinkRegex()
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const target = m[1].trim()
    if (!target) continue
    links.push({
      target,
      ...(m[2] ? { heading: m[2].trim() } : {}),
      ...(m[3] ? { alias: m[3].trim() } : {}),
      raw: m[0]
    })
  }
  return links
}

// ── Link resolution primitives (single source of truth) ─────────────────────
//
// Both the authoritative resolver (main: `WikiService.resolveTarget`) AND the
// renderer's best-effort styling mirror (`useWikiIndex`) MUST share these — a
// `[[Page Title]]` link is "resolved" iff its normalized key equals a node's
// normalized filename/title key. When the two sides normalize differently they
// disagree on broken-vs-resolved, which renders a valid link red ("Create").

/**
 * Normalize a link target / filename / title to a comparable slug key: lowercase
 * and collapse every run of non-alphanumerics to a single `-`, trimming edges.
 * So `[[Kleron Overview]]`, `kleron-overview`, and `Kleron  Overview!` all map to
 * the one key `kleron-overview`.
 */
export function normalizeWikiKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Basename of a (possibly nested) vault-relative name, posix-style. */
export function wikiBaseName(name: string): string {
  const parts = name.split('/')
  return parts[parts.length - 1]
}

/** True when `target` is a (case-insensitive) prefix of a card's ULID. */
export function isUlidPrefixMatch(target: string, taskId?: string): boolean {
  if (!taskId) return false
  const t = target.trim().toUpperCase()
  if (!t || !/^[0-9A-HJKMNP-TV-Z]+$/.test(t)) return false
  return taskId.toUpperCase().startsWith(t)
}

// ── Documents ───────────────────────────────────────────────────────────────

/**
 * A wiki document. `name` is the vault-relative path WITHOUT the `.md`
 * extension (posix separators) — the stable identity a `[[name]]` link targets;
 * unlike a kanban card, a wiki doc's filename never changes on a title edit, so
 * links stay valid. `extra` preserves foreign frontmatter keys (Obsidian users
 * add their own) verbatim on round-trip.
 */
export interface WikiDoc {
  name: string
  title: string
  /** Markdown body below the frontmatter. */
  body: string
  /** ISO-8601 timestamps. */
  created: string
  updated: string
  /** Foreign frontmatter keys preserved verbatim. */
  extra: Record<string, unknown>
}

/** Fields accepted when creating a doc. Only `title` is required. */
export interface WikiDocCreate {
  title: string
  body?: string
  /** Explicit vault-relative name (slug derived from the title when omitted). */
  name?: string
  /** ISO-8601; now when omitted. A promoted Prose doc keeps its own. */
  created?: string
  /** Foreign frontmatter keys to write, such as a promoted doc's properties. */
  extra?: Record<string, unknown>
}

/** Mutable fields on an existing doc. The filename (`name`) is immutable. */
export interface WikiDocUpdate {
  title?: string
  body?: string
  /** Partial merge into foreign frontmatter keys (`undefined` values remove a key). */
  extra?: Record<string, unknown>
}

// ── Link index ──────────────────────────────────────────────────────────────

/** Whether an index node is a wiki doc or a kanban card. */
export type WikiNodeKind = 'wiki' | 'card'

/**
 * A linkable node — one wiki doc or one board card. `id` is a stable, kind-
 * prefixed identifier (`wiki:<name>` / `card:<taskId>`) used as the key in the
 * forward/reverse link maps.
 */
export interface WikiIndexNode {
  id: string
  kind: WikiNodeKind
  /** Wiki: vault-relative name. Card: on-disk filename base (`<taskId>-<slug>`). */
  name: string
  title: string
  /** Cards only — the ULID. */
  taskId?: string
  /** Absolute path on disk. */
  path: string
  /** ISO timestamp; the newest-wins tie-breaker in collision handling. */
  updated: string
}

/** A condensed node for autocomplete (`wikiGetIndex`). */
export interface WikiIndexEntry {
  name: string
  title: string
  kind: WikiNodeKind
}

/** Which precedence tier a link resolved through. */
export type WikiResolveVia = 'wiki-filename' | 'card-filename' | 'card-title' | 'ulid-prefix'

/** The outcome of resolving a single link target. */
export interface WikiResolveResult {
  /** `'broken'` when nothing matched; otherwise the matched node's kind. */
  status: WikiNodeKind | 'broken'
  /** The winning node, or null when broken. */
  target: WikiIndexNode | null
  /** The tier that produced the match (absent when broken). */
  via?: WikiResolveVia
  /** Other equally-named candidates the winner beat (newest-wins), if any. */
  ambiguous?: WikiIndexNode[]
}

/** Forward (outlink) + reverse (backlink) maps plus unresolved targets. */
export interface WikiLinkIndex {
  /** node id → resolved outbound target ids (deduped). */
  outlinks: Record<string, string[]>
  /** node id → inbound source ids (backlinks). */
  backlinks: Record<string, string[]>
  /** node id → unresolved link targets it contains. */
  broken: Record<string, string[]>
}

/** One source node that links to a queried target, with the link occurrences. */
export interface WikiBacklink {
  source: WikiIndexNode
  links: WikiLink[]
}

// ── Search ──────────────────────────────────────────────────────────────────

/** A scored search hit over the vault. */
export interface WikiSearchResult {
  name: string
  title: string
  score: number
  /** A short excerpt around the best body match (empty when only the title hit). */
  excerpt: string
}
