import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { net, shell } from 'electron'
import { parse as parseFrontmatter } from '../util/frontmatter'
import { ulid } from 'ulid'
import {
  PROSE_ASSETS_DIR,
  PROSE_CHANGED_CHANNEL,
  PROSE_CONFIG_FILE,
  PROSE_PM_ROOT_KEY,
  PROSE_MARKDOWN_RE,
  PROSE_MAX_IMAGE_BYTES,
  addProsePin,
  emptyProseConfig,
  forgetProseRef,
  joinProseRelPath,
  listProseRelativeLinks,
  moveProseRefs,
  normalizeProseRelPath,
  parseProseConfig,
  proseNewDocName,
  proseImageExt,
  proseImageName,
  pruneProseConfig,
  pushProseRecent,
  relocateProseRef,
  removeProsePin,
  rewriteProseLinks,
  sameProseRef,
  serializeProseConfig,
  setProseFavorite,
  setProseOrder,
  setProsePinLabel,
  splitProseRef,
  translateProseRoots,
  validateProseEntryName,
  validateProseWikiName,
  type ProseConfig,
  type ProseDocListing,
  type ProseEntryResult,
  type ProseImageResult,
  type ProseImageSource,
  type ProseMoveResult,
  type ProsePromotePlan,
  type ProsePromoteResult,
  type ProseRef,
  type ProseSearchResult,
  type ProseState
} from '../../shared/prose'
import { normalizeWikiKey } from '../../shared/wiki'
import { store } from '../store'
import { listProseDocs, proseDocTitle, searchProsePins, type ProseSearchPin } from './proseSearch'
import { KNOWN_FRONTMATTER_KEYS, wikiService } from './WikiService'
import { isRealPathWithinRoot } from '../util/pathConfinement'
import { assertPublicHttpUrl } from '../util/urlSafety'
import { assertMovable, describeFsError, renameEntry, statOrNull, trashPath } from './fileOps'
import { getPmRoot, spacesWithPmRoot, workspaceForPmRoot } from './projectState'
import { broadcast } from './windowBroadcast'

/** A workspace folder this window can read, with its portable `prose.json` key. */
interface RootBinding {
  /** Session folder id — what the renderer sees. */
  id: string
  /** PM-root-relative path — what `prose.json` stores. */
  key: string
  path: string
}

interface DiskRead {
  config: ProseConfig
  /** Raw file text; null when the file doesn't exist. */
  text: string | null
  error: string | null
}

/** The available folders of the live space whose PM root is `pm`. */
function rootBindings(pm: string | null): RootBinding[] {
  const ws = pm ? workspaceForPmRoot(pm) : null
  if (!ws || !pm) return []
  return ws.folders
    .filter((f) => f.available)
    .map((f) => {
      const rel = path.relative(pm, f.path).split(path.sep).join('/')
      return { id: f.id, key: rel || PROSE_PM_ROOT_KEY, path: f.path }
    })
}

/**
 * Per PM root, the state last broadcast and the `prose.json` problem last
 * logged. Shared by every instance on that root, so the watcher and the
 * visible-space singleton never send the same state twice.
 */
const lastBroadcast = new Map<string, string>()
const reportedError = new Map<string, string>()

/**
 * Reads and writes `.kleron/prose.json` in a PM root (WS27-2): pins, favorites
 * and manual order for the Prose navigator, plus the local-only Recent list.
 *
 * The root resolves per call (WS35-10). The `proseConfigService` singleton
 * serves the renderer's calls on the visible space (getPmRoot); each live
 * space's `prose.json` is watched by an instance bound to its PM root
 * (pmWatchers.ts), whose broadcasts are tagged with that root's spaces.
 *
 * The file is read fresh on every call — it is tiny, and that leaves no cache to
 * go stale under external edits. Writes are idempotent: a mutation that leaves
 * the canonical text unchanged touches nothing, so git never sees churn.
 */
