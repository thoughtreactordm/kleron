// tools/catalog.ts — builds the tool catalog presented to the model, as OpenAI
// `tools[]` (native). Two families:
//   • the core agentic tools (read/write/edit/list/bash) that make a tool-capable
//     model an agent; always present; and
//   • the shared Kleron MCP tools (kanban/wiki/preview/workstream + parity verbs),
//     gated by the effective capabilities + settings (`KleronToolGateInput`) and
//     only when `agents.mcp.enabled`. Their zod `inputSchema` (the same source the
//     MCP server registers) is rendered to JSON Schema here so both consumers
//     stay in sync. See [[kra-runtime-design]] Q5.
//
// NOTE: the catalog is sent unconditionally for now — a model that lacks native
// tool support simply won't emit `tool_calls`. The capability probe (card 4)
// will gate native-vs-marker per selected model.

import { z } from 'zod'
import { CORE_TOOLS } from './coreTools'
import {
  CURATED_KLERON_TOOL_NAMES,
  VISION_CURATED_KLERON_TOOL_NAMES
} from './curatedKleronToolNames'
import {
  KLERON_TOOLS,
  exposesKleronTool,
  toolDescription,
  type KleronToolGateInput
} from '../../../kleron-tools'
import type { ToolDefinition } from '../request'

export { CURATED_KLERON_TOOL_NAMES }

/** Render a zod raw shape to the JSON Schema OpenAI-compat `function.parameters` expects. */
function zodShapeToParameters(shape: z.ZodRawShape): Record<string, unknown> {
  const schema = z.toJSONSchema(z.object(shape)) as Record<string, unknown>
  // `$schema` is meta the chat endpoints don't want inside function.parameters.
  delete schema.$schema
  return schema
}

/** A Kleron tool is on the menu when curated, or vision-curated for a vision model. */
function isCurated(name: string, visionInput: boolean): boolean {
  return (
    CURATED_KLERON_TOOL_NAMES.has(name) ||
    (visionInput && VISION_CURATED_KLERON_TOOL_NAMES.has(name))
  )
}

/**
 * Native OpenAI `tools[]` for the turn. Pass `kleronGate` to include the gated
 * Kleron MCP tools; pass `null`/omit (e.g. `agents.mcp.enabled` is off) for the
 * core tools alone. `visionInput` adds the image-returning tools.
 */
export function buildToolCatalog(
  kleronGate?: KleronToolGateInput | null,
  visionInput = false
): ToolDefinition[] {
  const tools: ToolDefinition[] = CORE_TOOLS.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }))

  if (kleronGate) {
    for (const tool of KLERON_TOOLS) {
      if (!exposesKleronTool(tool, kleronGate)) continue
      if (!isCurated(tool.name, visionInput)) continue
      tools.push({
        type: 'function',
        function: {
          name: tool.name,
          description: toolDescription(tool),
          parameters: zodShapeToParameters(tool.inputSchema)
        }
      })
    }
  }

  return tools
}
