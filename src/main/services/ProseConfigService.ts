import fs from 'fs'
import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { ulid } from 'ulid'
import {
  PROSE_CHANGED_CHANNEL,
  PROSE_CONFIG_FILE,
  PROSE_PM_ROOT_KEY,
  addProsePin,
  emptyProseConfig,
  normalizeProseRelPath,
  parseProseConfig,
  pruneProseConfig,
  pushProseRecent,
  removeProsePin,
  serializeProseConfig,
  setProseFavorite,
  setProseOrder,
  setProsePinLabel,
  translateProseRoots,
  type ProseConfig,
  type ProseRef,
  type ProseState
} from '../../shared/prose'
import { store } from '../store'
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

  // ── internals ──────────────────────────────────────────────────────────────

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
