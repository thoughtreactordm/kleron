// =============================================================================
// WorkstreamService — the `.kleron/workstreams.json` registry (main process).
// =============================================================================
// Workstreams are a higher-order grouping bucket for kanban cards (JIRA
// Epic/Story style). This service owns:
//   <project>/.kleron/workstreams.json   registry + per-stream card counters
//
// Modelled on KanbanService:
//  - Paths resolve against the OPEN PROJECT ROOT (injected resolver), never an
//    agent cwd.
//  - Writes are atomic (tmp + rename); the file is lazy-created on first write.
//  - Intentionally free of Electron imports so it is unit-testable in node. The
//    chokidar watcher + `workstreams:changed` broadcast live in WorkstreamWatcher.
//
// Effective-config resolution: when global `allowProjectOverride` is true, any
// fields set in the project's partial `config` override the global defaults.
// Legacy v1 files with a full 4-field `config` migrate on read by dropping any
// field equal to the current global value. The global config is injected
// (defaults to the built-in spec defaults) so this module never imports the
// settings layer.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { getPmRoot } from './projectState'
import {
  DEFAULT_WORKSTREAM_CONFIG,
  KLERON_DIR,
  WORKSTREAMS_FILE,
  WORKSTREAM_STORE_VERSION,
  type GlobalWorkstreamConfig,
  type Workstream,
  type WorkstreamConfig,
  type WorkstreamCreate,
  type WorkstreamSnapshot,
  type WorkstreamStore,
  type WorkstreamUpdate
} from '../../shared/kanban'
import {
  hasProjectWorkstreamOverride,
  mergeWorkstreamConfig,
  normalizePartialWorkstreamConfig,
  stripMatchingGlobalWorkstreamConfig
} from '../../shared/workstreamConfig'
import { isTrackerProvider, type WorkstreamTicketBinding } from '../../shared/trackers'

/**
 * The narrow slice of {@link WorkstreamService} that KanbanService depends on to
 * mint static ids. Kept as an interface so tests can inject a fake without a
 * project on disk.
 */
export interface WorkstreamAllocator {
  hasWorkstream(tag: string): boolean
  allocateCardId(tag: string): string
}

export class WorkstreamService {
  /** Roots whose v1 → v2 config migration couldn't be written, so readStore warns once. */
  private readonly migrateWarned = new Set<string>()

  constructor(
    private readonly resolveRoot: () => string | null = getPmRoot,
    private resolveGlobalConfig: () => GlobalWorkstreamConfig = () => ({
      ...DEFAULT_WORKSTREAM_CONFIG
    })
  ) {}

  /**
   * Replace the global-config resolver after construction. Main wires this to
   * the live `workstreams.*` settings here so the service stays free of any
   * Electron / settings imports (the built-in {@link DEFAULT_WORKSTREAM_CONFIG}
   * remains the fallback for tests and pre-wire reads).
   */
  setGlobalConfigResolver(resolver: () => GlobalWorkstreamConfig): void {
    this.resolveGlobalConfig = resolver
  }

  /** A sibling bound to `root` that shares this instance's live global config. */
  forRoot(root: string): WorkstreamService {
    return new WorkstreamService(
      () => root,
      () => this.resolveGlobalConfig()
    )
  }

  // ── Path helpers ─────────────────────────────────────────────────────────

  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  private storeFilePath(): string {
    return path.join(this.root(), KLERON_DIR, WORKSTREAMS_FILE)
  }

  // ── Store read/write ─────────────────────────────────────────────────────

