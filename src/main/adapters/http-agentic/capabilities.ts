// capabilities.ts — effective per-model capability resolution. The static brand
// descriptor (`getAdapter(brand).capabilities`) is the FLOOR; a per-model probe
// flips the tool-related flags when the selected model supports native tool
// calls (Q3). Results are cached per {brand, baseUrl, model} since a model's
// capabilities are stable until it's re-pulled.

import { getAdapter } from '../../../shared/adapters'
import type { AdapterCapabilities, AgentBrand } from '../../../shared/adapters/types'
import type { HttpProvider } from './providers/types'

/** Normalized per-model capability signal — produced by the provider probe. */
export interface ModelCapabilities {
  /** Model supports native OpenAI-compat `tools[]` / `tool_calls`. */
  tools: boolean
}

const cache = new Map<string, AdapterCapabilities>()

/**
 * Layer a model's probed capabilities on top of the static descriptor. A
 * tool-capable model flips `planFlow: 'none' → 'emulated'` (so kleron_propose_plan
 * surfaces and Plan mode works), `taskSource: 'none' → 'mcp'`, and
 * `usesMarkerFallback: true → false`. The static descriptor stays the floor.
 */
function applyProbe(base: AdapterCapabilities, probe: ModelCapabilities): AdapterCapabilities {
  if (!probe.tools) return base
  return {
    ...base,
    planFlow: base.planFlow === 'none' ? 'emulated' : base.planFlow,
    taskSource: base.taskSource === 'none' ? 'mcp' : base.taskSource,
    usesMarkerFallback: false
  }
}

/**
 * Resolve the EFFECTIVE capabilities for a brand's selected model. Probes the
 * provider for native tool support and layers the result on the static
 * descriptor (cached). On probe failure, returns the static floor unchanged so
 * the no-tool path stays well-defined.
 */
export async function resolveCapabilities(
  provider: HttpProvider,
  brand: AgentBrand,
  model: string
): Promise<AdapterCapabilities> {
  const base = getAdapter(brand).capabilities
  const key = `${brand}:${provider.baseUrl()}:${model}`
  const cached = cache.get(key)
  if (cached) return cached
  let probe: ModelCapabilities
  try {
    probe = await provider.probeModel(model)
  } catch {
    return base // transient probe failure — don't cache, retry next session
  }
  const effective = applyProbe(base, probe)
  cache.set(key, effective)
  return effective
}
