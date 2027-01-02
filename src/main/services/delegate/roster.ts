// Electron-bound: what the router's ladder can run now, one answer for every consumer. Gemini ids
// are runnable only with an API key or Vertex sign-in, never on a Google subscription.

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
  setKiroDelegateGate,
  type DelegateBrand
} from './delegateId'
import { agyDelegateSignIn, readAntigravityEnabled } from '../../adapters/antigravity/agyApiAuth'
import { AgyStartError } from '../../adapters/antigravity/agyAcp'
import {
  cachedAgyCatalog,
  loadAgyCatalog,
  type AgyCatalog
} from '../../adapters/antigravity/agyCatalog'
import { kiroCatalog } from '../../adapters/kiro/catalogStore'
import type { KiroCatalogResult } from '../../../shared/kiroCatalog'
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
 * Cached model list, else read from a short `agy acp` session that sends no prompt, so nothing is
 * billed. `'not-installed'` without agy; `{ error }` when agy refused the sign-in or fell back to
 * a subscription; null when the read failed or was slow, so ids count as runnable.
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

// Open until detection says otherwise, so an id saved in a ladder parses during startup.
setKiroDelegateGate(() => cachedCapabilities()?.['cli.kiro']?.available !== false)

/** How long a roster pass waits for Kiro's model list (a first read starts Kiro, about 2 s). */
const KIRO_CATALOG_WAIT_MS = 10_000

/** The Kiro account's models, or null when they are slow to load, so ids count as runnable. */
async function kiroModels(): Promise<KiroCatalogResult | null> {
  const caps = await detectCapabilities(false)
  if (!caps['cli.kiro']?.available) return null
  return Promise.race([
    kiroCatalog.list(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), KIRO_CATALOG_WAIT_MS))
  ])
}

/** Delegate brands gated by a detected CLI. */
const CLI_CAPABILITY: Partial<Record<DelegateBrand, keyof typeof BRAND_CAPABILITY>> = {
  claude: 'claude',
  codex: 'openai',
  cursor: 'cursor',
  kiro: 'kiro'
}

/** The per-brand lists one roster pass needs, loaded only for the brands asked about. */
interface BrandSources {
  ollama: CatalogModelInfo[] | null
  /** Detected only when a CLI brand is asked about. */
  capabilities: Awaited<ReturnType<typeof detectCapabilities>> | null
  catalogs: Map<HttpCatalogBrand, CatalogModelInfo[] | null | 'no-key'>
  antigravity: Awaited<ReturnType<typeof agyCatalog>> | null
  kiro: KiroCatalogResult | null
}

async function loadBrandSources(brands: Set<DelegateBrand>): Promise<BrandSources> {
  const [ollama, capabilities, catalogs, antigravity, kiro] = await Promise.all([
    brands.has('ollama') ? installedOllama() : Promise.resolve(null),
    [...brands].some((b) => b in CLI_CAPABILITY)
      ? detectCapabilities(false)
      : Promise.resolve(null),
    Promise.all(
      [...brands].filter(isHttpCatalogBrand).map(async (b) => [b, await httpCatalog(b)] as const)
    ).then((entries) => new Map(entries)),
    brands.has('antigravity') ? agyCatalog() : Promise.resolve(null),
    brands.has('kiro') ? kiroModels() : Promise.resolve(null)
  ])
  return { ollama, capabilities, catalogs, antigravity, kiro }
}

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
  if (brand === 'kiro' && s.kiro) {
    const { catalog, health } = s.kiro
    if (health.reason === 'signed-out') {
      return { id, runnable: false, reason: 'Kiro CLI is signed out: run `kiro-cli login`' }
    }
    if (catalog.models.length && !catalog.models.some((m) => m.id === model)) {
      return { id, runnable: false, reason: 'not in the Kiro catalog' }
    }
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
  if (brand === 'kiro' && s.kiro?.catalog.models.length) {
    return s.kiro.catalog.models.map((m) => qualify(brand, m.id, m.name))
  }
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
 * Whether a well-formed delegate id can run right now, with the brand's runnable ids on a miss.
 * This is the pre-flight for an explicit or configured `kleron_delegate` model. A catalog that
 * fails to load lets the id through; a definite miss stops it.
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
 * The cheapest model a delegate brand can run right now: the first id in its known list whose
 * family is cheap-tier by name (haiku, flash, -mini, nano). Null when the brand lists nothing
 * cheap, so callers skip the call rather than guess an id the brand may not accept.
 */
export function cheapestDelegateModel(brand: string): string | null {
  const known = knownDelegateIds().find((k) => k.brand === brand)
  return known?.ids.find((m) => knownModelTier(m.id) === 'cheap')?.id ?? null
}

/** Claude CLI model aliases; a full `claude-*` model id works too. */
const CLAUDE_CLI_ALIASES = ['haiku', 'sonnet', 'opus'] as const

/**
 * Lists delegate ids with no network I/O, rebuilt into the tool description on every advertise.
 * Ollama reports its last listing, Gemini its last key-session list (only with a sign-in), keyed
 * HTTP brands their featured subset (omitted without a key). CLI brands drop out once their CLI is
 * found missing.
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
    } else if (brand === 'kiro') {
      if (!capabilities?.['cli.kiro']?.available) continue
      const listed = kiroCatalog.current()
      if (listed?.catalog.models.length === 0) continue
      out.push({
        brand,
        source: 'catalog',
        ids: (listed?.catalog.models ?? []).map((m) => qualify(brand, m.id, m.name))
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
  const [ollama, capabilities, catalogs, antigravity, kiro] = await Promise.all([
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
    agySuggestModels(),
    kiroModels()
  ])
  return suggestLadder({
    ollama: ollama ?? [],
    catalogs,
    claudeCli: capabilities['cli.claude']?.available === true,
    codexCli: capabilities['cli.codex']?.available === true,
    cursorCli: capabilities['cli.cursor']?.available === true,
    antigravity,
    kiro: kiro?.health.state === 'ok' ? kiro.catalog.models : []
  })
}
