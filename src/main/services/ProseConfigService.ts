import fs from 'fs'
import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { shell } from 'electron'
import { ulid } from 'ulid'
import {
  PROSE_CHANGED_CHANNEL,
  PROSE_CONFIG_FILE,
  PROSE_PM_ROOT_KEY,
  PROSE_MARKDOWN_RE,
  addProsePin,
  emptyProseConfig,
  forgetProseRef,
  isProseRefWithin,
  joinProseRelPath,
  moveProseRefs,
  normalizeProseRelPath,
  parseProseConfig,
  proseNewDocName,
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
  translateProseRoots,
  validateProseEntryName,
  type ProseConfig,
  type ProseDocListing,
  type ProseEntryResult,
  type ProseMoveResult,
  type ProseRef,
  type ProseSearchResult,
  type ProseState
} from '../../shared/prose'
import { store } from '../store'
import { listProseDocs, searchProsePins, type ProseSearchPin } from './proseSearch'
import { isRealPathWithinRoot } from '../util/pathConfinement'
import { getPmRoot, getWorkspace } from './projectState'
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

function rootBindings(): RootBinding[] {
  const ws = getWorkspace()
  const pm = getPmRoot()
  if (!ws || !pm) return []
  return ws.folders
    .filter((f) => f.available)
    .map((f) => {
      const rel = path.relative(pm, f.path).split(path.sep).join('/')
      return { id: f.id, key: rel || PROSE_PM_ROOT_KEY, path: f.path }
    })
}

/**
 * Reads and writes `.kleron/prose.json` in the PM root (WS27-2): pins, favorites
 * and manual order for the Prose navigator, plus the local-only Recent list.
 *
 * The file is read fresh on every call — it is tiny, and that leaves no cache to
 * go stale under external edits. Writes are idempotent: a mutation that leaves
 * the canonical text unchanged touches nothing, so git never sees churn.
 */
export class ProseConfigService {
  private projectPath: string | null = null
  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastBroadcast: string | null = null
  private reportedError: string | null = null
  /** Latest search per window; an older one sees a newer number and stops. */
  private searchSeq = new Map<number, number>()

  /** Watch the PM root's `prose.json` and replace any prior watch. */
  start(projectPath: string): void {
    this.stop()
    this.projectPath = projectPath
    this.lastBroadcast = JSON.stringify(this.getState())
    this.watcher = chokidar.watch(this.configPath(), { ignoreInitial: true })
    this.watcher.on('all', () => this.scheduleNotify())
  }

  stop(): void {
    void this.watcher?.close()
    this.watcher = null
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = null
    this.projectPath = null
    this.lastBroadcast = null
    this.reportedError = null
  }

  getState(): ProseState {
    const bindings = rootBindings()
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
    const bindings = rootBindings()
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
    const bindings = rootBindings()
    const target = this.toDisk(ref, bindings)
    if (favorite && !fs.existsSync(this.absPath(target, bindings))) {
      throw new Error(`Can't favorite "${target.relPath}": it no longer exists.`)
    }
    return this.mutate((config) => setProseFavorite(config, target, favorite))
  }

  setOrder(folder: ProseRef, names: string[]): ProseState {
    const bindings = rootBindings()
    const target = this.toDisk(folder, bindings)
    this.absPath(target, bindings)
    return this.mutate((config) => setProseOrder(config, target, names))
  }

