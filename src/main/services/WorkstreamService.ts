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
// Effective-config resolution: the project `config` wins when the global
// `allowProjectOverride` is true AND the file carries a `config`; otherwise the
// global settings defaults apply. The global config is injected (defaults to the
// built-in spec defaults) so this module never imports the settings layer.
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
  type WorkstreamNumberingModel,
  type WorkstreamSnapshot,
  type WorkstreamStore,
  type WorkstreamUpdate
} from '../../shared/kanban'

const VALID_NUMBERING_MODELS: ReadonlySet<WorkstreamNumberingModel> = new Set([
  'alpha',
  'integer',
  'decimal'
])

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
        ...(typeof w.spec === 'string' && w.spec.trim() ? { spec: w.spec.trim() } : {})
      }))
      .sort((a, b) => a.order - b.order)
    const store: WorkstreamStore = {
      version: typeof obj.version === 'number' ? obj.version : WORKSTREAM_STORE_VERSION,
      workstreams: normalized
    }
    const config = this.normalizeConfig(obj.config)
    if (config) store.config = config
    return store
  }

  private writeStore(store: WorkstreamStore): void {
    fs.mkdirSync(path.dirname(this.storeFilePath()), { recursive: true })
    atomicWrite(this.storeFilePath(), JSON.stringify(store, null, 2) + '\n')
  }

  // ── Config resolution ────────────────────────────────────────────────────

  /**
   * The effective config: the project `config` override when the global
   * `allowProjectOverride` is true AND the file carries a `config`; otherwise
   * the global settings defaults.
   */
  resolveConfig(): WorkstreamConfig {
    return this.resolveConfigFor(this.readStore())
  }

  private resolveConfigFor(store: WorkstreamStore): WorkstreamConfig {
    const { allowProjectOverride, ...globalConfig } = this.resolveGlobalConfig()
    if (allowProjectOverride && store.config) return store.config
    return globalConfig
  }

  private projectOverrideActive(store: WorkstreamStore): boolean {
    return this.resolveGlobalConfig().allowProjectOverride && !!store.config
  }

  // ── Snapshot / queries ─────────────────────────────────────────────────────

  /** The effective registry: resolved config + workstreams. */
  getSnapshot(): WorkstreamSnapshot {
    const store = this.readStore()
    return {
      version: store.version,
      config: this.resolveConfigFor(store),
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
      ...(input.spec?.trim() ? { spec: input.spec.trim() } : {})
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
   * Set or clear the per-project `config` override. Passing `null` removes the
   * override so the global defaults apply. Gating (whether the project is
   * permitted to override) is enforced by the caller (settings/MCP layer).
   */
  setProjectConfig(config: WorkstreamConfig | null): void {
    const store = this.readStore()
    if (config) {
      const normalized = this.normalizeConfig(config)
      if (!normalized) throw new Error('Invalid workstream config.')
      store.config = normalized
    } else {
      delete store.config
    }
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

  // ── Internals ──────────────────────────────────────────────────────────────

  private normalizeConfig(config: unknown): WorkstreamConfig | undefined {
    if (!config || typeof config !== 'object') return undefined
    const c = config as Partial<WorkstreamConfig>
    if (
      typeof c.typeName !== 'string' ||
      typeof c.typeInitial !== 'string' ||
      typeof c.numberingModel !== 'string' ||
      !VALID_NUMBERING_MODELS.has(c.numberingModel) ||
      typeof c.forceAssignment !== 'boolean'
    ) {
      return undefined
    }
    return {
      typeName: c.typeName,
      typeInitial: c.typeInitial,
      numberingModel: c.numberingModel,
      forceAssignment: c.forceAssignment
    }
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
