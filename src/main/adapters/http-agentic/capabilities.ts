// capabilities.ts — effective per-model capability resolution. The static brand
// descriptor (`getAdapter(brand).capabilities`) is the FLOOR; a per-model probe
// flips the tool-related flags when the selected model supports native tool
// calls (Q3).
//
// No cache lives here: the probe itself is cached by the provider (Ollama's
// `OllamaService.supportsTools`, invalidated on pull/delete), so a second cache
// keyed on the effective caps would only go stale on a re-pull. resolve runs
// once per session start, and the flip is a pure cheap transform — so we probe
// (cache-hit) + flip each time. The follow-up card adds TTL / manual override at
// the probe layer where invalidation already lives.

import { getAdapter } from '../../../shared/adapters'
import type { AdapterCapabilities, AgentBrand } from '../../../shared/adapters/types'
import type { HttpProvider } from './providers/types'

/** Normalized per-model capability signal — produced by the provider probe. */
export interface ModelCapabilities {
  /** Model supports native OpenAI-compat `tools[]` / `tool_calls`. */
  tools: boolean
}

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
    permissionModes: base.permissionModes.includes('plan')
      ? base.permissionModes
      : [...base.permissionModes, 'plan'],
    taskSource: base.taskSource === 'none' ? 'mcp' : base.taskSource,
    usesMarkerFallback: false
  }
}

/**
 * Capabilities after an upstream rejected native tools mid-session: the static
 * floor, forced onto the marker grammar so the session never re-sends `tools[]`.
 */
export function toolLessCapabilities(brand: AgentBrand): AdapterCapabilities {
  return { ...getAdapter(brand).capabilities, usesMarkerFallback: true }
}

/**
 * Resolve the EFFECTIVE capabilities for a brand's selected model. Probes the
 * provider for native tool support and layers the result on the static
 * descriptor. On probe failure, returns the static floor unchanged so the
 * no-tool path stays well-defined.
 */
export async function resolveCapabilities(
  provider: HttpProvider,
  brand: AgentBrand,
  model: string
): Promise<AdapterCapabilities> {
  const base = getAdapter(brand).capabilities
  let probe: ModelCapabilities
  try {
    probe = await provider.probeModel(model)
  } catch {
    return base // transient probe failure — fall back to the floor
  }
  return applyProbe(base, probe)
}
