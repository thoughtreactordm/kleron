// Estimated run cost from catalog pricing. Only Claude reports real USD. Other token-reporting
// brands get an estimate from their model's OpenRouter or Vercel Gateway catalog rate. Main maps
// the model to a catalog entry; the renderer computes the cost, so nothing derived is persisted.

import type { CatalogModelInfo, CatalogModelPricing } from '../httpAgentic'
import type { UsageSource } from '../streamEvents'
import type { RunTokens } from './run'

/** One run's catalog price, as main resolved it. */
export interface RunPricing {
  /** The catalog entry the price came from, e.g. `openai/gpt-5.4`. */
  catalogId: string
  pricing: CatalogModelPricing
}

/** A run to price: its usage source picks the catalog rules, its model the entry. */
export interface RunPricingRequest {
  source: UsageSource
  model: string
}

/** Stable map key for a pricing request. */
export function runPricingKey(req: RunPricingRequest): string {
  return `${req.source}|${req.model}`
}

/** Sources never estimated: local models are free, and Kiro bills in credits. */
const UNPRICED_SOURCES: ReadonlySet<UsageSource> = new Set(['ollama', 'kiro'])

/** Sources whose run model ids already are catalog ids. */
export const CATALOG_SOURCES = ['openrouter', 'vercel-gateway'] as const satisfies UsageSource[]

/** Codex and Ollama report total prompt tokens including cached reads; others exclude them. */
const INPUT_INCLUDES_CACHE_READ: ReadonlySet<UsageSource> = new Set(['codex', 'ollama'])

/** Whether a source's reported `inputTokens` already includes `cacheReadTokens`. */
export function inputIncludesCacheRead(source: UsageSource | undefined): boolean {
  return source !== undefined && INPUT_INCLUDES_CACHE_READ.has(source)
}

export function isPricedSource(source: UsageSource | undefined): source is UsageSource {
  return source !== undefined && !UNPRICED_SOURCES.has(source)
}

/** Catalog vendor namespace by CLI model-id prefix. */
const VENDORS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^claude-/, 'anthropic'],
  [/^(gpt-|o\d)/, 'openai'],
  [/^gemini-/, 'google']
]

/** A reasoning-effort tier the CLIs append to a model id; it doesn't change the rate. */
const EFFORT_SUFFIX = /-(minimal|low|medium|high|xhigh)$/
/** A dated snapshot suffix (`-20250929`). */
const DATE_SUFFIX = /-\d{8}$/
/** Claude CLI's context-window marker (`[1m]`). */
const CONTEXT_SUFFIX = /\[[^\]]*\]$/
/** Claude's dashed version (`opus-4-8`); the catalogs dot it (`opus-4.8`). */
const DASHED_VERSION = /-(\d+)-(\d+)$/

/**
 * Catalog ids that price a CLI model id, most exact first. Vendor-qualified ids are tried as-is;
 * bare ids get a vendor from a known prefix, then lose only suffixes that don't change the rate.
 * Unknown vendors yield no candidates, and callers must match exactly, never fuzzily.
 */
export function catalogIdCandidates(model: string): string[] {
  const id = model.trim().toLowerCase()
  if (!id) return []
  if (id.includes('/')) return [id]
  const vendor = VENDORS.find(([prefix]) => prefix.test(id))?.[1]
  if (!vendor) return []

  const bases = [id]
  const add = (base: string): void => {
    if (base && !bases.includes(base)) bases.push(base)
  }
  const plain = id.replace(CONTEXT_SUFFIX, '').replace(DATE_SUFFIX, '')
  add(plain)
  add(plain.replace(EFFORT_SUFFIX, ''))
  if (vendor === 'anthropic') {
    for (const base of [...bases]) add(base.replace(DASHED_VERSION, '-$1.$2'))
  }
  return bases.map((base) => `${vendor}/${base}`)
}

/** A catalog brand's models, in lookup order (OpenRouter before Vercel Gateway). */
export type PricingCatalogs = ReadonlyArray<{
  brand: (typeof CATALOG_SOURCES)[number]
  models: readonly CatalogModelInfo[]
}>

/**
 * The catalog price for one run, or null when there's no confident match. A
 * catalog brand's own runs look only in that catalog, by exact id. CLI runs try
 * each candidate id against every catalog in order.
 */
export function matchRunPricing(
  req: RunPricingRequest,
  catalogs: PricingCatalogs
): RunPricing | null {
  if (!isPricedSource(req.source)) return null
  const own = catalogs.find((c) => c.brand === req.source)
  const candidates = own ? [req.model] : catalogIdCandidates(req.model)
  for (const catalogId of candidates) {
    for (const catalog of own ? [own] : catalogs) {
      const pricing = catalog.models.find((m) => m.id === catalogId)?.pricing
      if (pricing) return { catalogId, pricing }
    }
  }
  return null
}

/** The tokens an estimate is built from, after the source's input semantics. */
interface EstimateLine {
  freshInput: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/**
 * A run's tokens × its catalog rates in USD, or undefined when it can't be estimated confidently:
 * an unpriced source, no tokens, or cache tokens the catalog has no rate for. Cache reads are
 * never billed at the input rate unless the catalog says so, and no catalog does.
 */
export function estimateRunCost(
  tokens: RunTokens,
  source: UsageSource | undefined,
  pricing: CatalogModelPricing
): number | undefined {
  const line = estimateLine(tokens, source)
  if (!line) return undefined
  if (line.cacheRead > 0 && pricing.cacheReadPerM === undefined) return undefined
  if (line.cacheWrite > 0 && pricing.cacheWritePerM === undefined) return undefined
  const usd =
    line.freshInput * pricing.promptPerM +
    line.output * pricing.completionPerM +
    line.cacheRead * (pricing.cacheReadPerM ?? 0) +
    line.cacheWrite * (pricing.cacheWritePerM ?? 0)
  return usd / 1e6
}

function estimateLine(
  tokens: RunTokens,
  source: UsageSource | undefined
): EstimateLine | undefined {
  if (!isPricedSource(source)) return undefined
  if (tokens.inputTokens == null && tokens.outputTokens == null) return undefined
  const input = tokens.inputTokens ?? 0
  const cacheRead = tokens.cacheReadTokens ?? 0
  return {
    freshInput: INPUT_INCLUDES_CACHE_READ.has(source) ? Math.max(0, input - cacheRead) : input,
    output: tokens.outputTokens ?? 0,
    cacheRead,
    cacheWrite: tokens.cacheCreateTokens ?? 0
  }
}

/** A rate per million tokens for a tooltip, e.g. `$2.50`, `$0.075`. */
function formatRate(perM: number): string {
  return `$${perM < 0.1 ? perM.toFixed(3) : perM.toFixed(2)}`
}

/** The rates an estimate used, e.g. `openai/gpt-5.4: $2.50 in · $15.00 out · $0.25 cache read per 1M`. */
export function describeRates(price: RunPricing): string {
  const { pricing } = price
  const parts = [
    `${formatRate(pricing.promptPerM)} in`,
    `${formatRate(pricing.completionPerM)} out`
  ]
  if (pricing.cacheReadPerM !== undefined) {
    parts.push(`${formatRate(pricing.cacheReadPerM)} cache read`)
  }
  if (pricing.cacheWritePerM !== undefined) {
    parts.push(`${formatRate(pricing.cacheWritePerM)} cache write`)
  }
  return `${price.catalogId}: ${parts.join(' · ')} per 1M`
}
