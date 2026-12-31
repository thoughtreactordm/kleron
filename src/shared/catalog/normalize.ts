// catalog/normalize - untrusted catalog JSON to valid entries, or dropped with a reason.
import { parseModelName } from './modelName'
import type { CatalogEntry, CatalogFile, CatalogMeasurement, CatalogTier } from './types'

export const CATALOG_VERSION = 1

const TIERS: readonly CatalogTier[] = [
  'official-library',
  'verified-publisher',
  'curated-community'
]
const DIGEST = /^[a-f0-9]{64}$/
const MIN_COMMUNITY_MACHINES = 3

export interface NormalizedCatalog {
  file: CatalogFile | null
  dropped: Array<{ id: string; reason: string }>
}

type Json = Record<string, unknown>

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function positive(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}

function shortText(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 200
}

function isHttps(v: unknown): v is string {
  if (!shortText(v)) return false
  try {
    const url = new URL(v)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

/** null drops the row. A claim the run count can't support is lowered to anecdotal, never raised. */
function normalizeMeasurement(raw: unknown): CatalogMeasurement | null {
  if (!isObject(raw)) return null
  const { hwLabel, ctx, tpsMedian, tpsMin, tpsMax, nRuns, measuredAt, provenance } = raw
  if (!shortText(hwLabel) || !shortText(measuredAt) || Number.isNaN(Date.parse(measuredAt))) {
    return null
  }
  if (!positive(ctx) || !positive(tpsMedian) || !positive(tpsMin) || !positive(tpsMax)) return null
  if (!positive(nRuns) || !Number.isInteger(nRuns)) return null
  if (tpsMin > tpsMedian || tpsMedian > tpsMax) return null
  const machines = typeof raw.machines === 'number' ? raw.machines : 0
  const supported =
    (provenance === 'measured_local' && nRuns >= 3) ||
    (provenance === 'measured_community' && machines >= MIN_COMMUNITY_MACHINES)
  return {
    hwLabel,
    ctx,
    tpsMedian,
    tpsMin,
    tpsMax,
    nRuns,
    measuredAt,
    provenance: supported ? (provenance as CatalogMeasurement['provenance']) : 'anecdotal',
    ...(shortText(raw.engineVersion) && { engineVersion: raw.engineVersion }),
    ...(shortText(raw.os) && { os: raw.os }),
    ...(shortText(raw.powerPreset) && { powerPreset: raw.powerPreset }),
    ...(shortText(raw.driver) && { driver: raw.driver }),
    ...(shortText(raw.kernel) && { kernel: raw.kernel })
  }
}

function normalizeEntry(raw: unknown): CatalogEntry | string {
  if (!isObject(raw)) return 'not an object'
  if (!shortText(raw.id)) return 'no id'
  const name = parseModelName(raw.id)
  if (!name.ok) return 'bad model name'
  if (!TIERS.includes(raw.tier as CatalogTier)) return 'unknown tier'
  const { digest } = raw
  const unpinned = digest === undefined && raw.tier === 'official-library'
  if (!unpinned && (typeof digest !== 'string' || !DIGEST.test(digest))) return 'bad digest'
  if (!positive(raw.sizeBytes)) return 'bad size'
  if (!positive(raw.contextLength) || !positive(raw.paramsB)) return 'bad model facts'
  if (!shortText(raw.quant)) return 'no quantization'
  if (!isHttps(raw.sourceUrl)) return 'bad source address'
  const caps = isObject(raw.capabilities) ? raw.capabilities : {}
  const measured = Array.isArray(raw.measured) ? raw.measured : []
  return {
    id: name.name,
    tier: raw.tier as CatalogTier,
    ...(typeof digest === 'string' && { digest }),
    sizeBytes: raw.sizeBytes,
    quant: raw.quant,
    contextLength: raw.contextLength,
    paramsB: raw.paramsB,
    ...(positive(raw.activeParamsB) &&
      raw.activeParamsB < raw.paramsB && { activeParamsB: raw.activeParamsB }),
    capabilities: {
      vision: caps.vision === true,
      tools: caps.tools === true,
      thinking: caps.thinking === true
    },
    sourceUrl: raw.sourceUrl,
    measured: measured.flatMap((m) => normalizeMeasurement(m) ?? [])
  }
}

export function normalizeCatalog(raw: unknown): NormalizedCatalog {
  if (!isObject(raw) || raw.version !== CATALOG_VERSION || !Array.isArray(raw.entries)) {
    return { file: null, dropped: [{ id: '(file)', reason: 'unknown catalog version' }] }
  }
  const updatedAt = shortText(raw.updatedAt) ? raw.updatedAt : ''
  const entries: CatalogEntry[] = []
  const dropped: NormalizedCatalog['dropped'] = []
  const seen = new Set<string>()
  for (const item of raw.entries) {
    const id = isObject(item) && shortText(item.id) ? item.id : '(unnamed)'
    const entry = normalizeEntry(item)
    if (typeof entry === 'string') dropped.push({ id, reason: entry })
    else if (seen.has(entry.id.toLowerCase())) dropped.push({ id, reason: 'duplicate' })
    else {
      seen.add(entry.id.toLowerCase())
      entries.push(entry)
    }
  }
  return { file: { version: CATALOG_VERSION, updatedAt, entries }, dropped }
}
