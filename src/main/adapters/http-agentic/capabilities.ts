// capabilities.ts — effective per-model capability resolution. The static brand
// descriptor (`getAdapter(brand).capabilities`) is the FLOOR; a per-model probe
// flips the tool-related flags when the selected model supports native tool
// calls (Q3). The probe + cache + flip is OUT OF SCOPE for the core skeleton
// (card 4) — this returns the static descriptor unchanged so the no-tool path
// is well-defined.

import { getAdapter } from '../../../shared/adapters'
import type { AdapterCapabilities, AgentBrand } from '../../../shared/adapters/types'

/** Normalized per-model capability signal — filled by the probe (card 4). */
export interface ModelCapabilities {
  /** Model supports native OpenAI-compat `tools[]` / `tool_calls`. */
  tools: boolean
}

/**
 * Resolve the EFFECTIVE capabilities for a brand's selected model.
 *
 * Skeleton: returns the static descriptor's capabilities. Card 4 adds a `model`
 * parameter plus the per-provider probe + cache, flipping `planFlow: 'none' →
 * 'emulated'`, `taskSource: 'none' → 'mcp'`, and `usesMarkerFallback: true →
 * false` when the model reports native tool support.
 */
export function resolveCapabilities(brand: AgentBrand): AdapterCapabilities {
  return getAdapter(brand).capabilities
}
