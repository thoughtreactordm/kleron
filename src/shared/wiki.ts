// Shared wiki types and the wikilink regex for main and renderer. Wikilinks resolve across wiki
// docs and kanban cards. Keep it free of Electron and Node imports so the renderer can reuse the
// regex.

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

// Matches `[[target]]`, `[[target|alias]]`, `[[target#heading]]` and `[[target#heading|alias]]`;
// target never contains `[`, `]`, `|` or `#`. Use a fresh `createWikilinkRegex()` per loop because
// a global regex carries `lastIndex`.
export const WIKILINK_PATTERN = String.raw`\[\[([^[\]|#]+?)(?:#([^[\]|]+))?(?:\|([^[\]]+))?\]\]`

/** A fresh global wikilink regex (own `lastIndex`) for `matchAll`/`exec` loops. */
export function createWikilinkRegex(): RegExp {
  return new RegExp(WIKILINK_PATTERN, 'g')
}

export interface WikiLink {
  /** Link target before any `#`/`|` (filename, card filename, card title, ULID). */
  target: string
  /** Optional heading anchor (without the leading `#`). */
  heading?: string
  /** Optional alias / display text (without the leading `|`). */
  alias?: string
  raw: string
}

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

// Main's `WikiService.resolveTarget` and the renderer's `useWikiIndex` must both use these. A link
// counts as resolved only when its normalized key equals a node's key; normalizing differently
// renders valid links red as broken.

/**
 * Lowercases and collapses each run of non-alphanumerics to one `-`, trimming edges. So `[[Kleron
 * Overview]]`, `kleron-overview` and `Kleron Overview!` all map to `kleron-overview`.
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

/**
 * A wiki doc. `name` is the vault-relative path without the `.md` extension, with posix
 * separators; it never changes on a title edit, so `[[name]]` links stay valid. `extra` keeps
 * foreign frontmatter keys verbatim on round-trip.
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

export interface WikiLinkIndex {
  /** node id → resolved outbound target ids (deduped). */
  outlinks: Record<string, string[]>
  /** node id → inbound source ids (backlinks). */
  backlinks: Record<string, string[]>
  /** node id → unresolved link targets it contains. */
  broken: Record<string, string[]>
}

export interface WikiBacklink {
  source: WikiIndexNode
  links: WikiLink[]
}

export interface WikiSearchResult {
  name: string
  title: string
  score: number
  /** A short excerpt around the best body match (empty when only the title hit). */
  excerpt: string
}
