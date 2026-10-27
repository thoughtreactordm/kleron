// familiar/catalogRefresh/diff.ts — pure merge and diff of weekly model-catalog
// snapshots. Reports models added, retired, repriced, or resized. A failed
// source keeps its last good read, so a lapsed key is not a mass retirement.

export interface SnapshotModel {
  id: string
  label: string
  /** USD per million tokens; undefined = unknown (never treat as 0). */
  promptPerM?: number
  completionPerM?: number
  /** Context window in tokens; undefined = unknown. */
  contextLength?: number
}

/** One catalog's read. A failed read (no key, network) carries no models. */
export type SourceSnapshot =
  | { source: string; ok: true; models: SnapshotModel[] }
  | { source: string; ok: false; error: string }

/** One weekly read of every catalog source. */
export interface CatalogSnapshot {
  takenAt: number
  sources: SourceSnapshot[]
}

export type CatalogChange =
  | { kind: 'added'; source: string; model: SnapshotModel }
  | { kind: 'removed'; source: string; model: SnapshotModel }
  | {
      kind: 'price'
      source: string
      id: string
      label: string
      before: { promptPerM: number; completionPerM: number }
      after: { promptPerM: number; completionPerM: number }
      /** Larger relative move of the two rates. 0.25 is +25%; Infinity is free → paid. */
      ratio: number
    }
  | { kind: 'context'; source: string; id: string; label: string; before: number; after: number }

const PRICE_EPS = 1e-9
const KIND_RANK = { added: 0, removed: 1, price: 2, context: 3 } as const

type Rates = { promptPerM: number; completionPerM: number }

/** Relative move of one rate: 0→0 is 0, 0→paid is Infinity, otherwise |after-before| / before. */
export function relativeMove(before: number, after: number): number {
  if (before === 0 && after === 0) return 0
  if (before === 0 && after > 0) return Infinity
  return Math.abs(after - before) / before
}

function ratesOf(model: SnapshotModel): Rates | undefined {
  if (model.promptPerM === undefined || model.completionPerM === undefined) return undefined
  return { promptPerM: model.promptPerM, completionPerM: model.completionPerM }
}

function byId(models: SnapshotModel[]): Map<string, SnapshotModel> {
  const map = new Map<string, SnapshotModel>()
  for (const model of models) if (!map.has(model.id)) map.set(model.id, model)
  return map
}

function compareChanges(a: CatalogChange, b: CatalogChange): number {
  if (a.source !== b.source) return a.source < b.source ? -1 : 1
  const byKind = KIND_RANK[a.kind] - KIND_RANK[b.kind]
  if (byKind !== 0) return byKind
  const left = a.kind === 'added' || a.kind === 'removed' ? a.model.id : a.id
  const right = b.kind === 'added' || b.kind === 'removed' ? b.model.id : b.id
  return left < right ? -1 : left > right ? 1 : 0
}

function goodRead(prev: CatalogSnapshot | null, source: string): SourceSnapshot | undefined {
  if (!prev) return undefined
  let found: SourceSnapshot | undefined
  for (const entry of prev.sources) {
    if (entry.source === source && entry.ok) found = entry
  }
  return found
}

/**
 * The snapshot to store: `next`, except a source that failed keeps its last
 * good read from `prev`. A failure with no good read stays failed.
 */
export function mergeSnapshot(
  prev: CatalogSnapshot | null,
  next: CatalogSnapshot
): CatalogSnapshot {
  return {
    takenAt: next.takenAt,
    sources: next.sources.map((entry) =>
      entry.ok ? entry : (goodRead(prev, entry.source) ?? entry)
    )
  }
}

function diffSource(
  source: string,
  prevModels: SnapshotModel[],
  nextModels: SnapshotModel[]
): CatalogChange[] {
  const before = byId(prevModels)
  const after = byId(nextModels)
  const changes: CatalogChange[] = []

  for (const model of after.values()) {
    if (!before.has(model.id)) changes.push({ kind: 'added', source, model })
  }
  for (const model of before.values()) {
    if (!after.has(model.id)) changes.push({ kind: 'removed', source, model })
  }
  for (const model of after.values()) {
    const prior = before.get(model.id)
    if (!prior) continue
    const prevRates = ratesOf(prior)
    const nextRates = ratesOf(model)
    if (
      prevRates &&
      nextRates &&
      (Math.abs(prevRates.promptPerM - nextRates.promptPerM) > PRICE_EPS ||
        Math.abs(prevRates.completionPerM - nextRates.completionPerM) > PRICE_EPS)
    ) {
      changes.push({
        kind: 'price',
        source,
        id: model.id,
        label: model.label,
        before: prevRates,
        after: nextRates,
        ratio: Math.max(
          relativeMove(prevRates.promptPerM, nextRates.promptPerM),
          relativeMove(prevRates.completionPerM, nextRates.completionPerM)
        )
      })
    }
    if (
      prior.contextLength !== undefined &&
      model.contextLength !== undefined &&
      prior.contextLength !== model.contextLength
    ) {
      changes.push({
        kind: 'context',
        source,
        id: model.id,
        label: model.label,
        before: prior.contextLength,
        after: model.contextLength
      })
    }
  }
  return changes
}

/**
 * What changed from `prev` to `next`. No previous snapshot, or a source that
 * isn't ok in both, is a baseline. Models match by id and a repeat keeps the
 * first. Price needs both rates on both sides and a move past 1e-9; context
 * needs both sides set. Order is source, then added, removed, price, context, then id.
 */
export function diffCatalogs(prev: CatalogSnapshot | null, next: CatalogSnapshot): CatalogChange[] {
  if (!prev) return []
  const previous = new Map<string, SourceSnapshot>()
  for (const entry of prev.sources) {
    if (!previous.has(entry.source)) previous.set(entry.source, entry)
  }
  const changes: CatalogChange[] = []
  const seen = new Set<string>()
  for (const entry of next.sources) {
    if (seen.has(entry.source)) continue
    seen.add(entry.source)
    const prior = previous.get(entry.source)
    if (!entry.ok || !prior || !prior.ok) continue
    changes.push(...diffSource(entry.source, prior.models, entry.models))
  }
  return changes.sort(compareChanges)
}

/** JSON of the sorted changes, so a caller can tell that nothing new happened. */
export function changesSignature(changes: CatalogChange[]): string {
  return JSON.stringify([...changes].sort(compareChanges))
}
