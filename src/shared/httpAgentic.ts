// Brand-agnostic model-catalog shapes for the HTTP-agentic runtime. A new
// OpenAI-compat gateway plugs into the picker by adding a provider file in
// `src/main/adapters/http-agentic/providers/` plus one CATALOG_BRANDS entry —
// the IPC, preload bridge, and renderer composable are shared.

import type { AgentBrand } from './adapters/types'
import type { SecretSettingKey } from './settings/secrets'
import type { ReasoningEffort } from './modelCapabilities'
import { OPENROUTER_FEATURED_MODELS } from './openrouter'
import { VERCEL_GATEWAY_FEATURED_MODELS } from './vercelGateway'

/** A selectable model from a provider's catalog endpoint. */
export interface CatalogModelInfo {
  id: string
  label: string
  /** Native OpenAI-compat tool calling; undefined when the catalog doesn't advertise it. */
  tools?: boolean
  /** Image input; undefined when the catalog doesn't advertise it. */
  vision?: boolean
  /** Context window in tokens; undefined = unknown (never read as 0). */
  contextLength?: number
  /** Price in USD per million tokens; undefined = unknown (local models omit it). */
  pricing?: CatalogModelPricing
  /**
   * Reasoning effort levels the catalog says the model accepts, leanest first.
   * Undefined when it lists none, so the composer hides the effort picker.
   */
  efforts?: ReasoningEffort[]
}

export interface CatalogModelPricing {
  promptPerM: number
  completionPerM: number
  /** Cached-input read rate; undefined when the catalog doesn't list one. */
  cacheReadPerM?: number
  /** Cache write (creation) rate; undefined when the catalog doesn't list one. */
  cacheWritePerM?: number
}

export type CatalogListResult =
  | { ok: true; result: CatalogModelInfo[] }
  | { ok: false; error: { type: string; message: string } }

export interface CatalogBrandSpec {
  /** Secret that gates the catalog; the renderer refetches when it flips. */
  secretKey: SecretSettingKey
  /**
   * Curated shortlist shown before the user searches, in display order.
   * Matched against the live catalog by exact id; missing ids are skipped.
   */
  featured?: readonly string[]
}

/** Key-gated catalog brands surfaced in the agent picker. */
export const CATALOG_BRANDS: Partial<Record<AgentBrand, CatalogBrandSpec>> = {
  openrouter: { secretKey: 'openrouter.apiKey', featured: OPENROUTER_FEATURED_MODELS },
  'vercel-gateway': { secretKey: 'vercelGateway.apiKey', featured: VERCEL_GATEWAY_FEATURED_MODELS }
}

export function catalogBrands(): AgentBrand[] {
  return Object.keys(CATALOG_BRANDS) as AgentBrand[]
}

export function featuredCatalogModels(brand: string): readonly string[] {
  return CATALOG_BRANDS[brand as AgentBrand]?.featured ?? []
}