export class ProseConfigService {
  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  /** Latest search per window; an older one sees a newer number and stops. */
  private searchSeq = new Map<number, number>()

  constructor(private readonly resolveRoot: () => string | null = getPmRoot) {}

  /** Watch this instance's root's `prose.json` and replace any prior watch. */
  start(): void {
    this.stop()
    const pm = this.requireProject()
    lastBroadcast.set(pm, JSON.stringify(this.getState()))
    this.watcher = chokidar.watch(this.configPath(), { ignoreInitial: true })
    this.watcher.on('all', () => this.scheduleNotify())
  }

  stop(): void {
    const wasWatching = this.watcher !== null
    void this.watcher?.close()
    this.watcher = null
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = null
    const pm = this.resolveRoot()
    if (wasWatching && pm) {
      lastBroadcast.delete(pm)
      reportedError.delete(pm)
    }
  }

  /** This call's root's folders, as `prose.json` and the renderer name them. */
  private bindings(): RootBinding[] {
    return rootBindings(this.resolveRoot())
  }

  getState(): ProseState {
    const bindings = this.bindings()
    const toSession = new Map(bindings.map((b) => [b.key, b.id]))
    const disk = this.read()
    const config = disk.error ? emptyProseConfig() : this.prune(disk.config, bindings)
    const recent = this.storedRecent()
      .filter((ref) => this.exists(ref, bindings))
      .flatMap((ref) => {
        const rootId = toSession.get(ref.rootId)
        return rootId ? [{ rootId, relPath: ref.relPath }] : []
      })
    return { config: translateProseRoots(config, toSession), recent, error: disk.error }
  }

