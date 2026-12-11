// delegate/roster.ts — electron-bound: what the router's ladder can run NOW
// (WS23-8/11). One answer for every consumer — the router's eligibility deps,
// the settings ladder editor's row badges, and the pre-flight check on an
// explicit `kleron_delegate` model — built from the lists Kleron already
// keeps: CLI detection, installed Ollama models, the (cached) keyed HTTP
// catalogs, and the models a Gemini API key or Vertex `agy acp` session lists
// (WS40-3). "Suggest from catalog" gathers from all four. Gemini ids
// are runnable only with that sign-in, never on a Google subscription.

import { tmpdir } from 'os'

import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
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
import { builtinCliModelsForDelegateBrand } from '../../../shared/delegate/agentId'
import { cachedCapabilities, detectCapabilities } from '../CapabilityService'
import { getDecisionService } from '../decision'
import { secretsReady } from '../secretsHost'
import { ollamaService } from '../OllamaService'
import {
  DELEGATE_BRANDS,
  DelegateIdError,
  parseDelegateId,
  setAntigravityDelegateGate,
  type DelegateBrand
} from './delegateId'
import { agyDelegateSignIn, readAntigravityEnabled } from '../../adapters/antigravity/agyApiAuth'
import { AgyStartError } from '../../adapters/antigravity/agyAcp'
import {
  cachedAgyCatalog,
  loadAgyCatalog,
  type AgyCatalog
} from '../../adapters/antigravity/agyCatalog'
import type { DelegateIdAvailability, DelegateModelId, KnownDelegateIds } from './modelIds'
import { validateLadder } from './router/ladder'
import { suggestLadder } from './router/suggestLadder'
import { knownModelTier } from './router/orchestratorTier'
import type { RouteDeps } from './router/types'

/** Installed Ollama models with tools + context window, or null when Ollama is down. */
async function installedOllama(): Promise<CatalogModelInfo[] | null> {
  // Ollama not running or unreachable is a normal state: null = down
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
  await secretsReady()
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(brand) // throws without a key
  } catch {
    // resolveProvider throws when no API key is set: report 'no-key'
    return 'no-key'
  }
  // key set but catalog fetch failed (offline/rate limit): null = models count as runnable
  return provider.listModels().catch(() => null)
}

// Antigravity ids parse while Antigravity is on and has a runnable sign-in.
setAntigravityDelegateGate(() => agyDelegateSignIn() !== null)

/** How long a roster pass waits for a key session's model list (one takes ~0.1 s). */
const AGY_CATALOG_WAIT_MS = 10_000

/**
 * The Gemini sign-in's model list: cached, else read from a short `agy acp`
 * session (no prompt, so nothing is billed). `'not-installed'` without agy,
 * `{ error }` when agy refused the sign-in or fell back to a subscription,
 * null when the read was slow or failed some other way (ids then count as
 * runnable; the strict runner fails a miss at start, naming the real ids).
 */
async function agyCatalog(): Promise<AgyCatalog | null | 'not-installed' | { error: string }> {
  await secretsReady()
  const signIn = agyDelegateSignIn()
  if (!signIn) {
    return {
      error: readAntigravityEnabled() ? 'no Gemini API key saved' : 'Antigravity is turned off'
    }
  }
  const cached = cachedAgyCatalog(signIn)
  if (cached) return cached
  try {
    return await Promise.race([
      loadAgyCatalog(signIn, tmpdir()),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), AGY_CATALOG_WAIT_MS))
    ])
  } catch (err) {
    if (err instanceof AgyStartError && err.kind === 'not-installed') return 'not-installed'
    if (err instanceof AgyStartError && (err.kind === 'auth' || err.kind === 'subscription')) {
      return { error: err.message }
    }
    console.warn(
      `[delegate-roster] Gemini catalog read failed: ${err instanceof Error ? err.message : String(err)}`
    )
    return null
  }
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
  antigravity: Awaited<ReturnType<typeof agyCatalog>> | null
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
    brands.has('antigravity') ? agyCatalog() : Promise.resolve(null)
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
    const catalog = s.antigravity
    if (catalog === 'not-installed') return { id, runnable: false, reason: 'agy CLI not installed' }
    if (catalog && 'error' in catalog) return { id, runnable: false, reason: catalog.error }
    if (!catalog) return { id, runnable: true }
    if (!catalog.models.some((m) => m.id === model)) {
      return { id, runnable: false, reason: 'not in the Gemini catalog' }
    }
    // agy's own tools drive every model; no prices are reported.
    return { id, runnable: true, tools: true, contextLength: catalog.contextLength }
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
      // An excluded brand's short note reads better on a row badge than the full message.
      const reason =
        err instanceof DelegateIdError && err.note
          ? err.note
          : err instanceof Error
            ? err.message
            : String(err)
      return { id, error: reason }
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
  if (brand === 'antigravity') return agyIds(s.antigravity)
  return undefined
}

