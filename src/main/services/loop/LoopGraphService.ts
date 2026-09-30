// =============================================================================
// LoopGraphService — git-tracked Ouro graph definitions (main process).
// =============================================================================
// Reads and writes loop graphs under:
//   <project>/.kleron/loops/<id>.ouro.json
//
// Design notes (mirrors KanbanService / WikiService):
//  - Paths resolve against the OPEN PROJECT ROOT via an injected resolver
//    (defaults to projectState.getCurrentProjectPath) so worktree agents never
//    write defs into their worktrees.
//  - Writes are atomic (tmp in the same dir, then rename).
//  - Idempotent content-signature writes: a no-op update that would only churn
//    `updatedAt` is skipped so git stays byte-stable (kleron-pm-files-tracked).
//  - `id` is the filename identity and is NEVER renamed on a name edit.
//  - Electron-free so it is unit-testable in a node environment; the chokidar
//    watcher + `loop:changed` broadcast live in LoopWatcher.ts.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { getCurrentProjectPath } from '../projectState'
import {
  LOOP_GRAPH_EXT,
  LOOP_GRAPH_VERSION,
  LOOP_GRAPHS_DIR,
  type LoopEdge,
  type LoopGraph,
  type LoopGraphCreate,
  type LoopGraphDefaults,
  type LoopGraphUpdate,
  type LoopNode
} from '../../../shared/loop'

const DEFAULT_MAX_ITERATIONS = 10

// The LoopBack ceiling a graph gets when it doesn't set its own. Main wires this
// to Settings → Ouro Loops → Max Iterations; the service itself stays free of
// the settings (and electron) dependency so it can be unit-tested directly.
let defaultMaxIterations: () => number = () => DEFAULT_MAX_ITERATIONS

export function setDefaultMaxIterationsProvider(provider: () => number): void {
  defaultMaxIterations = provider
}

function fallbackMaxIterations(): number {
  const n = defaultMaxIterations()
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_MAX_ITERATIONS
}

export class LoopGraphService {
  constructor(private readonly resolveRoot: () => string | null = getCurrentProjectPath) {}

  // ── Path helpers ───────────────────────────────────────────────────────────

  /** Absolute project root; throws if no project is open. */
  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  /** `<project>/.kleron/loops` for the open project (no existence guarantee). */
  loopsDir(): string {
    return path.join(this.root(), LOOP_GRAPHS_DIR)
  }

  /**
   * Absolute path for a graph id, confined to the loops dir. Throws if the
   * resolved path escapes `.kleron/loops/` (path-traversal guard).
   */
  private graphPathFor(id: string): string {
    const dir = path.resolve(this.loopsDir())
    const file = `${sanitizeId(id)}${LOOP_GRAPH_EXT}`
    const resolved = path.resolve(dir, file)
    if (resolved !== dir && !resolved.startsWith(dir + path.sep)) {
      throw new Error(`Loop graph id "${id}" escapes the loops directory.`)
    }
    return resolved
  }

  private ensureLoopsDir(): void {
    fs.mkdirSync(this.loopsDir(), { recursive: true })
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  /** List every `.ouro.json` graph in the open project (sorted by id). */
  list(): LoopGraph[] {
    const dir = this.loopsDir()
    let files: string[]
    try {
      files = fs.readdirSync(dir)
    } catch {
      return []
    }
    const graphs: LoopGraph[] = []
    for (const file of files) {
      if (!file.endsWith(LOOP_GRAPH_EXT) || file.startsWith('.')) continue
      try {
        graphs.push(this.parseGraphFile(path.join(dir, file)))
      } catch {
        // Skip corrupt / unreadable files — list should not throw the whole set.
      }
    }
    return graphs.sort((a, b) => a.id.localeCompare(b.id))
  }

  /** Read one graph by id. Returns null when the file does not exist. */
  get(id: string): LoopGraph | null {
    const abs = this.graphPathFor(id)
    if (!fs.existsSync(abs)) return null
    return this.parseGraphFile(abs)
  }

  /** Read one graph by id. Throws when missing. */
  read(id: string): LoopGraph {
    const graph = this.get(id)
    if (!graph) throw new Error(`No loop graph found with id "${id}".`)
    return graph
  }

  // ── Mutations ──────────────────────────────────────────────────────────────

  /** Create a new graph file. Throws if an id collision already exists. */
  create(input: LoopGraphCreate): LoopGraph {
    const name = input.name?.trim()
    if (!name) throw new Error('A loop graph name is required.')

    const id = sanitizeId(input.id?.trim() || slugify(name))
    if (!id) throw new Error('A loop graph id could not be derived from the name.')

    const abs = this.graphPathFor(id)
    if (fs.existsSync(abs)) {
      throw new Error(`A loop graph with id "${id}" already exists.`)
    }

    const now = new Date().toISOString()
    const graph: LoopGraph = {
      version: LOOP_GRAPH_VERSION,
      id,
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      nodes: Array.isArray(input.nodes) ? input.nodes : [],
      edges: Array.isArray(input.edges) ? input.edges : [],
      defaults: normalizeDefaults(input.defaults),
      ...(input.entryNodeId ? { entryNodeId: input.entryNodeId } : {}),
      createdAt: now,
      updatedAt: now
    }

    this.ensureLoopsDir()
    atomicWrite(abs, serializeGraph(graph))
    return graph
  }

  /**
   * Patch an existing graph. Idempotent: a patch that changes nothing material
   * keeps the existing `updatedAt` and skips the rewrite entirely.
   */
  update(id: string, patch: LoopGraphUpdate): LoopGraph {
    const abs = this.graphPathFor(id)
    if (!fs.existsSync(abs)) throw new Error(`No loop graph found with id "${id}".`)
    const graph = this.parseGraphFile(abs)
    const beforeSignature = graphContentSignature(graph)

    if (patch.name !== undefined) {
      const name = patch.name.trim()
      if (!name) throw new Error('A loop graph name cannot be empty.')
      graph.name = name
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'description')) {
      const next = patch.description?.trim() || undefined
      if (next) graph.description = next
      else delete graph.description
    }
    if (patch.nodes !== undefined) {
      if (!Array.isArray(patch.nodes)) throw new Error('Loop graph nodes must be an array.')
      graph.nodes = patch.nodes
    }
    if (patch.edges !== undefined) {
      if (!Array.isArray(patch.edges)) throw new Error('Loop graph edges must be an array.')
      graph.edges = patch.edges
    }
    if (patch.defaults !== undefined) {
      graph.defaults = normalizeDefaults({ ...graph.defaults, ...patch.defaults })
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'entryNodeId')) {
      const next = patch.entryNodeId?.trim() || undefined
      if (next) graph.entryNodeId = next
      else delete graph.entryNodeId
    }

