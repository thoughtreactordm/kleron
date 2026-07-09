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
import { KLERON_TOOLS, type KleronToolGateInput } from './kleronTools'
import type { ToolDefinition } from '../request'

/**
 * Kleron tools worth advertising to the in-process loop. The MCP server exposes
 * the FULL set to CLI brands, but the small local models this loop targets pick
 * the right tool far more reliably from a short, high-signal menu — a 25-tool
 * catalog is what sends them down "make a card → build a wiki dashboard" rabbit
 * holes. So the loop advertises only the everyday PM + interaction verbs; the
 * rarely-needed ones (preview control, workstream admin, delete, UI-focus) are
 * omitted here (still reachable by capable CLI agents over MCP).
 */
const CURATED_KLERON_TOOLS = new Set([
  'kleron_ask_user',
  'kleron_task_create',
  'kleron_task_update',
  'kleron_report_progress',
  'kleron_propose_plan',
  'kleron_kanban_get_board',
  'kleron_kanban_list_cards',
  'kleron_kanban_get_card',
  'kleron_kanban_create_card',
  'kleron_kanban_update_card',
  'kleron_kanban_move_card',
  'kleron_task_status',
  'kleron_task_in_review',
  'kleron_task_blocked',
  'kleron_wiki_list',
  'kleron_wiki_read',
  'kleron_wiki_search',
  'kleron_wiki_create',
  'kleron_wiki_update',
  'kleron_delegate',
  'kleron_delegate_await',
  'kleron_delegate_status'
])

/** Render a zod raw shape to the JSON Schema OpenAI-compat `function.parameters` expects. */
function zodShapeToParameters(shape: z.ZodRawShape): Record<string, unknown> {
  const schema = z.toJSONSchema(z.object(shape)) as Record<string, unknown>
  // `$schema` is meta the chat endpoints don't want inside function.parameters.
  delete schema.$schema
  return schema
}

/**
 * Native OpenAI `tools[]` for the turn. Pass `kleronGate` to include the gated
 * Kleron MCP tools; pass `null`/omit (e.g. `agents.mcp.enabled` is off) for the
 * core tools alone.
 */
export function buildToolCatalog(kleronGate?: KleronToolGateInput | null): ToolDefinition[] {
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
      if (!tool.gate(kleronGate)) continue
      if (!CURATED_KLERON_TOOLS.has(tool.name)) continue
      tools.push({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: zodShapeToParameters(tool.inputSchema)
        }
      })
    }
  }

  return tools
}
