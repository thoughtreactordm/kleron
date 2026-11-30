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
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { HttpProvider } from './providers/types'

/** Normalized per-model capability signal — produced by the provider probe. */
export interface ModelCapabilities {
  /** Model supports native OpenAI-compat `tools[]` / `tool_calls`. */
  tools: boolean
  /** Model accepts image input (catalog `input_modalities` / Ollama `vision`). */
  vision?: boolean
  /** The model's context window from the provider catalog, when known. */
  contextLength?: number
  /** Indicates the model supports a thinking flag. */
  thinking?: boolean
  /** Indicates the model supports multiple think levels. */
  thinkLevels?: boolean
  /** Reasoning effort levels the gateway catalog lists for the model. */
  efforts?: ReasoningEffort[]
}

/**
 * Layer a model's probed capabilities on top of the static descriptor. A
 * tool-capable model flips `planFlow: 'none' → 'emulated'` (so kleron_propose_plan
 * surfaces and Plan mode works), `taskSource: 'none' → 'mcp'`, and
 * `usesMarkerFallback: true → false`, and records `visionInput` so tool-result
 * images reach a vision model. Vision alone changes nothing: without native
 * tools there are no tool results to carry images. The static descriptor stays
 * the floor.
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
    usesMarkerFallback: false,
    ...(probe.vision && { visionInput: true })
  }
}

/**
 * Capabilities after an upstream rejected native tools mid-session: the static
 * floor, forced onto the marker grammar so the session never re-sends `tools[]`.
 */
export function toolLessCapabilities(brand: AgentBrand): AdapterCapabilities {
  return { ...getAdapter(brand).capabilities, usesMarkerFallback: true }
}

export interface ResolvedCapabilities {
  capabilities: AdapterCapabilities
  contextLength?: number
  /** Indicates the model supports a thinking flag. */
  thinking?: boolean
  /** Indicates the model supports multiple think levels. */
  thinkLevels?: boolean
  /** Reasoning effort levels the gateway catalog lists for the model. */
  efforts?: ReasoningEffort[]
}

/**
 * Resolve effective capabilities and context length for a brand's selected model.
 * Probes the provider for native tool support and layers the result on the static
 * descriptor. On probe failure, falls back to the static floor with undefined contextLength.
 */
export async function resolveModelCapabilities(
  provider: HttpProvider,
  brand: AgentBrand,
  model: string
): Promise<ResolvedCapabilities> {
  const base = getAdapter(brand).capabilities
  let probe: ModelCapabilities
  try {
    probe = await provider.probeModel(model)
  } catch {
    // the provider may be offline or slow: fall back to the static floor, probed again next time
    return { capabilities: base }
  }
  return {
    capabilities: applyProbe(base, probe),
    contextLength: probe.contextLength,
    ...(probe.thinking !== undefined && { thinking: probe.thinking }),
    ...(probe.thinkLevels !== undefined && { thinkLevels: probe.thinkLevels }),
    ...(probe.efforts?.length && { efforts: probe.efforts })
  }
}

/**
 * Resolve the EFFECTIVE capabilities for a brand's selected model. Thin wrapper
 * around resolveModelCapabilities for callers that do not need context length.
 */
export async function resolveCapabilities(
  provider: HttpProvider,
  brand: AgentBrand,
  model: string
): Promise<AdapterCapabilities> {
  const { capabilities } = await resolveModelCapabilities(provider, brand, model)
  return capabilities
}
