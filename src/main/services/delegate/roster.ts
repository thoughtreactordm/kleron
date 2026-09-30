// delegate/roster.ts — electron-bound: what the router's ladder can run NOW
// (WS23-8/11). One answer for both consumers — the router's eligibility deps
// and the settings ladder editor's row badges — built from the lists Kleron
// already keeps: CLI detection, installed Ollama models, and the (cached) keyed
// HTTP catalogs. "Suggest from catalog" gathers from the same sources.

import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'
import { catalogBrands, CATALOG_BRANDS, type CatalogModelInfo } from '../../../shared/httpAgentic'
import { BRAND_CAPABILITY } from '../../../shared/capabilities'
import {
  TIERS,
  type LadderEntryStatus,
  type LadderStatus,
  type TierLadder
} from '../../../shared/delegate/route'
import { detectCapabilities } from '../CapabilityService'
import { getDecisionService } from '../decision'
import { ollamaService } from '../OllamaService'
import { parseDelegateId, type DelegateBrand } from './delegateId'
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

/**
 * A keyed HTTP brand's catalog: `'no-key'` without a key, null when the key is
 * set but the catalog failed to load (models then count as runnable, unknown caps).
 */
async function httpCatalog(
  brand: 'openrouter' | 'vercel-gateway'
): Promise<CatalogModelInfo[] | null | 'no-key'> {
  let provider: ReturnType<typeof resolveProvider>
  try {
    provider = resolveProvider(brand) // throws without a key
  } catch {
    return 'no-key'
  }
  return provider.listModels().catch(() => null)
}

/** Delegate brands gated by a detected CLI. */
const CLI_CAPABILITY: Partial<Record<DelegateBrand, keyof typeof BRAND_CAPABILITY>> = {
  claude: 'claude',
  codex: 'openai',
  cursor: 'cursor'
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

  const [ollama, capabilities, catalogs] = await Promise.all([
    brands.has('ollama') ? installedOllama() : Promise.resolve(null),
    detectCapabilities(false),
    Promise.all(
      [...brands]
        .filter(
          (b): b is 'openrouter' | 'vercel-gateway' => b === 'openrouter' || b === 'vercel-gateway'
        )
        .map(async (b) => [b, await httpCatalog(b)] as const)
    ).then((entries) => new Map(entries))
  ])

  return parsed.map(({ id, target, error }): LadderEntryStatus => {
    if (!target) return { id, runnable: false, reason: error }
    const { brand, model } = target
    if (brand === 'ollama') {
      if (!ollama) return { id, runnable: false, reason: 'Ollama is not running' }
      const info = ollama.find((m) => m.id === model)
      if (!info) return { id, runnable: false, reason: 'not installed' }
      return { id, runnable: true, tools: info.tools, contextLength: info.contextLength }
    }
    if (brand === 'openrouter' || brand === 'vercel-gateway') {
      const catalog = catalogs.get(brand)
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
    const cli = CLI_CAPABILITY[brand]
    if (cli && !capabilities[BRAND_CAPABILITY[cli]]?.available) {
      return { id, runnable: false, reason: `${brand} CLI not installed` }
    }
    return { id, runnable: true }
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

/** "Suggest from catalog": a starting ladder from what is runnable here. */
export async function suggestRouterLadder(): Promise<TierLadder> {
  const [ollama, capabilities, catalogs] = await Promise.all([
    installedOllama(),
    detectCapabilities(false),
    Promise.all(
      catalogBrands().map(async (brand) => {
        const models = await httpCatalog(brand as 'openrouter' | 'vercel-gateway')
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
