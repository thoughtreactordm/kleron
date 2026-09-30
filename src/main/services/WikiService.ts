// =============================================================================
// WikiService — the `.kleron/wiki/` knowledge vault (main process).
// =============================================================================
// Reads and writes a git-tracked, Obsidian-compatible wiki vault and maintains
// a link index whose wikilinks resolve across BOTH wiki docs and kanban cards:
//   <project>/.kleron/wiki/<slug>.md   one frontmatter-markdown doc each
//   <project>/.kleron/board/<id>-<slug>.md  cards, linkable but owned by Kanban
//
// Design notes (mirrors KanbanService):
//  - Paths resolve against the OPEN PROJECT ROOT via an injected resolver
//    (defaults to projectState.getCurrentProjectPath) so worktree agents never
//    write the vault into their worktrees.
//  - Writes are atomic (tmp in the same dir, then rename).
//  - A wiki doc's filename (`name`) is its stable link identity and is NEVER
//    renamed on a title edit — unlike a card, whose file is owned by Kanban.
//  - Unknown frontmatter keys round-trip verbatim (`doc.extra`).
//  - Every path is confined to the vault (path-traversal guard).
//  - Electron-free so it is unit-testable in a node environment; the chokidar
//    watcher + `wiki:changed` broadcast live in WikiWatcher.ts (Phase A2).
//
// Link index: an in-memory cache keyed by node id keeps a {node, body} entry per
// wiki doc and board card. It is built lazily, mutated incrementally per file
// (`indexFile`/`removeFile` — the watcher's hooks), and invalidated on local
// mutations. Resolution and backlinks are derived from the cache on demand.
// =============================================================================

import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import { ulid } from 'ulid'
import { getCurrentProjectPath } from './projectState'
import { KanbanService } from './KanbanService'
import { archiveFile } from './archiveFile'
import { KLERON_DIR, KANBAN_CARDS_DIR } from '../../shared/kanban'
import {
  WIKI_DIR,
  parseWikilinks,
  normalizeWikiKey as normalizeKey,
  wikiBaseName as baseName,
  isUlidPrefixMatch,
  type WikiBacklink,
  type WikiDoc,
  type WikiDocCreate,
  type WikiDocUpdate,
  type WikiIndexEntry,
  type WikiIndexNode,
  type WikiLinkIndex,
  type WikiResolveResult,
  type WikiResolveVia,
  type WikiSearchResult
} from '../../shared/wiki'

const KNOWN_FRONTMATTER_KEYS = new Set(['title', 'created', 'updated'])

/** A cached linkable node plus the body text its outlinks are parsed from. */
interface CacheEntry {
  node: WikiIndexNode
  body: string
}

export class WikiService {
  /** Cards are owned by Kanban; we reuse its parser to index them as link nodes. */
  private readonly kanban: KanbanService

  /** Lazily-built link index cache, keyed by node id. Null = needs a rebuild. */
  private cache: Map<string, CacheEntry> | null = null

  constructor(private readonly resolveRoot: () => string | null = getCurrentProjectPath) {
    this.kanban = new KanbanService(resolveRoot)
  }

  // ── Path helpers ───────────────────────────────────────────────────────────

  /** Absolute project root; throws if no project is open. */
  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  /** `<project>/.kleron/wiki` for the open project (no existence guarantee). */
  vaultDir(): string {
    return path.join(this.root(), WIKI_DIR)
  }

  private boardDir(): string {
    return path.join(this.root(), KLERON_DIR, KANBAN_CARDS_DIR)
  }

  /**
   * Absolute path for a vault-relative `name`, confined to the vault. Throws if
   * the resolved path escapes `.kleron/wiki/` (path-traversal guard).
   */
  private vaultPathFor(name: string): string {
    const vault = path.resolve(this.vaultDir())
    const rel = name.endsWith('.md') ? name : `${name}.md`
    const resolved = path.resolve(vault, rel)
    if (resolved !== vault && !resolved.startsWith(vault + path.sep)) {
      throw new Error(`Wiki path "${name}" escapes the vault.`)
    }
    return resolved
  }

  /** Vault-relative name (posix, no extension) for an absolute vault file path. */
  private nameForPath(absPath: string): string {
    const rel = path.relative(this.vaultDir(), absPath)
    return rel.replace(/\.md$/i, '').split(path.sep).join('/')
  }

  // ── Initialization ─────────────────────────────────────────────────────────

