/**
 * ProjectModelService: the data widgets read for one PM root. It serves the
 * built-in, read-only types (the board's cards and the wiki's docs, see
 * builtins.ts) with filter, search, sort and paging, and turns board and wiki
 * changes into `ModelChange`s.
 *
 * Electron-free on purpose: the registry (`registry.ts`) wires it to the live
 * spaces, the kanban and wiki services and the window broadcast, so this
 * class runs under vitest.
 */
import type {
  BuiltinModelSource,
  ModelChange,
  ModelPage,
  ModelQuery,
  ModelRecord,
  ModelState,
  RecordRef
} from '../../../shared/projectModel'
import type { SpaceId } from '../../../shared/spaces'
import { builtinTypes, type BuiltinReaders, type BuiltinType } from './builtins'
import { queryInMemory, recordTitle, stableStringify, type SourceRecord } from './query'

export interface ProjectModelDeps {
  /** Reads the root's cards and docs. */
  builtins: BuiltinReaders
  /** Push a change batch; the registry tags it with the spaces and broadcasts it. */
  emit(event: { changes: ModelChange[] }): void
}

/** `prev` → `next`, as upserts, deletes and content-paired renames. */
export function diffRecords(
  typeId: string,
  prev: Map<string, SourceRecord>,
  next: Map<string, SourceRecord>
): ModelChange[] {
  const deleted = [...prev.keys()].filter((id) => !next.has(id))
  const added = [...next.keys()].filter((id) => !prev.has(id))
  const changed = [...next.keys()].filter(
    (id) => prev.has(id) && prev.get(id)!.signature !== next.get(id)!.signature
  )
  const renames: { from: string; to: string }[] = []
  const pairedTo = new Set<string>()
  for (const from of deleted) {
    const sig = prev.get(from)!.signature
    const to = added.find((id) => !pairedTo.has(id) && next.get(id)!.signature === sig)
    if (to) {
      renames.push({ from, to })
      pairedTo.add(to)
    }
  }
  const pairedFrom = new Set(renames.map((r) => r.from))
  const upserts = [...added.filter((id) => !pairedTo.has(id)), ...changed]
  const deletes = deleted.filter((id) => !pairedFrom.has(id))
  const changes: ModelChange[] = []
  if (upserts.length > 0 || renames.length > 0) {
    changes.push({
      typeId,
      recordIds: upserts,
      kind: 'upsert',
      ...(renames.length > 0 ? { renames } : {})
    })
  }
  if (deletes.length > 0) changes.push({ typeId, recordIds: deletes, kind: 'delete' })
  return changes
}

export class ProjectModelService {
  private readonly types = new Map<string, BuiltinType>(builtinTypes().map((b) => [b.type.id, b]))
  /** The last read of each type, kept fresh by the board's and wiki's change events. */
  private readonly cache = new Map<string, Map<string, SourceRecord>>()

  constructor(
    readonly root: string,
    private readonly deps: ProjectModelDeps
  ) {}

  private typeFor(typeId: string): BuiltinType {
    const builtin = this.types.get(typeId)
    if (!builtin) {
      throw new Error(
        `No model type "${typeId}". Widgets can read ${[...this.types.keys()].join(' and ')}.`
      )
    }
    return builtin
  }

  async state(): Promise<ModelState> {
    return { types: [...this.types.values()].map((b) => b.type) }
  }

  private async scan(builtin: BuiltinType): Promise<Map<string, SourceRecord>> {
    const map = new Map<string, SourceRecord>()
    for (const raw of await builtin.read(this.deps.builtins)) {
      map.set(raw.id, { id: raw.id, data: raw.data, signature: stableStringify(raw.data) })
    }
    return map
  }

  private async records(builtin: BuiltinType): Promise<Map<string, SourceRecord>> {
    const cached = this.cache.get(builtin.type.id)
    if (cached) return cached
    const map = await this.scan(builtin)
    this.cache.set(builtin.type.id, map)
    return map
  }

  private toModelRecord(builtin: BuiltinType, r: SourceRecord, spaceId: SpaceId): ModelRecord {
    return {
      ref: { typeId: builtin.type.id, recordId: r.id, spaceId },
      title: recordTitle(r.data, r.id, builtin.type.titleField),
      data: r.data
    }
  }

  async query(q: ModelQuery, spaceId: SpaceId): Promise<ModelPage> {
    const builtin = this.typeFor(q.typeId)
    const page = queryInMemory([...(await this.records(builtin)).values()], q)
    return { ...page, records: page.records.map((r) => this.toModelRecord(builtin, r, spaceId)) }
  }

  async get(ref: RecordRef): Promise<ModelRecord | null> {
    const builtin = this.typeFor(ref.typeId)
    const record = (await this.records(builtin)).get(ref.recordId)
    return record ? this.toModelRecord(builtin, record, ref.spaceId) : null
  }

  /**
   * The board or wiki changed: re-read the types it backs that someone has
   * read, and emit what changed. A type nobody has read has nothing to diff.
   */
  async handleBuiltinChanged(of: BuiltinModelSource): Promise<void> {
    const changes: ModelChange[] = []
    for (const builtin of this.types.values()) {
      const prev = this.cache.get(builtin.type.id)
      if (builtin.of !== of || !prev) continue
      const next = await this.scan(builtin)
      this.cache.set(builtin.type.id, next)
      changes.push(...diffRecords(builtin.type.id, prev, next))
    }
    if (changes.length > 0) this.deps.emit({ changes })
  }

  dispose(): void {
    this.cache.clear()
  }
}