  pin(ref: ProseRef, label?: string): ProseState {
    const bindings = this.bindings()
    const target = this.toDisk(ref, bindings)
    const abs = this.absPath(target, bindings)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      throw new Error(`Can't pin "${target.relPath || '/'}": it isn't a folder in the workspace.`)
    }
    return this.mutate((config) => addProsePin(config, target, ulid(), label).config)
  }

  unpin(pinId: string): ProseState {
    return this.mutate((config) => removeProsePin(config, pinId))
  }

  setPinLabel(pinId: string, label: string | null): ProseState {
    return this.mutate((config) => setProsePinLabel(config, pinId, label))
  }

  setFavorite(ref: ProseRef, favorite: boolean): ProseState {
    const bindings = this.bindings()
    const target = this.toDisk(ref, bindings)
    if (favorite && !fs.existsSync(this.absPath(target, bindings))) {
      throw new Error(`Can't favorite "${target.relPath}": it no longer exists.`)
    }
    return this.mutate((config) => setProseFavorite(config, target, favorite))
  }

  setOrder(folder: ProseRef, names: string[]): ProseState {
    const bindings = this.bindings()
    const target = this.toDisk(folder, bindings)
    this.absPath(target, bindings)
    return this.mutate((config) => setProseOrder(config, target, names))
  }

  /** Record a doc as just opened. Recent is local app state, never `prose.json`. */
  touchRecent(ref: ProseRef): ProseState {
    const pm = this.requireProject()
    const target = this.toDisk(ref, this.bindings())
    const all = { ...(store.get('proseRecent') ?? {}) }
    all[pm] = pushProseRecent(all[pm] ?? [], target)
    store.set('proseRecent', all)
    return this.notify()
  }

  // ── File operations (WS27-6) ───────────────────────────────────────────────
  // Real files and folders (D8). Each one keeps prose.json in step, so a move
  // carries its pins, favorites and order with it.

  /** Create a doc in `folder` from a typed title (slugified, seeds `# Title`) or a file name. */
  createDoc(folder: ProseRef, input: string): ProseEntryResult {
    const { name, title } = proseNewDocName(input)
    const abs = this.childPath(folder, name)
    try {
      // `wx` refuses to overwrite: a name collision is an error, never data loss.
      fs.writeFileSync(abs, title ? `# ${title}\n\n` : '', { encoding: 'utf8', flag: 'wx' })
    } catch (err) {
      throw describeFsError(err, name, path.dirname(abs))
    }
    return { state: this.notify(), path: abs }
  }

  createFolder(folder: ProseRef, name: string): ProseEntryResult {
    const clean = validateProseEntryName(name)
    const abs = this.childPath(folder, clean)
    try {
      fs.mkdirSync(abs)
    } catch (err) {
      throw describeFsError(err, clean, path.dirname(abs))
    }
    return { state: this.notify(), path: abs }
  }

  /**
   * Rename or move a doc or folder to `name` inside `toFolder`, then set that
   * folder's manual `order` when given. Moved docs get their own relative links
   * rewritten so images and `./other.md` links keep resolving.
   */
  async move(
    from: ProseRef,
    toFolder: ProseRef,
    name: string,
    order?: string[]
  ): Promise<ProseMoveResult> {
    this.assertConfigWritable()
    const bindings = this.bindings()
    const src = this.toDisk(from, bindings)
    if (!src.relPath) throw new Error("A workspace folder can't be renamed or moved from Prose.")
    const dstFolder = this.toDisk(toFolder, bindings)
    const dst = {
      rootId: dstFolder.rootId,
      relPath: joinProseRelPath(dstFolder.relPath, validateProseEntryName(name))
    }
    const srcAbs = this.absPath(src, bindings)
    const dstAbs = this.absPath(dst, bindings)
    const stat = await statOrNull(srcAbs)
    if (!stat) {
      throw new Error(
        `"${src.relPath}" no longer exists. It may have been moved or deleted outside Prose.`
      )
    }
    if (!sameProseRef(src, dst)) {
      await assertMovable(srcAbs, dstAbs)
      const rewrites = planLinkRewrites(srcAbs, dstAbs, stat.isDirectory())
      await renameEntry(srcAbs, dstAbs)
      for (const { file, text } of rewrites) fs.writeFileSync(file, text, 'utf8')
      this.relocateRecent(src, dst)
    }
    const state = this.mutate((config) => {
      const moved = sameProseRef(src, dst) ? config : moveProseRefs(config, src, dst)
      return order ? setProseOrder(moved, dstFolder, order) : moved
    })
    return { state, from: srcAbs, path: dstAbs }
  }

  /** Move a doc or folder to the OS trash and forget its pins, favorites and order. */
  async trash(ref: ProseRef): Promise<ProseEntryResult> {
    this.assertConfigWritable()
    const bindings = this.bindings()
    const target = this.toDisk(ref, bindings)
    if (!target.relPath) throw new Error("A workspace folder can't be deleted from Prose.")
    const abs = this.absPath(target, bindings)
    if (!fs.existsSync(abs)) {
      throw new Error(`"${target.relPath}" no longer exists. It may already have been deleted.`)
    }
    await trashPath(
      abs,
      (p) => shell.trashItem(p),
      'Your system may not have a trash; delete it from the Explorer instead.'
    )
    return { state: this.mutate((config) => forgetProseRef(config, target)), path: abs }
  }

  // ── Search (WS27-7) ────────────────────────────────────────────────────────

  /**
   * Search the docs under every pin. A newer search from the same window
   * cancels this one, which then resolves to null; a blank query just cancels.
   */
  async search(query: string, windowId: number): Promise<ProseSearchResult[] | null> {
    const seq = (this.searchSeq.get(windowId) ?? 0) + 1
    this.searchSeq.set(windowId, seq)
    if (!query.trim()) return []
    const bindings = this.bindings()
    const pins = this.getState().config.pins.flatMap((pin): ProseSearchPin[] => {
      const root = bindings.find((b) => b.id === pin.rootId)
      if (!root) return []
      const abs = path.join(root.path, pin.relPath)
      if (!isRealPathWithinRoot(root.path, abs)) return []
      return [{ id: pin.id, ref: pin, rootPath: root.path, path: abs }]
    })
    return searchProsePins(pins, query, () => this.searchSeq.get(windowId) !== seq)
  }

  // ── Chat context (WS27-9) ──────────────────────────────────────────────────

  /** The markdown docs under a folder, for a chat context card. */
  async listDocs(ref: ProseRef, limit: number): Promise<ProseDocListing> {
    const bindings = this.bindings()
    const abs = this.absPath(this.toDisk(ref, bindings), bindings)
    if (!(await statOrNull(abs))?.isDirectory()) {
      throw new Error(`"${ref.relPath || path.basename(abs)}" isn't a folder any more.`)
    }
    return listProseDocs(abs, limit)
  }

  // ── Images (WS27-13) ───────────────────────────────────────────────────────

  /**
   * Store an image in the `assets/` folder beside `doc`, creating it on demand,
   * as `<doc-slug>-<hash>.<ext>`. Never overwrites: the same bytes again reuse
   * their file, and a different image under a taken name gets a numbered one.
   */
  async saveImage(doc: ProseRef, source: ProseImageSource): Promise<ProseImageResult> {
    const { folder, name: docName } = splitProseRef(doc)
    const { bytes, ext } = await readImageSource(source)
    const dir = this.childPath(folder, PROSE_ASSETS_DIR)
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch (err) {
      throw describeFsError(err, PROSE_ASSETS_DIR, path.dirname(dir))
    }
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8)
    for (let n = 1; n <= 100; n++) {
      const name = proseImageName(docName, n === 1 ? hash : `${hash}-${n}`, ext)
      const abs = path.join(dir, name)
      const result = { path: abs, link: `${PROSE_ASSETS_DIR}/${name}` }
      try {
        fs.writeFileSync(abs, bytes, { flag: 'wx' })
        return result
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw describeFsError(err, name, dir)
        if (fs.readFileSync(abs).equals(bytes)) return result
      }
    }
    throw new Error(
      `Couldn't find a free name for the image in ${dir}. Tidy that folder and retry.`
    )
  }

  // ── Promote to Wiki (WS27-15) ──────────────────────────────────────────────

  /** What promoting `ref` will do, for the confirm dialog. */
  promotePlan(ref: ProseRef): ProsePromotePlan {
    const doc = this.promoteSource(ref)
    const vault = path.resolve(wikiService.vaultDir())
    const base = normalizeWikiKey(doc.title).slice(0, 80).replace(/-+$/, '') || 'untitled'
    let name = base
    for (let n = 2; fs.existsSync(path.join(vault, `${name}.md`)) && n < 100; n++) {
      name = `${base}-${n}`
    }
    const fmTitle = typeof doc.fm.title === 'string' ? doc.fm.title : undefined
    return {
      title: doc.title,
      name,
      frontmatter: [
        { key: 'title', value: doc.title, added: fmTitle !== doc.title },
        { key: 'created', value: doc.created ?? 'now', added: !doc.created },
        { key: 'updated', value: 'now', added: true },
        ...Object.entries(doc.extra).map(([key, value]) => ({
          key,
          value: frontmatterText(value),
          added: false
        }))
      ],
      assets: doc.assets.map((a) =>
        path.relative(path.dirname(doc.abs), a).split(path.sep).join('/')
      ),
      external: doc.external
    }
  }

  /**
   * Move a doc into the wiki as `name` through the wiki's create path, keeping
   * its properties and `created`. Images from its `assets/` folder go into an
   * `assets/` folder beside the wiki doc: moved, or copied when a sibling doc
   * links them too. The doc leaves `prose.json` and Recent.
   */
  async promote(ref: ProseRef, name: string): Promise<ProsePromoteResult> {
    this.assertConfigWritable()
    const doc = this.promoteSource(ref)
    const wikiName = validateProseWikiName(name)
    const dest = path.join(path.resolve(wikiService.vaultDir()), `${wikiName}.md`)
    if (fs.existsSync(dest)) {
      throw new Error(`The wiki already has a doc named "${wikiName}". Pick another name.`)
    }
    const srcAssets = path.join(path.dirname(doc.abs), PROSE_ASSETS_DIR)
    const destAssets = path.join(path.dirname(dest), PROSE_ASSETS_DIR)

    // Docs beside this one that link the same image keep it: it's copied, not moved.
    const dir = path.dirname(doc.abs)
    const siblingTexts = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (e) => e.isFile() && PROSE_MARKDOWN_RE.test(e.name) && e.name !== path.basename(doc.abs)
      )
      .map((e) => fs.readFileSync(path.join(dir, e.name), 'utf8'))
    const assets = doc.assets.map((from) => {
      const rel = path.relative(srcAssets, from)
      const to = path.join(destAssets, rel)
      const link = `${PROSE_ASSETS_DIR}/${rel.split(path.sep).join('/')}`
      const existing = statIfExists(to)
      if (existing && !fs.readFileSync(to).equals(fs.readFileSync(from))) {
        throw new Error(
          `The wiki already has a different "${link}". Rename one of the images, then retry.`
        )
      }
      return {
        from,
        to,
        link,
        exists: !!existing,
        shared: siblingTexts.some((t) => t.includes(link))
      }
    })

    const copied: string[] = []
    try {
      for (const asset of assets) {
        if (asset.exists) continue
        fs.mkdirSync(path.dirname(asset.to), { recursive: true })
        fs.copyFileSync(asset.from, asset.to, fs.constants.COPYFILE_EXCL)
        copied.push(asset.to)
      }
      // Awaited: the source is removed below only once the wiki doc is written.
      await wikiService.create({
        title: doc.title,
        name: wikiName,
        body: rewriteProseLinks(doc.body, toPosix(doc.abs), toPosix(dest), {
          from: toPosix(srcAssets),
          to: toPosix(destAssets)
        }),
        ...(doc.created && { created: doc.created }),
        extra: doc.extra
      })
    } catch (err) {
      for (const file of copied) fs.rmSync(file, { force: true })
      throw describeFsError(err, path.basename(dest), path.dirname(dest))
    }

    // The wiki doc exists now: a leftover is reported, never a reason to fail.
    const warnings: string[] = []
    const remove = (file: string): void => {
      try {
        fs.rmSync(file)
      } catch (err) {
        // surfaced: returned to the caller in `warnings`
        warnings.push(
          `Couldn't remove ${file}: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
    remove(doc.abs)
    for (const asset of assets) if (!asset.shared) remove(asset.from)
    if (assets.length > 0) {
      try {
        fs.rmdirSync(srcAssets)
      } catch {
        // Not empty: other docs' images still live there.
      }
    }
    this.forgetRecent(doc.src)
    const state = this.mutate((config) => forgetProseRef(config, doc.src))
    return { state, from: doc.abs, path: dest, warnings }
  }

  /** A doc to promote, read and split into what the wiki will keep. */
  private promoteSource(ref: ProseRef): PromoteSource {
    const bindings = this.bindings()
    const src = this.toDisk(ref, bindings)
    const abs = this.absPath(src, bindings)
    if (!PROSE_MARKDOWN_RE.test(abs) || !statIfExists(abs)?.isFile()) {
      throw new Error(`"${src.relPath}" isn't a markdown doc any more. Refresh and retry.`)
    }
    const vault = path.resolve(wikiService.vaultDir())
    if (abs.startsWith(vault + path.sep)) {
      throw new Error(`"${path.basename(abs)}" is already in the wiki.`)
    }
    const { data, content } = parseFrontmatter(fs.readFileSync(abs, 'utf8'))
    const fm = data as Record<string, unknown>
    const body = content.replace(/^\n+/, '')
    const fmTitle = typeof fm.title === 'string' ? fm.title.trim() : ''
    const title = proseDocTitle(fmTitle || undefined, body, path.basename(abs))
    const extra = Object.fromEntries(
      Object.entries(fm).filter(([key]) => !KNOWN_FRONTMATTER_KEYS.has(key))
    )

    const assetsDir = toPosix(path.join(path.dirname(abs), PROSE_ASSETS_DIR))
    const assets = new Set<string>()
    const external = new Set<string>()
    for (const link of listProseRelativeLinks(body, toPosix(abs))) {
      if (link.target.startsWith(`${assetsDir}/`) && statIfExists(link.target)?.isFile()) {
        assets.add(path.normalize(link.target))
      } else {
        external.add(link.dest)
      }
    }
    return {
      src,
      abs,
      fm,
      body,
      title,
      created: isoDate(fm.created),
      extra,
      assets: [...assets],
      external: [...external]
    }
  }

  private forgetRecent(ref: ProseRef): void {
    const pm = this.requireProject()
    const all = { ...(store.get('proseRecent') ?? {}) }
    if (!all[pm]) return
    all[pm] = all[pm].filter((r) => !sameProseRef(r, ref))
    store.set('proseRecent', all)
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /** Absolute path for a new entry `name` inside an existing workspace folder. */
  private childPath(folder: ProseRef, name: string): string {
    const bindings = this.bindings()
    const dir = this.toDisk(folder, bindings)
    const dirAbs = this.absPath(dir, bindings)
    if (!statIfExists(dirAbs)?.isDirectory()) {
      throw new Error(
        `"${dir.relPath || path.basename(dirAbs)}" isn't a folder any more. Refresh and retry.`
      )
    }
    return this.absPath(
      { rootId: dir.rootId, relPath: joinProseRelPath(dir.relPath, name) },
      bindings
    )
  }

  /** Refuse a file operation up front rather than move files and lose their order. */
  private assertConfigWritable(): void {
    const { error } = this.read()
    if (error) throw new Error(`${error}. Fix or delete the file, then try again.`)
  }

  private relocateRecent(from: ProseRef, to: ProseRef): void {
    const pm = this.requireProject()
    const all = { ...(store.get('proseRecent') ?? {}) }
    if (!all[pm]) return
    all[pm] = all[pm].map((ref) => relocateProseRef(ref, from, to) ?? ref)
    store.set('proseRecent', all)
  }

  private configPath(): string {
    return path.join(this.requireProject(), '.kleron', PROSE_CONFIG_FILE)
  }

  private requireProject(): string {
    const pm = this.resolveRoot()
    if (!pm) throw new Error('No project is open')
    return pm
  }

  private read(): DiskRead {
    let text: string
    try {
      text = fs.readFileSync(this.configPath(), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        reportedError.delete(this.requireProject())
        return { config: emptyProseConfig(), text: null, error: null }
      }
      return this.malformed(null, err)
    }
    try {
      const config = parseProseConfig(text)
      reportedError.delete(this.requireProject())
      return { config, text, error: null }
    } catch (err) {
      // surfaced: malformed() logs once per distinct problem and the renderer toasts it
      return this.malformed(text, err)
    }
  }

  /** Log a bad `prose.json` once per distinct problem; the renderer toasts it. */
  private malformed(text: string | null, err: unknown): DiskRead {
    const error = `.kleron/${PROSE_CONFIG_FILE} can't be read: ${err instanceof Error ? err.message : String(err)}`
    const pm = this.requireProject()
    if (error !== reportedError.get(pm)) {
      console.warn(`[prose] ${error}`)
      reportedError.set(pm, error)
    }
    return { config: emptyProseConfig(), text, error }
  }

  private prune(config: ProseConfig, bindings: RootBinding[]): ProseConfig {
    return pruneProseConfig(config, {
      rootIds: bindings.map((b) => b.key),
      exists: (ref) => this.exists(ref, bindings)
    })
  }

  private exists(ref: ProseRef, bindings: RootBinding[]): boolean {
    const root = bindings.find((b) => b.key === ref.rootId)
    return root ? fs.existsSync(path.join(root.path, ref.relPath)) : false
  }

  /** Session folder id → portable key, with the path normalized and confined. */
  private toDisk(ref: ProseRef, bindings: RootBinding[]): ProseRef {
    const root = bindings.find((b) => b.id === ref.rootId)
    if (!root) throw new Error('That folder is not part of this workspace.')
    return { rootId: root.key, relPath: normalizeProseRelPath(ref.relPath) }
  }

  private absPath(ref: ProseRef, bindings: RootBinding[]): string {
    const root = bindings.find((b) => b.key === ref.rootId)!
    const abs = path.join(root.path, ref.relPath)
    if (!isRealPathWithinRoot(root.path, abs)) {
      throw new Error(`"${ref.relPath}" resolves outside its workspace folder.`)
    }
    return abs
  }

  private mutate(change: (config: ProseConfig) => ProseConfig): ProseState {
    const disk = this.read()
    if (disk.error) {
      throw new Error(`${disk.error}. Fix or delete the file, then try again.`)
    }
    // Pruning happens on every read but only reaches disk with a real change.
    const base = this.prune(disk.config, this.bindings())
    const next = change(base)
    const text = serializeProseConfig(next)
    if (text !== serializeProseConfig(base) && text !== disk.text) {
      atomicWrite(this.configPath(), text)
    }
    return this.notify()
  }

  private storedRecent(): ProseRef[] {
    const pm = this.resolveRoot()
    return pm ? (store.get('proseRecent')?.[pm] ?? []) : []
  }

  private scheduleNotify(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      this.notify()
    }, 150)
  }

  /** Broadcast the current state, tagged with its spaces, when it differs from the last one sent. */
  private notify(): ProseState {
    const pm = this.requireProject()
    const state = this.getState()
    const signature = JSON.stringify(state)
    if (signature !== lastBroadcast.get(pm)) {
      lastBroadcast.set(pm, signature)
      broadcast(PROSE_CHANGED_CHANNEL, state, spacesWithPmRoot(pm))
    }
    return state
  }
}

