// providers/catalogFields.ts — normalizers for the optional catalog enrichment
// fields (context window + price) shared by the provider parsers. Anything
// missing or malformed resolves to undefined ("unknown"), never 0 — the router
// must not read an unknown price as free or an unknown window as tiny.

import type { CatalogModelPricing } from '../../../../shared/httpAgentic'
import { EFFORT_ORDER } from '../../../../shared/agents/chatBounds'
import type { ReasoningEffort } from '../../../../shared/modelCapabilities'
import type { ModelCapabilities } from '../capabilities'
import type { ModelInfo } from './types'

/** One model's probe result from a provider catalog: tools, vision, context window and efforts. */
export function probeFromCatalog(models: readonly ModelInfo[], model: string): ModelCapabilities {
  const hit = models.find((m) => m.id === model)
  const contextLength =
    typeof hit?.contextLength === 'number' && hit.contextLength > 0 ? hit.contextLength : undefined
  return {
    tools: hit?.tools === true,
    vision: hit?.vision === true,
    ...(contextLength && { contextLength }),
    ...(hit?.efforts?.length && { efforts: hit.efforts })
  }
}

/**
 * Effort levels a gateway catalog lists that Kleron can send, leanest first.
 * Both gateways take the same `reasoning.effort` wire values as Kleron's levels,
 * so only the names Kleron has no level for (`minimal`, `instant`, …) drop out.
 * `ultracode` is a Claude Code mode, never a wire value. Undefined when nothing
 * usable is left, so the model shows no effort picker.
 */
export function parseCatalogEfforts(values: unknown): ReasoningEffort[] | undefined {
  if (!Array.isArray(values)) return undefined
  const efforts = EFFORT_ORDER.filter((e) => e !== 'ultracode' && values.includes(e))
  return efforts.length > 0 ? efforts : undefined
}

/** A positive integer token count, else undefined (`0` means "not reported"). */
export function parseContextLength(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
}

/** USD-per-token (number or decimal string) → USD per million tokens. */
function perTokenToPerM(value: unknown): number | undefined {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  // Negative prices are sentinels (OpenRouter's `-1` on variable-priced routers).
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return undefined
  // Round off float noise from the ×1e6 (0.00000012 → 0.12, not 0.11999…).
  return Math.round(n * 1e12) / 1e6
}

/**
 * Both sides must parse; a half-known price is treated as unknown. Cache rates
 * are optional extras, kept only when the catalog lists them.
 */
export function parsePricingPerM(
  prompt: unknown,
  completion: unknown,
  cache?: { read?: unknown; write?: unknown }
): CatalogModelPricing | undefined {
  const promptPerM = perTokenToPerM(prompt)
  const completionPerM = perTokenToPerM(completion)
  if (promptPerM === undefined || completionPerM === undefined) return undefined
  const cacheReadPerM = perTokenToPerM(cache?.read)
  const cacheWritePerM = perTokenToPerM(cache?.write)
  return {
    promptPerM,
    completionPerM,
    ...(cacheReadPerM !== undefined && { cacheReadPerM }),
    ...(cacheWritePerM !== undefined && { cacheWritePerM })
  }
}

/**
 * Context window from an Ollama `/api/show` payload. `model_info` keys are
 * architecture-prefixed (`llama.context_length`, `qwen3.context_length`, …).
 */
export function parseOllamaContextLength(show: unknown): number | undefined {
  if (!show || typeof show !== 'object') return undefined
  const info = (show as Record<string, unknown>).model_info
  if (!info || typeof info !== 'object') return undefined
  for (const [key, value] of Object.entries(info)) {
    if (key.endsWith('.context_length')) return parseContextLength(value)
  }
  return undefined
}