  /**
   * Read and normalize `workstreams.json`. Lazy: returns an empty registry
   * (without writing) when the file does not exist yet, so reads never create
   * the file — it is created on first mutation.
   */
  readStore(): WorkstreamStore {
    let raw: string
    try {
      raw = fs.readFileSync(this.storeFilePath(), 'utf8')
    } catch {
      // workstreams.json not created yet: empty registry until the first mutation
      return { version: WORKSTREAM_STORE_VERSION, workstreams: [] }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('.kleron/workstreams.json is not valid JSON')
    }
    const obj = (parsed ?? {}) as Partial<WorkstreamStore>
    const workstreams = Array.isArray(obj.workstreams) ? obj.workstreams : []
    const normalized: Workstream[] = workstreams
      .filter((w): w is Workstream => !!w && typeof w.tag === 'string')
      .map((w, i) => ({
        tag: w.tag,
        name: typeof w.name === 'string' ? w.name : w.tag,
        ...(typeof w.description === 'string' ? { description: w.description } : {}),
        ...(typeof w.color === 'string' ? { color: w.color } : {}),
        order: typeof w.order === 'number' ? w.order : i,
        cardCounter: typeof w.cardCounter === 'number' && w.cardCounter >= 0 ? w.cardCounter : 0,
        ...(Array.isArray(w.dependsOn)
          ? { dependsOn: w.dependsOn.filter((d) => typeof d === 'string') }
          : {}),
        ...(typeof w.integrationBranch === 'string' && w.integrationBranch.trim()
          ? { integrationBranch: w.integrationBranch.trim() }
          : {}),
        ...(typeof w.spec === 'string' && w.spec.trim() ? { spec: w.spec.trim() } : {}),
        ...(typeof w.ticketKey === 'string' && w.ticketKey.trim()
          ? { ticketKey: w.ticketKey.trim() }
          : {}),
        ...(() => {
          const ticket = normalizeTicketBinding(w.ticket)
          return ticket ? { ticket } : {}
        })()
      }))
      .sort((a, b) => a.order - b.order)
    const rawVersion = typeof obj.version === 'number' ? obj.version : 1
    const rawConfig = normalizePartialWorkstreamConfig(obj.config)
    const store: WorkstreamStore = {
      version: rawVersion,
      workstreams: normalized
    }

    // Migrate legacy v1 files that carried a full `config` block by dropping any
    // field equal to the current global value (spec-settings-overrides Storage).
    if (rawVersion < WORKSTREAM_STORE_VERSION && obj.config !== undefined) {
      const reduced = stripMatchingGlobalWorkstreamConfig(rawConfig, this.resolveGlobalConfig())
      store.version = WORKSTREAM_STORE_VERSION
      if (reduced) store.config = reduced
      this.persistMigration(store)
      return store
    }

    if (rawConfig) store.config = rawConfig
    return store
  }

  private persistMigration(store: WorkstreamStore): void {
    try {
      this.writeStore(store)
    } catch (err) {
      const root = this.resolveRoot() ?? ''
      if (this.migrateWarned.has(root)) return
      this.migrateWarned.add(root)
      console.warn('[workstream:migrate] could not save migrated project config', {
        root,
        error: String(err)
      })
    }
  }

  private writeStore(store: WorkstreamStore): void {
    fs.mkdirSync(path.dirname(this.storeFilePath()), { recursive: true })
    atomicWrite(this.storeFilePath(), JSON.stringify(store, null, 2) + '\n')
  }

  // ── Config resolution ────────────────────────────────────────────────────

  /**
   * The effective config: global defaults overlaid with any fields set in the
   * project's partial `config` when `allowProjectOverride` is true.
   */
  resolveConfig(): WorkstreamConfig {
    return this.resolveConfigFor(this.readStore())
  }

  private resolveConfigFor(store: WorkstreamStore): WorkstreamConfig {
    const { allowProjectOverride, ...globalConfig } = this.resolveGlobalConfig()
    if (allowProjectOverride && hasProjectWorkstreamOverride(store.config)) {
      return mergeWorkstreamConfig(globalConfig, store.config)
    }
    return globalConfig
  }

  private projectOverrideActive(store: WorkstreamStore): boolean {
    return (
      this.resolveGlobalConfig().allowProjectOverride && hasProjectWorkstreamOverride(store.config)
    )
  }

  // ── Snapshot / queries ─────────────────────────────────────────────────────

  /** The effective registry: resolved config, raw project overrides, and workstreams. */
  getSnapshot(): WorkstreamSnapshot {
    const store = this.readStore()
    return {
      version: store.version,
      config: this.resolveConfigFor(store),
      ...(hasProjectWorkstreamOverride(store.config) ? { projectConfig: store.config } : {}),
      workstreams: store.workstreams,
      projectOverrideActive: this.projectOverrideActive(store)
    }
  }

  listWorkstreams(): Workstream[] {
    return this.readStore().workstreams
  }

  getWorkstream(tag: string): Workstream | null {
    return this.readStore().workstreams.find((w) => w.tag === tag) ?? null
  }

  hasWorkstream(tag: string): boolean {
    return this.readStore().workstreams.some((w) => w.tag === tag)
  }