/** `p`'s stats, or undefined when nothing is there. Prose's sync paths only. */
function statIfExists(p: string): fs.Stats | undefined {
  return fs.statSync(p, { throwIfNoEntry: false })
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}

/** A doc being promoted to the wiki (WS27-15). */
interface PromoteSource {
  /** On-disk ref, by root key. */
  src: ProseRef
  abs: string
  fm: Record<string, unknown>
  body: string
  title: string
  created: string | undefined
  /** Front-matter keys the wiki doesn't own, kept as written. */
  extra: Record<string, unknown>
  /** Absolute paths of linked images in the doc's `assets/` folder. */
  assets: string[]
  /** Other relative links, as written. */
  external: string[]
}

/** A front-matter date as ISO-8601; YAML parses unquoted dates into `Date`s. */
function isoDate(value: unknown): string | undefined {
  if (value instanceof Date) return isNaN(value.getTime()) ? undefined : value.toISOString()
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** A front-matter value as one line of text for the promote dialog. */
function frontmatterText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Date) return isoDate(value) ?? ''
  return JSON.stringify(value)
}

/** Markdown files at or under `abs`, skipping hidden folders and node_modules. */
function markdownFiles(abs: string, isDir: boolean): string[] {
  if (!isDir) return PROSE_MARKDOWN_RE.test(abs) ? [abs] : []
  const out: string[] = []
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const child = path.join(abs, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
        out.push(...markdownFiles(child, true))
      }
    } else if (entry.isFile() && PROSE_MARKDOWN_RE.test(entry.name)) {
      out.push(child)
    }
  }
  return out
}

