// delegate/roster.ts — electron-bound: what the router's ladder can run NOW
// (WS23-8/11). One answer for every consumer — the router's eligibility deps,
// the settings ladder editor's row badges, and the pre-flight check on an
// explicit `kleron_delegate` model — built from the lists Kleron already
// keeps: CLI detection, installed Ollama models, the (cached) keyed HTTP
// catalogs and Antigravity's live model catalog. "Suggest from catalog"
// gathers from the first three (Antigravity ids are not ladder suggestions).

import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import {
  AntigravityServerManager,
  matchModelInCatalog,
  type AntigravityModelInfo
} from '../../adapters/antigravity/AntigravityServerManager'
import { applyAntigravityServerConfig } from '../../adapters/antigravity/serverConfig'
import {
  catalogBrands,
  CATALOG_BRANDS,
  featuredCatalogModels,
  type CatalogModelInfo
} from '../../../shared/httpAgentic'
import { BRAND_CAPABILITY } from '../../../shared/capabilities'
import {
  TIERS,
  type LadderEntryStatus,
  type LadderStatus,
  type TierLadder
} from '../../../shared/delegate/route'
import { cachedCapabilities, detectCapabilities } from '../CapabilityService'
import { getDecisionService } from '../decision'
import { ollamaService } from '../OllamaService'
import { DELEGATE_BRANDS, parseDelegateId, type DelegateBrand } from './delegateId'
import type { DelegateIdAvailability, DelegateModelId, KnownDelegateIds } from './modelIds'
import { validateLadder } from './router/ladder'
import { suggestLadder } from './router/suggestLadder'
import type { RouteDeps } from './router/types'

/** Installed Ollama models with tools + context window, or null when Ollama is down. */
async function installedOllama(): Promise<CatalogModelInfo[] | null> {
  const models = await ollamaService.listModels().catch(() => null)
  if (!models) return null
  return Promise.all(
    models.map(async (m) => {
      const probe = await ollamaService.probeModel(m.name)
      return {
        id: m.name,
        label: m.name,
        tools: probe.tools,
        vision: probe.vision,
        contextLength: probe.contextLength
      }
    })
  )
}

type HttpCatalogBrand = 'openrouter' | 'vercel-gateway'

function isHttpCatalogBrand(brand: DelegateBrand): brand is HttpCatalogBrand {
  return brand === 'openrouter' || brand === 'vercel-gateway'
}

/**
 * A keyed HTTP brand's catalog: `'no-key'` without a key, null when the key is
 * set but the catalog failed to load (models then count as runnable, unknown caps).
 */
async function httpCatalog(brand: HttpCatalogBrand): Promise<CatalogModelInfo[] | null | 'no-key'> {
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(brand) // throws without a key
  } catch {
    return 'no-key'
  }
  return provider.listModels().catch(() => null)
}

/**
 * Antigravity's live catalog, keyed by stable model key: `'not-installed'`
 * without the IDE, null when the server is not running or discovery failed
 * (models then count as runnable, the same convention as a keyed HTTP catalog
 * that would not load). Never spawns the language server: the roster runs
 * inside a synchronous tool call (the pre-flight) and inside the settings
 * ladder editor, and a cold start plus the 30 s catalog RPC could outlive
 * the MCP client's ~60 s patience. A cold or failed read falls back to the
 * catalog cached earlier in this session, if any; a delegate on a cold server
 * with nothing cached is still caught: the strict runner fails a miss at
 * start, naming the keys.
 */
async function antigravityCatalog(): Promise<
  Map<string, AntigravityModelInfo> | null | 'not-installed'
> {
  if (!AntigravityServerManager.isInstalled()) return 'not-installed'
  const server = AntigravityServerManager.shared()
  applyAntigravityServerConfig(server)
  const fromCache = (): Map<string, AntigravityModelInfo> | null => {
    const cached = server.cachedCatalog()
    return cached && cached.length > 0 ? new Map(cached.map((m) => [m.key, m])) : null
  }
  const endpoint = server.currentEndpoint()
  if (!endpoint) return fromCache()
  return server.getAvailableModels(endpoint).catch(fromCache)
}

/** The catalog entry an Antigravity delegate id names: by key, else by display name. */
function antigravityEntry(
  catalog: Map<string, AntigravityModelInfo>,
  model: string
): AntigravityModelInfo | undefined {
  const enumName = matchModelInCatalog(catalog, model)
  if (!enumName) return undefined
  for (const info of catalog.values()) if (info.enum === enumName) return info
  return undefined
}

/** Delegate brands gated by a detected CLI. */
const CLI_CAPABILITY: Partial<Record<DelegateBrand, keyof typeof BRAND_CAPABILITY>> = {
  claude: 'claude',
  codex: 'openai',
  cursor: 'cursor'
}