    // Idempotent write: if the patch changed nothing material (a redundant
    // re-save), keep the existing `updatedAt` and skip the rewrite so the
    // tracked file stays byte-stable in git.
    if (graphContentSignature(graph) === beforeSignature) {
      return graph
    }
    graph.updatedAt = new Date().toISOString()

    atomicWrite(abs, serializeGraph(graph))
    return graph
  }

  /** Delete a graph file. Returns false if no such graph exists. */
  delete(id: string): boolean {
    const abs = this.graphPathFor(id)
    if (!fs.existsSync(abs)) return false
    try {
      fs.unlinkSync(abs)
      return true
    } catch {
      return false
    }
  }

  // ── Internals: parsing ─────────────────────────────────────────────────────

  private parseGraphFile(absPath: string): LoopGraph {
    const raw = fs.readFileSync(absPath, 'utf8')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error(`Loop graph file "${path.basename(absPath)}" is not valid JSON.`)
    }
    return normalizeGraph(parsed, path.basename(absPath, LOOP_GRAPH_EXT))
  }
}

// ── Module-level helpers ─────────────────────────────────────────────────────

/** Stable pretty-JSON serialization (clean git diffs). */
function serializeGraph(graph: LoopGraph): string {
  return JSON.stringify(graph, null, 2) + '\n'
}

/**
 * Serialized form with the volatile `updatedAt` neutralized. Two graphs with
 * the same signature persist to identical bytes (modulo the timestamp), so an
 * unchanged signature means a write would only churn `updatedAt`.
 */
function graphContentSignature(graph: LoopGraph): string {
  return serializeGraph({ ...graph, updatedAt: '' })
}

function normalizeDefaults(input?: Partial<LoopGraphDefaults> | null): LoopGraphDefaults {
  const maxIterations =
    typeof input?.maxIterations === 'number' && Number.isFinite(input.maxIterations)
      ? Math.max(1, Math.floor(input.maxIterations))
      : fallbackMaxIterations()

  const defaults: LoopGraphDefaults = { maxIterations }
  if (typeof input?.tokenBudget === 'number' && Number.isFinite(input.tokenBudget)) {
    defaults.tokenBudget = Math.max(0, Math.floor(input.tokenBudget))
  }
  if (typeof input?.costBudgetUsd === 'number' && Number.isFinite(input.costBudgetUsd)) {
    defaults.costBudgetUsd = Math.max(0, input.costBudgetUsd)
  }
  if (typeof input?.wallClockMs === 'number' && Number.isFinite(input.wallClockMs)) {
    defaults.wallClockMs = Math.max(0, Math.floor(input.wallClockMs))
  }
  if (typeof input?.executorId === 'string' && input.executorId.trim()) {
    defaults.executorId = input.executorId.trim()
  }
  if (typeof input?.judgeModel === 'string' && input.judgeModel.trim()) {
    defaults.judgeModel = input.judgeModel.trim()
  }
  return defaults
}

function normalizeGraph(parsed: unknown, fallbackId: string): LoopGraph {
  const obj = (parsed ?? {}) as Partial<LoopGraph>
  const id =
    typeof obj.id === 'string' && obj.id.trim() ? sanitizeId(obj.id) : sanitizeId(fallbackId)
  if (!id) throw new Error(`Loop graph has an invalid id ("${fallbackId}").`)

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id

  const nodes: LoopNode[] = Array.isArray(obj.nodes) ? (obj.nodes as LoopNode[]) : []
  const edges: LoopEdge[] = Array.isArray(obj.edges) ? (obj.edges as LoopEdge[]) : []

  const fallbackTime = new Date().toISOString()
  const graph: LoopGraph = {
    // v1 only — future versions migrate here before bumping LOOP_GRAPH_VERSION.
    version: LOOP_GRAPH_VERSION,
    id,
    name,
    nodes,
    edges,
    defaults: normalizeDefaults(obj.defaults),
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : fallbackTime,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : fallbackTime
  }
  if (typeof obj.description === 'string' && obj.description.trim()) {
    graph.description = obj.description.trim()
  }
  if (typeof obj.entryNodeId === 'string' && obj.entryNodeId.trim()) {
    graph.entryNodeId = obj.entryNodeId.trim()
  }
  return graph
}

/** Filesystem-safe id: lowercase kebab, no path separators. */
function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
}

/** Filesystem-safe slug derived from a display name. */
function slugify(title: string): string {
  return sanitizeId(title) || 'loop'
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
export const loopGraphService = new LoopGraphService()