  /** True when the vault directory exists. */
  isInitialized(): boolean {
    try {
      return fs.existsSync(this.vaultDir())
    } catch {
      return false
    }
  }

  /** Lazily create the vault on first write (never on read), like the board. */
  private ensureVault(): void {
    fs.mkdirSync(this.vaultDir(), { recursive: true })
  }

  /** Create the vault up front (Settings → Wiki → Auto-Create Vault). Idempotent. */
  init(): void {
    this.ensureVault()
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  /** All wiki docs, sorted by title (case-insensitive). Empty before the vault exists. */
  list(): WikiDoc[] {
    if (!this.isInitialized()) return []
    const docs: WikiDoc[] = []
    for (const abs of walkMarkdown(this.vaultDir())) {
      try {
        docs.push(this.parseDocFile(abs))
      } catch {
        // Skip unparseable files rather than failing the whole listing.
      }
    }
    return docs.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))
  }

  /** A single doc by vault-relative name, or null if it does not exist. */
  read(name: string): WikiDoc | null {
    const abs = this.vaultPathFor(name)
    if (!fs.existsSync(abs)) return null
    try {
      return this.parseDocFile(abs)
    } catch {
      return null
    }
  }

  /** Create a doc; auto-creates the vault on first write. Throws if it already exists. */
  create(input: WikiDocCreate): WikiDoc {
    const title = input.title?.trim()
    if (!title) throw new Error('A wiki document title is required.')

    const name = input.name?.trim() ? this.normalizeName(input.name) : slugify(title)
    const abs = this.vaultPathFor(name)
    if (fs.existsSync(abs)) {
      throw new Error(`A wiki document named "${name}" already exists.`)
    }

    this.ensureVault()
    const now = new Date().toISOString()
    const doc: WikiDoc = {
      name,
      title,
      body: input.body ?? '',
      created: now,
      updated: now,
      extra: {}
    }
    atomicWrite(abs, serializeDoc(doc))
    this.indexFile(abs)
    return doc
  }

  /** Patch a doc's title/body. The filename (`name`) is immutable so links stay valid. */
  update(name: string, patch: WikiDocUpdate): WikiDoc {
    const abs = this.vaultPathFor(name)
    if (!fs.existsSync(abs)) throw new Error(`No wiki document named "${name}".`)
    const doc = this.parseDocFile(abs)
    const beforeSignature = docContentSignature(doc)

    if (patch.title !== undefined) {
      const title = patch.title.trim()
      if (!title) throw new Error('A wiki document title cannot be empty.')
      doc.title = title
    }
    if (patch.body !== undefined) doc.body = patch.body

    // Idempotent write: a patch that changes nothing material (e.g. a re-save
    // with identical title/body) keeps the existing `updated` timestamp and
    // skips the rewrite, so the tracked doc stays byte-stable in git.
    if (docContentSignature(doc) === beforeSignature) {
      return doc
    }
    doc.updated = new Date().toISOString()

    atomicWrite(abs, serializeDoc(doc))
    this.indexFile(abs)
    return doc
  }

  /**
   * Delete a doc file. Returns false if no such doc exists. When `opts.archive`
   * is set, the file is soft-deleted into `.kleron/wiki/.arch/` instead of being
   * unlinked; the doc is dropped from the link index either way.
   */
  delete(name: string, opts?: { archive?: boolean }): boolean {
    const abs = this.vaultPathFor(name)
    if (!fs.existsSync(abs)) return false
    try {
      if (opts?.archive) archiveFile(abs)
      else fs.unlinkSync(abs)
      this.removeFile(abs)
      return true
    } catch {
      return false
    }
  }

  // ── Link index ───────────────────────────────────────────────────────────────

  /** Build (or return) the node/body cache spanning wiki docs + board cards. */
  private ensureCache(): Map<string, CacheEntry> {
    if (this.cache) return this.cache
    const cache = new Map<string, CacheEntry>()
    for (const doc of this.list()) {
      cache.set(`wiki:${doc.name}`, { node: this.wikiNode(doc), body: doc.body })
    }
    for (const entry of this.cardEntries()) {
      cache.set(entry.node.id, entry)
    }
    this.cache = cache
    return cache
  }

  /** Drop the cache so the next index read rebuilds from disk. */
  invalidate(): void {
    this.cache = null
  }

  /**
   * Incrementally re-index a single changed file (wiki doc or board card). The
   * watcher calls this on every add/change so the index never needs a full
   * rescan. A vanished file is removed.
   */
  indexFile(absPath: string): void {
    const cache = this.ensureCache()
    const id = this.idForPath(absPath)
    if (!id) return
    if (!fs.existsSync(absPath)) {
      cache.delete(id)
      return
    }
    const entry = this.entryForPath(absPath)
    if (entry) cache.set(id, entry)
    else cache.delete(id)
  }

  /** Drop a deleted file's node from the index. */
  removeFile(absPath: string): void {
    if (!this.cache) return
    const id = this.idForPath(absPath)
    if (id) this.cache.delete(id)
  }

  /** Re-index every board card (the WikiWatcher hook for `kanban:changed`). */
  reindexCards(): void {
    const cache = this.ensureCache()
    for (const id of [...cache.keys()]) {
      if (id.startsWith('card:')) cache.delete(id)
    }
    for (const entry of this.cardEntries()) cache.set(entry.node.id, entry)
  }

  /** Condensed node list for autocomplete: `{ name, title, kind }`. */
  getIndex(): WikiIndexEntry[] {
    return this.nodes().map((n) => ({ name: n.name, title: n.title, kind: n.kind }))
  }

  /** Resolve a single link target through the precedence tiers. */
  resolveLink(target: string): WikiResolveResult {
    return this.resolveTarget(target, this.nodes())
  }

  /** Source nodes (with their link occurrences) that link to `target`. */
  getBacklinks(target: string): WikiBacklink[] {
    const cache = this.ensureCache()
    const nodes = [...cache.values()].map((e) => e.node)
    const targetNode = this.findNode(target, nodes)
    if (!targetNode) return []

    const backlinks: WikiBacklink[] = []
    for (const { node, body } of cache.values()) {
      if (node.id === targetNode.id) continue
      const hits = parseWikilinks(body).filter(
        (l) => this.resolveTarget(l.target, nodes).target?.id === targetNode.id
      )
      if (hits.length) backlinks.push({ source: node, links: hits })
    }
    return backlinks.sort((a, b) => a.source.title.localeCompare(b.source.title))
  }

  /** Full forward/reverse/broken link maps across the whole graph. */
  buildLinkIndex(): WikiLinkIndex {
    const cache = this.ensureCache()
    const nodes = [...cache.values()].map((e) => e.node)
    const outlinks: Record<string, string[]> = {}
    const backlinks: Record<string, string[]> = {}
    const broken: Record<string, string[]> = {}

    for (const { node, body } of cache.values()) {
      const out = new Set<string>()
      for (const link of parseWikilinks(body)) {
        const res = this.resolveTarget(link.target, nodes)
        if (res.target) {
          out.add(res.target.id)
          ;(backlinks[res.target.id] ??= []).push(node.id)
        } else {
          ;(broken[node.id] ??= []).push(link.target)
        }
      }
      if (out.size) outlinks[node.id] = [...out]
    }
    // Dedupe backlink sources (a node may link the same target twice).
    for (const id of Object.keys(backlinks)) backlinks[id] = [...new Set(backlinks[id])]
    return { outlinks, backlinks, broken }
  }

  // ── Search ───────────────────────────────────────────────────────────────────

  /** Scored title + content search over the vault (no external dependency). */
  search(query: string): WikiSearchResult[] {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const terms = q.split(/\s+/).filter(Boolean)

    const results: WikiSearchResult[] = []
    for (const doc of this.list()) {
      const title = doc.title.toLowerCase()
      const body = doc.body.toLowerCase()
      let score = 0
      let bestIndex = -1
      for (const term of terms) {
        if (title === term) score += 50
        else if (title.includes(term)) score += 10
        if (doc.name.toLowerCase().includes(term)) score += 5
        const occurrences = countOccurrences(body, term)
        score += occurrences
        if (occurrences > 0 && bestIndex < 0) bestIndex = body.indexOf(term)
      }
      if (score > 0) {
        results.push({
          name: doc.name,
          title: doc.title,
          score,
          excerpt: bestIndex >= 0 ? excerptAround(doc.body, bestIndex) : ''
        })
      }
    }
    return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
  }

  // ── Internals: nodes ─────────────────────────────────────────────────────────

  private nodes(): WikiIndexNode[] {
    return [...this.ensureCache().values()].map((e) => e.node)
  }

  private wikiNode(doc: WikiDoc): WikiIndexNode {
    return {
      id: `wiki:${doc.name}`,
      kind: 'wiki',
      name: doc.name,
      title: doc.title,
      path: this.vaultPathFor(doc.name),
      updated: doc.updated
    }
  }

  /** Build a {node, body} entry for every board card via the Kanban parser. */
  private cardEntries(): CacheEntry[] {
    let cards: ReturnType<KanbanService['listCards']>
    try {
      cards = this.kanban.listCards()
    } catch {
      return []
    }
    const entries: CacheEntry[] = []
    for (const card of cards) {
      const abs = this.kanban.getCardPath(card.taskId)
      const base = abs ? path.basename(abs, '.md') : card.taskId
      entries.push({
        node: {
          id: `card:${card.taskId}`,
          kind: 'card',
          name: base,
          title: card.title,
          taskId: card.taskId,
          path: abs ?? '',
          updated: card.updated
        },
        body: card.body
      })
    }
    return entries
  }

  /** Node id for an absolute path (wiki doc or board card), or null if neither. */
  private idForPath(absPath: string): string | null {
    const abs = path.resolve(absPath)
    const vault = path.resolve(this.vaultDir())
    if (abs.startsWith(vault + path.sep)) {
      if (hasDotSegment(vault, abs)) return null
      return `wiki:${this.nameForPath(abs)}`
    }
    const board = path.resolve(this.boardDir())
    if (abs.startsWith(board + path.sep) && abs.endsWith('.md')) {
      if (hasDotSegment(board, abs)) return null
      return `card:${this.taskIdForCardPath(abs)}`
    }
    return null
  }

  /** Read a single file into a {node, body} cache entry. */
  private entryForPath(absPath: string): CacheEntry | null {
    const abs = path.resolve(absPath)
    const vault = path.resolve(this.vaultDir())
    if (abs.startsWith(vault + path.sep)) {
      try {
        const doc = this.parseDocFile(abs)
        return { node: this.wikiNode(doc), body: doc.body }
      } catch {
        return null
      }
    }
    const board = path.resolve(this.boardDir())
    if (abs.startsWith(board + path.sep)) {
      const taskId = this.taskIdForCardPath(abs)
      const card = this.kanban.getCard(taskId)
      if (!card) return null
      return {
        node: {
          id: `card:${card.taskId}`,
          kind: 'card',
          name: path.basename(abs, '.md'),
          title: card.title,
          taskId: card.taskId,
          path: abs,
          updated: card.updated
        },
        body: card.body
      }
    }
    return null
  }

  /** A card's taskId — frontmatter first, falling back to the filename prefix. */
  private taskIdForCardPath(absPath: string): string {
    try {
      const { data } = matter(fs.readFileSync(absPath, 'utf8'))
      if (typeof data.taskId === 'string') return data.taskId
    } catch {
      // Fall back to the filename prefix below.
    }
    return path.basename(absPath).split('-')[0]
  }

  // ── Internals: resolution ────────────────────────────────────────────────────

  /**
   * Resolve a link target across the precedence tiers:
   *   wiki filename → card filename → card title → ULID-prefix → broken.
   * Within a tier, the newest node wins (collision handling); the losers are
   * surfaced in `ambiguous`. Wiki-before-card tier order enforces "wiki > board".
   */
  private resolveTarget(target: string, nodes: WikiIndexNode[]): WikiResolveResult {
    const key = normalizeKey(target)
    const tiers: Array<[WikiResolveVia, (n: WikiIndexNode) => boolean]> = [
      ['wiki-filename', (n) => n.kind === 'wiki' && normalizeKey(baseName(n.name)) === key],
      ['card-filename', (n) => n.kind === 'card' && normalizeKey(n.name) === key],
      ['card-title', (n) => n.kind === 'card' && normalizeKey(n.title) === key],
      ['ulid-prefix', (n) => n.kind === 'card' && isUlidPrefixMatch(target, n.taskId)]
    ]

    for (const [via, predicate] of tiers) {
      const matches = nodes.filter(predicate)
      if (matches.length === 0) continue
      const [winner, ...losers] = matches.sort(
        (a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id)
      )
      return {
        status: winner.kind,
        target: winner,
        via,
        ...(losers.length ? { ambiguous: losers } : {})
      }
    }
    return { status: 'broken', target: null }
  }

  /** Find a node by id, by exact name, or by resolving it as a link target. */
  private findNode(target: string, nodes: WikiIndexNode[]): WikiIndexNode | null {
    const byId = nodes.find((n) => n.id === target)
    if (byId) return byId
    return this.resolveTarget(target, nodes).target
  }

  // ── Internals: parsing ───────────────────────────────────────────────────────

  private parseDocFile(absPath: string): WikiDoc {
    const raw = fs.readFileSync(absPath, 'utf8')
    const { data, content } = matter(raw)
    const fm = data as Record<string, unknown>

    const extra: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(fm)) {
      if (!KNOWN_FRONTMATTER_KEYS.has(key)) extra[key] = value
    }

    const name = this.nameForPath(absPath)
    const body = content.replace(/^\n+/, '').replace(/\s+$/, '')
    const fallbackTime = (() => {
      try {
        return fs.statSync(absPath).mtime.toISOString()
      } catch {
        return new Date().toISOString()
      }
    })()

    return {
      name,
      title:
        typeof fm.title === 'string' && fm.title.trim()
          ? fm.title
          : (firstHeading(body) ?? baseName(name)),
      body,
      created: typeof fm.created === 'string' ? fm.created : fallbackTime,
      updated: typeof fm.updated === 'string' ? fm.updated : fallbackTime,
      extra
    }
  }

  /** Sanitize a caller-supplied name: strip `.md`, guard traversal, posix-ify. */
  private normalizeName(name: string): string {
    const trimmed = name.trim().replace(/\.md$/i, '')
    // Re-run the vault guard via vaultPathFor and map back to a clean rel name.
    return this.nameForPath(this.vaultPathFor(trimmed))
  }
}