  // ── Tag generation ───────────────────────────────────────────────────────

  /** Tag = `typeInitial` + a suffix derived from the 1-based ordinal. */
  generateTag(ordinal: number, config: WorkstreamConfig): string {
    const suffix = config.numberingModel === 'alpha' ? toBijectiveBase26(ordinal) : String(ordinal)
    return `${config.typeInitial}${suffix}`
  }

  // ── Mutations ──────────────────────────────────────────────────────────────

  /** Create a workstream; auto-generates the tag unless one is supplied. */
  createWorkstream(input: WorkstreamCreate): Workstream {
    const name = input.name?.trim()
    if (!name) throw new Error('A workstream name is required.')

    const store = this.readStore()
    const config = this.resolveConfigFor(store)
    const taken = new Set(store.workstreams.map((w) => w.tag))

    let tag: string
    if (input.tag?.trim()) {
      tag = input.tag.trim()
      if (taken.has(tag)) throw new Error(`A workstream with tag "${tag}" already exists.`)
    } else {
      // Walk ordinals from the current count up until we land on a free tag —
      // sequential in the common case, gap-filling after a delete.
      let ordinal = store.workstreams.length + 1
      tag = this.generateTag(ordinal, config)
      while (taken.has(tag)) {
        ordinal += 1
        tag = this.generateTag(ordinal, config)
      }
    }

    const order =
      store.workstreams.length === 0 ? 0 : Math.max(...store.workstreams.map((w) => w.order)) + 1
    const dependsOn = normalizeTags(input.dependsOn)
    const ticket = input.ticket !== undefined ? requireValidTicketBinding(input.ticket) : undefined
    const ticketKey = input.ticketKey?.trim() || ticket?.key
    const workstream: Workstream = {
      tag,
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.color?.trim() ? { color: input.color.trim() } : {}),
      order,
      cardCounter: 0,
      ...(dependsOn ? { dependsOn } : {}),
      ...(input.integrationBranch?.trim()
        ? { integrationBranch: input.integrationBranch.trim() }
        : {}),
      ...(input.spec?.trim() ? { spec: input.spec.trim() } : {}),
      ...(ticketKey ? { ticketKey } : {}),
      ...(ticket ? { ticket } : {})
    }
    store.workstreams.push(workstream)
    this.writeStore(store)
    return workstream
  }

  /** Patch an existing workstream (tag is immutable). */
  updateWorkstream(tag: string, patch: WorkstreamUpdate): Workstream {
    const store = this.readStore()
    const ws = store.workstreams.find((w) => w.tag === tag)
    if (!ws) throw new Error(`No workstream found with tag "${tag}".`)

    if (patch.name !== undefined) {
      const name = patch.name.trim()
      if (!name) throw new Error('A workstream name cannot be empty.')
      ws.name = name
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'description')) {
      const description = patch.description?.trim()
      if (description) ws.description = description
      else delete ws.description
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
      const color = patch.color?.trim()
      if (color) ws.color = color
      else delete ws.color
    }
    if (patch.order !== undefined) ws.order = patch.order
    if (Object.prototype.hasOwnProperty.call(patch, 'dependsOn')) {
      const dependsOn = normalizeTags(patch.dependsOn)
      if (dependsOn) ws.dependsOn = dependsOn
      else delete ws.dependsOn
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'integrationBranch')) {
      const branch = patch.integrationBranch?.trim()
      if (branch) ws.integrationBranch = branch
      else delete ws.integrationBranch
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'spec')) {
      const spec = patch.spec?.trim()
      if (spec) ws.spec = spec
      else delete ws.spec
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'ticket')) {
      const previousTicketKey = ws.ticket?.key
      const hasExplicitTicketKey = Object.prototype.hasOwnProperty.call(patch, 'ticketKey')
      if (patch.ticket === null || patch.ticket === undefined) {
        delete ws.ticket
        if (!hasExplicitTicketKey && previousTicketKey && ws.ticketKey === previousTicketKey) {
          delete ws.ticketKey
        }
      } else {
        const ticket = requireValidTicketBinding(patch.ticket)
        ws.ticket = ticket
        if (!hasExplicitTicketKey && (previousTicketKey !== ticket.key || !ws.ticketKey)) {
          ws.ticketKey = ticket.key
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'ticketKey')) {
      const ticketKey = patch.ticketKey?.trim()
      if (ticketKey) ws.ticketKey = ticketKey
      else delete ws.ticketKey
    }

    this.writeStore(store)
    return ws
  }

  /** Delete a workstream. Returns false if no such workstream exists. */
  deleteWorkstream(tag: string): boolean {
    const store = this.readStore()
    const next = store.workstreams.filter((w) => w.tag !== tag)
    if (next.length === store.workstreams.length) return false
    store.workstreams = next
    this.writeStore(store)
    return true
  }

  /**
   * Set or clear the per-project partial `config` override. Passing `null` (or
   * a partial whose fields all match global / are empty) removes the override
   * so global defaults apply. Gating (whether the project is permitted to
   * override) is enforced by the caller (settings/MCP layer).
   */
  setProjectConfig(config: Partial<WorkstreamConfig> | null): void {
    const store = this.readStore()
    let reduced: Partial<WorkstreamConfig> | undefined
    if (config !== null) {
      const normalized = normalizePartialWorkstreamConfig(config, { strict: true })
      reduced = stripMatchingGlobalWorkstreamConfig(normalized, this.resolveGlobalConfig())
    }

    // Avoid creating `.kleron/workstreams.json` lazily when clearing an override that isn't set.
    if (!reduced && !store.config && !fs.existsSync(this.storeFilePath())) {
      return
    }

    store.version = WORKSTREAM_STORE_VERSION
    if (reduced) store.config = reduced
    else delete store.config
    this.writeStore(store)
  }

  // ── Counter allocation ─────────────────────────────────────────────────────

  /**
   * Allocate the next static id for a workstream and persist the bumped counter.
   * Throws if the workstream does not exist. Counters are monotonic and never
   * reused — reassigning a card pulls the TARGET stream's next counter and the
   * source is left untouched.
   */
  allocateCardId(tag: string): string {
    const store = this.readStore()
    const ws = store.workstreams.find((w) => w.tag === tag)
    if (!ws) throw new Error(`No workstream found with tag "${tag}".`)
    ws.cardCounter += 1
    this.writeStore(store)
    return `${ws.tag}-${ws.cardCounter}`
  }
}