  /** Record a doc as just opened. Recent is local app state, never `prose.json`. */
  touchRecent(ref: ProseRef): ProseState {
    const pm = this.requireProject()
    const target = this.toDisk(ref, rootBindings())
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
  move(from: ProseRef, toFolder: ProseRef, name: string, order?: string[]): ProseMoveResult {
    this.assertConfigWritable()
    const bindings = rootBindings()
    const src = this.toDisk(from, bindings)
    if (!src.relPath) throw new Error("A workspace folder can't be renamed or moved from Prose.")
    const dstFolder = this.toDisk(toFolder, bindings)
    const dst = {
      rootId: dstFolder.rootId,
      relPath: joinProseRelPath(dstFolder.relPath, validateProseEntryName(name))
    }
    const srcAbs = this.absPath(src, bindings)
    const dstAbs = this.absPath(dst, bindings)
    const stat = statOrNull(srcAbs)
    if (!stat) {
      throw new Error(
        `"${src.relPath}" no longer exists. It may have been moved or deleted outside Prose.`
      )
    }
    if (!sameProseRef(src, dst)) {
      if (isProseRefWithin(dst, src)) {
        throw new Error(`Can't move "${path.basename(srcAbs)}" into itself.`)
      }
      if (!statOrNull(path.dirname(dstAbs))?.isDirectory()) {
        throw new Error(`The destination folder no longer exists. Refresh the navigator and retry.`)
      }
      const existing = statOrNull(dstAbs)
      // Same inode: a case-only rename on a case-insensitive filesystem.
      if (existing && !(existing.ino === stat.ino && existing.dev === stat.dev)) {
        throw describeFsError({ code: 'EEXIST' }, path.basename(dstAbs), path.dirname(dstAbs))
      }
      const rewrites = planLinkRewrites(srcAbs, dstAbs, stat.isDirectory())
      try {
        fs.renameSync(srcAbs, dstAbs)
      } catch (err) {
        throw describeFsError(err, path.basename(dstAbs), path.dirname(dstAbs))
      }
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
    const bindings = rootBindings()
    const target = this.toDisk(ref, bindings)
    if (!target.relPath) throw new Error("A workspace folder can't be deleted from Prose.")
    const abs = this.absPath(target, bindings)
    if (!fs.existsSync(abs)) {
      throw new Error(`"${target.relPath}" no longer exists. It may already have been deleted.`)
    }
    try {
      await shell.trashItem(abs)
    } catch (err) {
      throw new Error(
        `Couldn't move "${path.basename(abs)}" to the trash: ${err instanceof Error ? err.message : String(err)}. ` +
          'Your system may not have a trash; delete it from the Explorer instead.'
      )
    }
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
    const bindings = rootBindings()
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
    const bindings = rootBindings()
    const abs = this.absPath(this.toDisk(ref, bindings), bindings)
    if (!statOrNull(abs)?.isDirectory()) {
      throw new Error(`"${ref.relPath || path.basename(abs)}" isn't a folder any more.`)
    }
    return listProseDocs(abs, limit)
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /** Absolute path for a new entry `name` inside an existing workspace folder. */
  private childPath(folder: ProseRef, name: string): string {
    const bindings = rootBindings()
    const dir = this.toDisk(folder, bindings)
    const dirAbs = this.absPath(dir, bindings)
    if (!statOrNull(dirAbs)?.isDirectory()) {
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
    const pm = this.projectPath ?? getPmRoot()
    if (!pm) throw new Error('No project is open')
    return pm
  }

  private read(): DiskRead {
    let text: string
    try {
      text = fs.readFileSync(this.configPath(), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.reportedError = null
        return { config: emptyProseConfig(), text: null, error: null }
      }
      return this.malformed(null, err)
    }
    try {
      const config = parseProseConfig(text)
      this.reportedError = null
      return { config, text, error: null }
    } catch (err) {
      return this.malformed(text, err)
    }
  }

  /** Log a bad `prose.json` once per distinct problem; the renderer toasts it. */
  private malformed(text: string | null, err: unknown): DiskRead {
    const error = `.kleron/${PROSE_CONFIG_FILE} can't be read: ${err instanceof Error ? err.message : String(err)}`
    if (error !== this.reportedError) {
      console.warn(`[prose] ${error}`)
      this.reportedError = error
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
    const base = this.prune(disk.config, rootBindings())
    const next = change(base)
    const text = serializeProseConfig(next)
    if (text !== serializeProseConfig(base) && text !== disk.text) {
      atomicWrite(this.configPath(), text)
    }
    return this.notify()
  }

  private storedRecent(): ProseRef[] {
    const pm = this.projectPath ?? getPmRoot()
    return pm ? (store.get('proseRecent')?.[pm] ?? []) : []
  }

  private scheduleNotify(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      this.notify()
    }, 150)
  }

  /** Broadcast the current state when it differs from the last one sent. */
  private notify(): ProseState {
    const state = this.getState()
    const signature = JSON.stringify(state)
    if (signature !== this.lastBroadcast) {
      this.lastBroadcast = signature
      broadcast(PROSE_CHANGED_CHANNEL, state)
    }
    return state
  }
}

function statOrNull(p: string): fs.Stats | null {
  try {
    return fs.statSync(p)
  } catch {
    return null
  }
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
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

/** A file-system error as a sentence that says what to do next. */
function describeFsError(err: unknown, name: string, dir: string): Error {
  const code = (err as NodeJS.ErrnoException | null)?.code
  const where = path.basename(dir) || dir
  switch (code) {
    case 'EEXIST':
    case 'ENOTEMPTY':
      return new Error(
        `"${name}" already exists in ${where}. Pick another name, or rename the existing one first.`
      )
    case 'EACCES':
    case 'EPERM':
      return new Error(`Permission denied in ${where}. Check the folder's permissions and retry.`)
    case 'EXDEV':
      return new Error(
        `"${name}" can't move across drives. Move it with your file manager instead.`
      )
    case 'ENOENT':
      return new Error(`"${name}" or its folder no longer exists. Refresh the navigator and retry.`)
    default:
      return err instanceof Error ? err : new Error(String(err))
  }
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