// ── Module-level helpers ───────────────────────────────────────────────────────

/**
 * Serialize a doc to frontmatter-markdown with a stable key order (clean git
 * diffs). Foreign keys are re-emitted after the known ones.
 */
function serializeDoc(doc: WikiDoc): string {
  const frontmatter: Record<string, unknown> = {
    title: doc.title,
    created: doc.created,
    updated: doc.updated
  }
  for (const [key, value] of Object.entries(doc.extra)) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key)) frontmatter[key] = value
  }
  const body = doc.body.trim()
  return matter.stringify(body ? `${body}\n` : '', frontmatter)
}

/**
 * Serialized form of a doc with the volatile `updated` timestamp neutralized, so
 * an unchanged signature means a write would only churn the timestamp. The
 * idempotent-write check in `update` skips those writes.
 */
function docContentSignature(doc: WikiDoc): string {
  return serializeDoc({ ...doc, updated: '' })
}

/**
 * True when `abs` lives under a dot-prefixed subfolder of `base` (e.g. an
 * archived file in `.arch/`). Mirrors `walkMarkdown`'s dot-entry skip so an
 * archived doc/card is never (re-)indexed when the watcher observes its move.
 */
function hasDotSegment(base: string, abs: string): boolean {
  const rel = path.relative(base, abs)
  const segments = rel.split(path.sep)
  // The final segment is the filename itself; only intermediate dirs matter.
  return segments.slice(0, -1).some((seg) => seg.startsWith('.'))
}