// ── Module-level helpers ─────────────────────────────────────────────────────

/**
 * Bijective base-26 (a.k.a. spreadsheet-column) encoding of a 1-based ordinal:
 * 1→A, 26→Z, 27→AA, 28→AB. Unlike plain base-26 there is no zero digit, so
 * every positive integer maps to a unique non-empty string.
 */
function toBijectiveBase26(ordinal: number): string {
  let n = Math.max(1, Math.floor(ordinal))
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/** Trim, drop empties, and de-dupe a tag list; returns undefined when empty. */
function normalizeTags(tags?: string[]): string[] | undefined {
  if (!Array.isArray(tags)) return undefined
  const cleaned = [
    ...new Set(
      tags
        .filter((t) => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ]
  return cleaned.length > 0 ? cleaned : undefined
}

/**
 * Normalize a persisted or incoming `WorkstreamTicketBinding` to its 5 allowed
 * fields only so full ticket snapshots never leak into `.kleron/workstreams.json`.
 */
function normalizeTicketBinding(raw: unknown): WorkstreamTicketBinding | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (!isTrackerProvider(obj.provider)) return undefined
  const key = typeof obj.key === 'string' ? obj.key.trim() : ''
  const url = typeof obj.url === 'string' ? obj.url.trim() : ''
  if (!key || !url) return undefined
  const lastFetchedAt =
    typeof obj.lastFetchedAt === 'string' && obj.lastFetchedAt.trim()
      ? obj.lastFetchedAt.trim()
      : undefined
  const hasDrift = obj.hasDrift === true ? true : undefined
  return {
    provider: obj.provider,
    key,
    url,
    ...(lastFetchedAt ? { lastFetchedAt } : {}),
    ...(hasDrift ? { hasDrift } : {})
  }
}

function requireValidTicketBinding(raw: unknown): WorkstreamTicketBinding {
  const normalized = normalizeTicketBinding(raw)
  if (!normalized) {
    throw new Error('Invalid workstream ticket binding: provider, key, and url are required.')
  }
  return normalized
}

/** Write `content` to `filePath` atomically via a same-directory temp + rename. */
function atomicWrite(filePath: string, content: string): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}

/** Shared singleton bound to the visible space. Background work binds its own root. */
export const workstreamService = new WorkstreamService()
