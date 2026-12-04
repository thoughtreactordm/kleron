// =============================================================================
// WikiService — the `.kleron/wiki/` knowledge vault (main process).
// =============================================================================
// Reads and writes a git-tracked, Obsidian-compatible wiki vault and maintains
// a link index whose wikilinks resolve across BOTH wiki docs and kanban cards:
//   <project>/.kleron/wiki/<slug>.md   one frontmatter-markdown doc each
//   <project>/.kleron/board/<id>-<slug>.md  cards, linkable but owned by Kanban
//
// Design notes (mirrors KanbanService):
//  - Paths resolve per call against a PM root via an injected resolver. The
//    `wikiService` singleton resolves the visible space's (getPmRoot); anything
//    bound to another space takes `new WikiService(() => root)`. Worktree
//    agents never write the vault into their worktrees.
//  - Writes are atomic (tmp in the same dir, then rename).
//  - I/O is async (fs.promises). Writes queue per PM root (`serialByKey`), so
//    two edits to one doc can't interleave and lose one; reads don't queue.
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
// Caches are keyed by root (WS35-10). A root a WikiWatcher keeps fresh shares
// one cache across every instance bound to it; any other root's cache lives on
// the instance and is dropped when that instance resolves another root.
// =============================================================================

import fs from 'fs/promises'
import type { Dirent } from 'fs'
import path from 'path'
import { parse as parseFrontmatter, stringify as stringifyFrontmatter } from '../util/frontmatter'
import { getPmRoot } from './projectState'
import { KanbanService } from './KanbanService'
import { archiveFile } from './archiveFile'
import { atomicWriteFile as atomicWrite, statOrNull } from './fileOps'
import { createKeyedSerial } from '../util/serialByKey'
import { KLERON_DIR, KANBAN_CARDS_DIR, type KanbanCard } from '../../shared/kanban'
import {
  WIKI_DIR,
  PERSONAL_WIKI_FOLDER,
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
import {
  addHeadingAnchor,
  findAnchor,
  parseSpecRef,
  type WikiAnchorResult,
  type WikiEnsureAnchorResult
} from '../../shared/wikiAnchors'
import { scoreTextMatch, searchTerms } from '../../shared/textSearch'

export const KNOWN_FRONTMATTER_KEYS = new Set(['title', 'created', 'updated'])

/** A cached linkable node plus the body text its outlinks are parsed from. */
interface CacheEntry {
  node: WikiIndexNode
  body: string
}

/** A link index: node id → entry. */
type LinkCache = Map<string, CacheEntry>

/**
 * The link caches of the roots a WikiWatcher keeps fresh, shared by every
 * instance bound to that root: the visible-space singleton and a hidden space's
 * bound tools read one index. A null value means "rebuild on the next read".
 */
const sharedCaches = new Map<string, LinkCache | null>()

/**
 * Bumped per root whenever its index is dropped, so a rebuild that started
 * before the drop doesn't store what it read (it may have missed the change).
 */
const cacheGenerations = new Map<string, number>()

/** Vault writes, queued per PM root across every instance bound to it. */
const serialByRoot = createKeyedSerial()

/** A WikiWatcher now keeps `root` fresh: share its link cache (pmWatchers.ts). */
export function shareLinkCache(root: string): void {
  if (!sharedCaches.has(root)) sharedCaches.set(root, null)
}

/** No watcher keeps `root` fresh any more: drop its shared link cache. */
export function unshareLinkCache(root: string): void {
  sharedCaches.delete(root)
}

export class WikiService {
  /** Cards are owned by Kanban; we reuse its parser to index them as link nodes. */
  private readonly kanban: KanbanService

  /** The link cache of a root no watcher keeps fresh, held for that root alone. */
  private own: { root: string; cache: LinkCache } | null = null

  constructor(private readonly resolveRoot: () => string | null = getPmRoot) {
    this.kanban = new KanbanService(resolveRoot)
  }

  /** This call's root's built link cache, or null when it needs a (re)build. */
  private cachedIndex(): LinkCache | null {
    const root = this.root()
    if (sharedCaches.has(root)) return sharedCaches.get(root) ?? null
    return this.own?.root === root ? this.own.cache : null
  }

  private storeIndex(cache: LinkCache | null): void {
    const root = this.root()
    if (!cache) cacheGenerations.set(root, this.generation() + 1)
    if (sharedCaches.has(root)) sharedCaches.set(root, cache)
    else this.own = cache ? { root, cache } : null
  }

  private generation(): number {
    return cacheGenerations.get(this.root()) ?? 0
  }

  /** Run a write after every earlier one on this root has finished. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    return serialByRoot(this.root(), task)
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
  async isInitialized(): Promise<boolean> {
    let dir: string
    try {
      dir = this.vaultDir()
    } catch {
      // no project open: not initialized
      return false
    }
    return (await statOrNull(dir)) !== null
  }

  /** Lazily create the vault on first write (never on read), like the board. */
  private async ensureVault(): Promise<void> {
    await fs.mkdir(this.vaultDir(), { recursive: true })
  }

  /**
   * Before a write under `personal/`, give that folder a `*` ignore file, so
   * the owner's own docs never reach git. An ignore file already there is kept.
   */
  private async ensurePersonalIgnored(abs: string): Promise<void> {
    if (this.nameForPath(abs).split('/')[0] !== PERSONAL_WIKI_FOLDER) return
    const dir = path.join(this.vaultDir(), PERSONAL_WIKI_FOLDER)
    await fs.mkdir(dir, { recursive: true })
    try {
      // 'wx' leaves an ignore file that's already there untouched
      await fs.writeFile(path.join(dir, '.gitignore'), '*\n', { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }

  /** Create the vault up front (Settings → Wiki → Auto-Create Vault). Idempotent. */
  async init(): Promise<void> {
    return this.ensureVault()
  }

  // ── CRUD ───────────────────────────────────────────────────────────────────

  /** All wiki docs, sorted by title (case-insensitive). Empty before the vault exists. */
  async list(): Promise<WikiDoc[]> {
    if (!(await this.isInitialized())) return []
    const parsed = await Promise.all(
      (await walkMarkdown(this.vaultDir())).map((abs) =>
        this.parseDocFile(abs).catch(() => {
          // Skip unparseable files rather than failing the whole listing.
          return null
        })
      )
    )
    const docs = parsed.filter((doc): doc is WikiDoc => doc !== null)
    return docs.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))
  }

  /** A single doc by vault-relative name, or null if it does not exist. */
  async read(name: string): Promise<WikiDoc | null> {
    const abs = this.vaultPathFor(name)
    try {
      return await this.parseDocFile(abs)
    } catch {
      // missing, or unparseable: reads as missing, same as list() skipping it
      return null
    }
  }

  /** Create a doc; auto-creates the vault on first write. Throws if it already exists. */
  async create(input: WikiDocCreate): Promise<WikiDoc> {
    const title = input.title?.trim()
    if (!title) throw new Error('A wiki document title is required.')

    const name = input.name?.trim() ? this.normalizeName(input.name) : slugify(title)
    const abs = this.vaultPathFor(name)
    return this.serial(() => this.createNow(input, title, name, abs))
  }

  private async createNow(
    input: WikiDocCreate,
    title: string,
    name: string,
    abs: string
  ): Promise<WikiDoc> {
    if (await statOrNull(abs)) {
      throw new Error(`A wiki document named "${name}" already exists.`)
    }

    await this.ensureVault()
    await this.ensurePersonalIgnored(abs)
    const now = new Date().toISOString()
    const doc: WikiDoc = {
      name,
      title,
      body: input.body ?? '',
      created: input.created ?? now,
      updated: now,
      extra: { ...input.extra }
    }
    await atomicWrite(abs, serializeDoc(doc))
    await this.indexFile(abs)
    return doc
  }

  /** Patch a doc's title/body. The filename (`name`) is immutable so links stay valid. */
  async update(name: string, patch: WikiDocUpdate): Promise<WikiDoc> {
    const abs = this.vaultPathFor(name)
    return this.serial(() => this.updateNow(name, abs, patch))
  }

  private async updateNow(name: string, abs: string, patch: WikiDocUpdate): Promise<WikiDoc> {
    if (!(await statOrNull(abs))) throw new Error(`No wiki document named "${name}".`)
    const doc = await this.parseDocFile(abs)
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

    await this.ensurePersonalIgnored(abs)
    await atomicWrite(abs, serializeDoc(doc))
    await this.indexFile(abs)
    return doc
  }

  /**
   * Delete a doc file. Returns false if no such doc exists. When `opts.archive`
   * is set, the file is soft-deleted into `.kleron/wiki/.arch/` instead of being
   * unlinked; the doc is dropped from the link index either way.
   */
  async delete(name: string, opts?: { archive?: boolean }): Promise<boolean> {
    const abs = this.vaultPathFor(name)
    return this.serial(async () => {
      if (!(await statOrNull(abs))) return false
      try {
        if (opts?.archive) await archiveFile(abs)
        else await fs.unlink(abs)
        this.removeFile(abs)
        return true
      } catch (err) {
        console.error('[wiki:delete] could not delete or archive doc', { path: abs }, err)
        return false
      }
    })
  }

  // ── Link index ───────────────────────────────────────────────────────────────

  /** Build (or return) the node/body cache spanning wiki docs + board cards. */
  private async ensureCache(): Promise<LinkCache> {
    const cached = this.cachedIndex()
    if (cached) return cached
    const generation = this.generation()
    const [docs, cards] = await Promise.all([this.list(), this.cardEntries()])
    // Another caller's build finished first: share it.
    const raced = this.cachedIndex()
    if (raced) return raced
    const cache: LinkCache = new Map()
    for (const doc of docs) {
      cache.set(`wiki:${doc.name}`, { node: this.wikiNode(doc), body: doc.body })
    }
    for (const entry of cards) {
      cache.set(entry.node.id, entry)
    }
    // Dropped mid-build: use what was read for this call, but don't keep it.
    if (this.generation() === generation) this.storeIndex(cache)
    return cache
  }

  /** Drop this root's cache so the next index read rebuilds from disk. */
  invalidate(): void {
    this.storeIndex(null)
  }

  /**
   * Incrementally re-index a single changed file (wiki doc or board card). The
   * watcher calls this on every add/change so the index never needs a full
   * rescan. A vanished file is removed.
   */
  async indexFile(absPath: string): Promise<void> {
    const id = this.idForPath(absPath)
    if (!id) return
    const cache = await this.ensureCache()
    // A vanished or unreadable file has no entry, so it leaves the index.
    const entry = await this.entryForPath(absPath)
    if (entry) cache.set(id, entry)
    else cache.delete(id)
  }

  /** Drop a deleted file's node from the index. */
  removeFile(absPath: string): void {
    const cache = this.cachedIndex()
    if (!cache) {
      // A build in flight may already have read this file: don't let it be kept.
      if (this.idForPath(absPath)) cacheGenerations.set(this.root(), this.generation() + 1)
      return
    }
    const id = this.idForPath(absPath)
    if (id) cache.delete(id)
  }

  /** Re-index every board card (the WikiWatcher hook for `kanban:changed`). */
  async reindexCards(): Promise<void> {
    const cache = await this.ensureCache()
    const entries = await this.cardEntries()
    for (const id of [...cache.keys()]) {
      if (id.startsWith('card:')) cache.delete(id)
    }
    for (const entry of entries) cache.set(entry.node.id, entry)
  }

  /** Condensed node list for autocomplete: `{ name, title, kind }`. */
  async getIndex(): Promise<WikiIndexEntry[]> {
    return (await this.nodes()).map((n) => ({ name: n.name, title: n.title, kind: n.kind }))
  }

  /** Resolve a single link target through the precedence tiers. */
  async resolveLink(target: string): Promise<WikiResolveResult> {
    return this.resolveTarget(target, await this.nodes())
  }

  /** Source nodes (with their link occurrences) that link to `target`. */
  async getBacklinks(target: string): Promise<WikiBacklink[]> {
    const cache = await this.ensureCache()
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
  async buildLinkIndex(): Promise<WikiLinkIndex> {
    const cache = await this.ensureCache()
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
  async search(query: string): Promise<WikiSearchResult[]> {
    const terms = searchTerms(query)
    if (!terms.length) return []

    const results: WikiSearchResult[] = []
    for (const doc of await this.list()) {
      const { score, excerpt } = scoreTextMatch(doc, terms)
      if (score > 0) results.push({ name: doc.name, title: doc.title, score, excerpt })
    }
    return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
  }

  // ── Spec anchors (spec-spec-to-ship K40) ─────────────────────────────────────

  /**
   * Resolve a `specRef` (`doc#H21` or `doc#^id`) to its place in the doc. A
   * missing doc, a malformed ref and a missing anchor all read as not found.
   */
  async resolveAnchor(ref: string): Promise<WikiAnchorResult> {
    const parsed = parseSpecRef(ref)
    const kind = parsed?.kind ?? (ref.includes('#^') ? 'block' : 'decision')
    const doc = parsed ? await this.specDoc(parsed.doc) : null
    if (!parsed || !doc) return { found: false, line: null, kind, excerpt: '' }
    return findAnchor(doc.body, parsed.kind, parsed.id)
  }

  /**
   * Give the section headed `sectionHeading` in `doc` a block id so a card can
   * cite it, writing `^<slug>` to the end of the heading line. A heading that
   * already has an id keeps it and nothing is written. Throws when the doc or
   * the heading does not exist.
   */
  async ensureAnchor(docRef: string, sectionHeading: string): Promise<WikiEnsureAnchorResult> {
    // Queued as one write: the doc read here is the one the anchor is added to.
    return this.serial(async () => {
      const doc = await this.specDoc(docRef)
      if (!doc) throw new Error(`No wiki document named "${docRef}".`)
      const edit = addHeadingAnchor(doc.body, sectionHeading)
      if (!edit) throw new Error(`No heading "${sectionHeading}" in "${doc.name}".`)
      if (edit.body !== null) {
        await this.updateNow(doc.name, this.vaultPathFor(doc.name), { body: edit.body })
      }
      return { id: edit.id, ref: `${doc.name}#^${edit.id}`, line: edit.line, created: edit.created }
    })
  }

  /** A spec doc by exact name, else by resolving it as a wikilink target. */
  private async specDoc(docRef: string): Promise<WikiDoc | null> {
    const direct = await this.read(docRef)
    if (direct) return direct
    const res = await this.resolveLink(docRef)
    return res.status === 'wiki' && res.target ? this.read(res.target.name) : null
  }

  // ── Internals: nodes ─────────────────────────────────────────────────────────

  private async nodes(): Promise<WikiIndexNode[]> {
    return [...(await this.ensureCache()).values()].map((e) => e.node)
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
  private async cardEntries(): Promise<CacheEntry[]> {
    let cards: KanbanCard[]
    try {
      cards = await this.kanban.listCards()
    } catch (err) {
      console.warn('[wiki:board-cards] could not list kanban cards for the index', err)
      return []
    }
    const entries: CacheEntry[] = []
    for (const card of cards) {
      const abs = await this.kanban.getCardPath(card.taskId)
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
  private async entryForPath(absPath: string): Promise<CacheEntry | null> {
    const abs = path.resolve(absPath)
    const vault = path.resolve(this.vaultDir())
    if (abs.startsWith(vault + path.sep)) {
      try {
        const doc = await this.parseDocFile(abs)
        return { node: this.wikiNode(doc), body: doc.body }
      } catch {
        // doc deleted or mid-write while being indexed: skip it (called per changed file)
        return null
      }
    }
    const board = path.resolve(this.boardDir())
    if (abs.startsWith(board + path.sep)) {
      const taskId = await this.taskIdForCardPath(abs)
      const card = await this.kanban.getCard(taskId)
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
  private async taskIdForCardPath(absPath: string): Promise<string> {
    try {
      const { data } = parseFrontmatter(await fs.readFile(absPath, 'utf8'))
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

  private async parseDocFile(absPath: string): Promise<WikiDoc> {
    const raw = await fs.readFile(absPath, 'utf8')
    const { data, content } = parseFrontmatter(raw)
    const fm = data as Record<string, unknown>

    const extra: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(fm)) {
      if (!KNOWN_FRONTMATTER_KEYS.has(key)) extra[key] = value
    }

    const name = this.nameForPath(absPath)
    const body = content.replace(/^\n+/, '').replace(/\s+$/, '')
    // the file vanished between read and stat: fall back to the current time
    const fallbackTime =
      (await statOrNull(absPath))?.mtime.toISOString() ?? new Date().toISOString()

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
  return stringifyFrontmatter(body ? `${body}\n` : '', frontmatter)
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
async function walkMarkdown(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    // directory missing or unreadable (e.g. vault removed mid-walk): nothing to collect
    return out
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walkMarkdown(abs)))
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

/** Shared singleton bound to the visible space. Background work binds its own root. */
export const wikiService = new WikiService()