/** The per-brand lists one roster pass needs, loaded only for the brands asked about. */
interface BrandSources {
  ollama: CatalogModelInfo[] | null
  /** Detected only when a CLI brand is asked about. */
  capabilities: Awaited<ReturnType<typeof detectCapabilities>> | null
  catalogs: Map<HttpCatalogBrand, CatalogModelInfo[] | null | 'no-key'>
  antigravity: Map<string, AntigravityModelInfo> | null | 'not-installed'
}

async function loadBrandSources(brands: Set<DelegateBrand>): Promise<BrandSources> {
  const [ollama, capabilities, catalogs, antigravity] = await Promise.all([
    brands.has('ollama') ? installedOllama() : Promise.resolve(null),
    [...brands].some((b) => b in CLI_CAPABILITY)
      ? detectCapabilities(false)
      : Promise.resolve(null),
    Promise.all(
      [...brands].filter(isHttpCatalogBrand).map(async (b) => [b, await httpCatalog(b)] as const)
    ).then((entries) => new Map(entries)),
    brands.has('antigravity') ? antigravityCatalog() : Promise.resolve(null)
  ])
  return { ollama, capabilities, catalogs, antigravity }
}

/** One id's runnable status against loaded sources. */
function entryStatus(
  id: string,
  brand: DelegateBrand,
  model: string,
  s: BrandSources
): LadderEntryStatus {
  if (brand === 'ollama') {
    if (!s.ollama) return { id, runnable: false, reason: 'Ollama is not running' }
    const info = s.ollama.find((m) => m.id === model)
    if (!info) return { id, runnable: false, reason: 'not installed' }
    return { id, runnable: true, tools: info.tools, contextLength: info.contextLength }
  }
  if (isHttpCatalogBrand(brand)) {
    const catalog = s.catalogs.get(brand)
    if (catalog === 'no-key') return { id, runnable: false, reason: 'no API key' }
    if (!catalog) return { id, runnable: true }
    const info = catalog.find((m) => m.id === model)
    if (!info) return { id, runnable: false, reason: 'not in the catalog' }
    return {
      id,
      runnable: true,
      tools: info.tools,
      vision: info.vision,
      contextLength: info.contextLength,
      pricing: info.pricing
    }
  }
  if (brand === 'antigravity') {
    if (s.antigravity === 'not-installed') {
      return { id, runnable: false, reason: 'Antigravity is not installed' }
    }
    if (!s.antigravity) return { id, runnable: true }
    const info = antigravityEntry(s.antigravity, model)
    if (!info) return { id, runnable: false, reason: 'not in the catalog' }
    // Every Cascade model drives tools; vision is not reported by the catalog.
    return { id, runnable: true, tools: true, contextLength: info.contextWindowTokens }
  }
  const cli = CLI_CAPABILITY[brand]
  if (cli && !s.capabilities?.[BRAND_CAPABILITY[cli]]?.available) {
    return { id, runnable: false, reason: `${brand} CLI not installed` }
  }
  return { id, runnable: true }
}

/** Runnable status + capabilities for each id, in input order. */
export async function ladderRoster(ids: string[]): Promise<LadderEntryStatus[]> {
  const parsed = ids.map((id) => {
    try {
      return { id, target: parseDelegateId(id) }
    } catch (err) {
      return { id, error: err instanceof Error ? err.message : String(err) }
    }
  })
  const brands = new Set(parsed.flatMap((p) => (p.target ? [p.target.brand] : [])))
  const sources = await loadBrandSources(brands)
  return parsed.map(({ id, target, error }): LadderEntryStatus => {
    if (!target) return { id, runnable: false, reason: error }
    return entryStatus(id, target.brand, target.model, sources)
  })
}

/** The settings ladder editor's view of a ladder: row status + structural issues. */
export async function ladderStatus(ladder: TierLadder): Promise<LadderStatus> {
  const ids = [...new Set(TIERS.flatMap((t) => ladder[t] ?? []))]
  return { entries: await ladderRoster(ids), issues: validateLadder(ladder) }
}

/** The router's injected environment for a ladder. */
export async function routeDeps(ladder: TierLadder): Promise<RouteDeps> {
  const roster = await ladderRoster(TIERS.flatMap((t) => ladder[t] ?? []))
  const byId = new Map(roster.map((e) => [e.id, e]))
  return {
    decisions: getDecisionService(),
    isRunnable: (id) => byId.get(id)?.runnable === true,
    capabilities: (id) => {
      const e = byId.get(id)
      return e && { tools: e.tools, vision: e.vision, contextLength: e.contextLength }
    }
  }
}

// ── Explicit-id pre-flight ───────────────────────────────────────────────────

function qualify(brand: DelegateBrand, model: string, label?: string): DelegateModelId {
  return label && label !== model ? { id: `${brand}:${model}`, label } : { id: `${brand}:${model}` }
}