/** Recursively collect absolute paths of every `.md` file under `dir`. */
function walkMarkdown(dir: string): string[] {
  const out: string[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkMarkdown(abs))
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(abs)
  }
  return out
}

/** Filesystem-safe slug derived from a doc title. */
function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
  return slug || 'untitled'
}

/** First markdown H1/H2 heading text in a body, or null. */
function firstHeading(body: string): string | null {
  const m = body.match(/^#{1,2}\s+(.+?)\s*$/m)
  return m ? m[1].trim() : null
}

/** Count non-overlapping occurrences of `term` in `haystack` (both lowercased). */
function countOccurrences(haystack: string, term: string): number {
  if (!term) return 0
  let count = 0
  let from = 0
  for (;;) {
    const i = haystack.indexOf(term, from)
    if (i < 0) break
    count++
    from = i + term.length
  }
  return count
}

/** A ~120-char excerpt centered on `index`, with ellipses. */
function excerptAround(body: string, index: number): string {
  const radius = 60
  const start = Math.max(0, index - radius)
  const end = Math.min(body.length, index + radius)
  const slice = body.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${slice}${end < body.length ? '…' : ''}`
}

/** Write `content` to `filePath` atomically via a same-directory temp + rename. */
function atomicWrite(filePath: string, content: string): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}

/** Shared singleton bound to the currently-open project. */
export const wikiService = new WikiService()