/** New text for each moved doc whose relative links change, keyed by its path after the move. */
function planLinkRewrites(
  srcAbs: string,
  dstAbs: string,
  isDir: boolean
): { file: string; text: string }[] {
  const move = { from: toPosix(srcAbs), to: toPosix(dstAbs) }
  return markdownFiles(srcAbs, isDir).flatMap((file) => {
    const next = dstAbs + file.slice(srcAbs.length)
    const text = fs.readFileSync(file, 'utf8')
    const rewritten = rewriteProseLinks(text, toPosix(file), toPosix(next), move)
    return rewritten === text ? [] : [{ file: next, text: rewritten }]
  })
}

/** The bytes and extension of an image to store, fetching a dragged web image. */
async function readImageSource(source: ProseImageSource): Promise<{ bytes: Buffer; ext: string }> {
  let bytes: Buffer
  let ext: string | null
  if ('url' in source) {
    const data = source.url.match(/^data:([^;,]+);base64,(.*)$/s)
    if (data) {
      bytes = Buffer.from(data[2], 'base64')
      ext = proseImageExt(data[1])
    } else if (/^https?:/i.test(source.url)) {
      const { res, finalUrl } = await fetchPublicImage(source.url)
      if (!res.ok) {
        throw new Error(
          `Couldn't download the image (HTTP ${res.status}). Save it to disk and drop the file instead.`
        )
      }
      if (Number(res.headers.get('content-length') ?? 0) > PROSE_MAX_IMAGE_BYTES) {
        throw imageTooLarge()
      }
      bytes = Buffer.from(await res.arrayBuffer())
      ext = proseImageExt(res.headers.get('content-type') ?? '', finalUrl.pathname)
    } else {
      throw new Error(
        "That image's address can't be downloaded. Save it to disk and drop the file instead."
      )
    }
  } else {
    bytes = Buffer.from(source.bytes)
    ext = proseImageExt(source.mime, source.name)
  }
  if (!ext) {
    throw new Error(
      "That isn't an image Prose can store. Use PNG, JPEG, GIF, WebP, SVG, BMP or AVIF."
    )
  }
  if (bytes.length > PROSE_MAX_IMAGE_BYTES) throw imageTooLarge()
  return { bytes, ext }
}

