// tools/catalog.ts — builds the tool catalog presented to the model, as OpenAI
// `tools[]` (native) or a system-prompt contract (marker fallback), gated by
// effective capabilities + `agents.mcp.enabled`.
//
// SKELETON: the core-tool set (card 3) and the Kleron-MCP set (card 5) are not
// wired yet, so a no-tool single turn sends no `tools[]`.

import type { ToolDefinition } from '../request'

/** Native OpenAI `tools[]` for the turn. Empty until cards 3/5. */
export function buildToolCatalog(): ToolDefinition[] {
  return []
}