/** Every id a brand can run, from loaded sources; undefined when no list exists. */
function availableIds(brand: DelegateBrand, s: BrandSources): DelegateModelId[] | undefined {
  if (brand === 'ollama') return s.ollama?.map((m) => qualify(brand, m.id))
  if (isHttpCatalogBrand(brand)) {
    const catalog = s.catalogs.get(brand)
    return Array.isArray(catalog) ? catalog.map((m) => qualify(brand, m.id, m.label)) : undefined
  }
  if (brand === 'antigravity') {
    return s.antigravity instanceof Map
      ? [...s.antigravity.values()].map((m) => qualify(brand, m.key, m.displayName))
      : undefined
  }
  return undefined
}

/**
 * Whether a well-formed delegate id can run right now, with the brand's
 * runnable ids on a miss. The pre-flight for an explicit (or configured
 * default) `kleron_delegate` model: the caller gets the real list back
 * instead of a job that runs on something else or dies at start. Same
 * sources and conventions as `ladderRoster` (a catalog that fails to load
 * lets the id through; a definite miss stops it).
 */
export async function delegateAvailability(id: string): Promise<DelegateIdAvailability> {
  const { brand, model } = parseDelegateId(id)
  const sources = await loadBrandSources(new Set([brand]))
  const entry = entryStatus(id, brand, model, sources)
  if (entry.runnable) return { ok: true }
  const available = availableIds(brand, sources)
  return { ok: false, reason: entry.reason, ...(available && { available }) }
}

// ── What Kleron knows without asking anyone ──────────────────────────────────

/** Claude CLI model aliases; a full `claude-*` model id works too. */
const CLAUDE_CLI_ALIASES = ['haiku', 'sonnet', 'opus'] as const

/**
 * The delegate ids Kleron can name RIGHT NOW without touching the network or
 * spawning anything — the tool description is built from this on every
 * advertise (each MCP server build, each HTTP-agentic turn). Catalog brands
 * report what their last load found: Antigravity after the picker or any
 * Antigravity session/delegate fetched the catalog, Ollama after its last
 * listing. Keyed HTTP brands advertise their featured subset (the catalogs
 * run to hundreds of ids) once a key is set, and are omitted without one.
 * CLI brands are omitted once detection has found their CLI missing; before
 * detection runs they are advertised, since the pre-flight catches a miss.
 */
export function knownDelegateIds(): KnownDelegateIds[] {
  const out: KnownDelegateIds[] = []
  const capabilities = cachedCapabilities()
  for (const brand of DELEGATE_BRANDS) {
    const cli = CLI_CAPABILITY[brand]
    if (cli && capabilities && capabilities[BRAND_CAPABILITY[cli]]?.available === false) continue
    // Catalog brands: null = not loaded yet (advertised as such, so the
    // orchestrator knows a list exists); loaded but empty = nothing to run, omitted.
    if (brand === 'antigravity') {
      if (!AntigravityServerManager.isInstalled()) continue
      const cached = AntigravityServerManager.shared().cachedCatalog()
      if (cached?.length === 0) continue
      out.push({
        brand,
        source: 'catalog',
        ids: (cached ?? []).map((m) => qualify(brand, m.key, m.displayName))
      })
    } else if (brand === 'ollama') {
      const names = ollamaService.cachedModelNames()
      if (names?.length === 0) continue
      out.push({ brand, source: 'catalog', ids: (names ?? []).map((n) => qualify(brand, n)) })
    } else if (isHttpCatalogBrand(brand)) {
      try {
        resolveProvider(brand) // throws without a key: nothing to advertise
      } catch {
        continue
      }
      out.push({
        brand,
        source: 'featured',
        ids: featuredCatalogModels(brand).map((m) => qualify(brand, m))
      })
    } else if (brand === 'claude') {
      out.push({ brand, source: 'aliases', ids: CLAUDE_CLI_ALIASES.map((a) => qualify(brand, a)) })
    } else {
      out.push({ brand, source: 'none', ids: [] })
    }
  }
  return out
}

/** "Suggest from catalog": a starting ladder from what is runnable here. */
export async function suggestRouterLadder(): Promise<TierLadder> {
  const [ollama, capabilities, catalogs] = await Promise.all([
    installedOllama(),
    detectCapabilities(false),
    Promise.all(
      catalogBrands().map(async (brand) => {
        const models = await httpCatalog(brand as HttpCatalogBrand)
        return {
          brand,
          models: Array.isArray(models) ? models : [],
          featured: CATALOG_BRANDS[brand]?.featured ?? []
        }
      })
    )
  ])
  return suggestLadder({
    ollama: ollama ?? [],
    catalogs,
    claudeCli: capabilities['cli.claude']?.available === true
  })
}
