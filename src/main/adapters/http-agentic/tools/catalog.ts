// tools/catalog.ts — builds the tool catalog presented to the model, as OpenAI
// `tools[]` (native). The core agentic tools (read/write/edit/list/bash) make a
// tool-capable model an agent; the Kleron MCP set (kanban/wiki/…) and the
// marker-grammar (tool-less) rendering layer on in card 5 / card 2, gated by
// effective capabilities + `agents.mcp.enabled`.
//
// NOTE: the catalog is sent unconditionally for now — a model that lacks native
// tool support simply won't emit `tool_calls`. The capability probe (card 4)
// will gate native-vs-marker per selected model.

import { CORE_TOOLS } from './coreTools'
import type { ToolDefinition } from '../request'

/** Native OpenAI `tools[]` for the turn. */
export function buildToolCatalog(): ToolDefinition[] {
  return CORE_TOOLS.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }))
}