const MAX_IMAGE_REDIRECTS = 5

/** Fetch a web image while re-validating every hop against SSRF (private/loopback IPs). */
async function fetchPublicImage(rawUrl: string): Promise<{ res: Response; finalUrl: URL }> {
  let currentUrl = await assertPublicHttpUrl(rawUrl)
  for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
    let res: Response
    try {
      res = await net.fetch(currentUrl.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000)
      })
    } catch (err) {
      throw new Error(
        `Couldn't download the image: ${err instanceof Error ? err.message : String(err)}. Save it to disk and drop the file instead.`
      )
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) return { res, finalUrl: currentUrl }
      if (hop === MAX_IMAGE_REDIRECTS) {
        throw new Error(
          "Couldn't download the image: too many redirects. Save it to disk and drop the file instead."
        )
      }
      const nextRaw = new URL(location, currentUrl).toString()
      currentUrl = await assertPublicHttpUrl(nextRaw)
      continue
    }
    return { res, finalUrl: currentUrl }
  }
  throw new Error(
    "Couldn't download the image: too many redirects. Save it to disk and drop the file instead."
  )
}

function imageTooLarge(): Error {
  return new Error(
    `The image is over ${PROSE_MAX_IMAGE_BYTES / 1024 / 1024} MB. Shrink or crop it, then add it again.`
  )
}

/** Write `content` to `filePath` atomically via a same-directory temp + rename. */
function atomicWrite(filePath: string, content: string): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}

/** Shared singleton, re-pointed on project switch. */
export const proseConfigService = new ProseConfigService()