function agyIds(catalog: BrandSources['antigravity']): DelegateModelId[] | undefined {
  return catalog && typeof catalog === 'object' && 'models' in catalog
    ? catalog.models.map((m) => qualify('antigravity', m.id, m.name))
    : undefined
}

/**
 * The Gemini ids the ladder picker offers: what the API key or Vertex session
 * lists. Empty without that sign-in, so a subscription's models never appear.
 */
export async function geminiDelegateModels(): Promise<DelegateModelId[]> {
  return agyIds(await agyCatalog()) ?? []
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

/**
 * The cheapest model a delegate brand can run right now: the first id in its
 * known list whose family is cheap-tier by name (haiku, flash, -mini, nano).
 * Null when the brand lists nothing cheap, so callers skip the model call
 * rather than guess an id the brand may not accept.
 */
export function cheapestDelegateModel(brand: string): string | null {
  const known = knownDelegateIds().find((k) => k.brand === brand)
  return known?.ids.find((m) => knownModelTier(m.id) === 'cheap')?.id ?? null
}

// ── What Kleron knows without asking anyone ──────────────────────────────────

/** Claude CLI model aliases; a full `claude-*` model id works too. */
const CLAUDE_CLI_ALIASES = ['haiku', 'sonnet', 'opus'] as const

/**
 * The delegate ids Kleron can name RIGHT NOW without touching the network or
 * spawning anything — the tool description is built from this on every
 * advertise (each MCP server build, each HTTP-agentic turn). Ollama reports
 * what its last listing found; Gemini what the last key session listed, and
 * only while a Gemini API key or Vertex sign-in is set. Keyed HTTP brands advertise their featured subset (the catalogs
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
    // Ollama: null = not loaded yet (advertised as such, so the orchestrator
    // knows a list exists); loaded but empty = nothing to run, omitted.
    if (brand === 'ollama') {
      const names = ollamaService.cachedModelNames()
      if (names?.length === 0) continue
      out.push({ brand, source: 'catalog', ids: (names ?? []).map((n) => qualify(brand, n)) })
    } else if (isHttpCatalogBrand(brand)) {
      try {
        resolveProvider(brand) // throws without a key: nothing to advertise
      } catch {
        // no API key set for this brand: nothing to advertise
        continue
      }
      out.push({
        brand,
        source: 'featured',
        ids: featuredCatalogModels(brand).map((m) => qualify(brand, m))
      })
    } else if (brand === 'antigravity') {
      const signIn = agyDelegateSignIn()
      if (!signIn) continue
      const cached = cachedAgyCatalog(signIn)
      if (cached?.models.length === 0) continue
      out.push({
        brand,
        source: 'catalog',
        ids: (cached?.models ?? []).map((m) => qualify(brand, m.id, m.name))
      })
    } else if (brand === 'claude') {
      out.push({ brand, source: 'aliases', ids: CLAUDE_CLI_ALIASES.map((a) => qualify(brand, a)) })
    } else if (brand === 'codex' || brand === 'cursor') {
      const models = builtinCliModelsForDelegateBrand(brand)
      out.push({
        brand,
        source: models.length > 0 ? 'known' : 'none',
        ids: models.map((m) => qualify(brand, m))
      })
    } else {
      out.push({ brand, source: 'none', ids: [] })
    }
  }
  return out
}

/** Non-subscription Antigravity models for ladder suggestion; never probes without a key/Vertex sign-in. */
async function agySuggestModels(): Promise<Array<{ id: string; name?: string }>> {
  await secretsReady()
  if (!agyDelegateSignIn()) return []
  const catalog = await agyCatalog()
  return catalog && typeof catalog === 'object' && 'models' in catalog ? catalog.models : []
}

/** "Suggest from catalog": a starting ladder from what is runnable here. */
export async function suggestRouterLadder(): Promise<TierLadder> {
  const [ollama, capabilities, catalogs, antigravity] = await Promise.all([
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
    ),
    agySuggestModels()
  ])
  return suggestLadder({
    ollama: ollama ?? [],
    catalogs,
    claudeCli: capabilities['cli.claude']?.available === true,
    codexCli: capabilities['cli.codex']?.available === true,
    cursorCli: capabilities['cli.cursor']?.available === true,
    antigravity
  })
}
