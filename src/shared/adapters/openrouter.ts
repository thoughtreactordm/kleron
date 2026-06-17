import { NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * OpenRouter — HTTP-agentic brand served by the in-process runtime
 * (`src/main/adapters/http-agentic/`), not a CLI spawn, so MCP attachment
 * doesn't apply. Descriptor-only floor: tool-capable models gain the kleron_*
 * tools via the OpenAI-compat tool-call API, tool-less models fall back to the
 * marker grammar. Per-model capability detection + the full provider adapter
 * land in later WS2 cards (see [[kra-runtime-design]] card 9).
 *
 * `parser: 'ollama'` is vestigial — the runtime emits StreamEvents directly.
 */
export const OPENROUTER_ADAPTER: KleronAgentAdapter = {
  brand: 'openrouter',
  parser: 'ollama',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none', // becomes 'emulated' when the tool loop resolves native tools
    multiTurn: 'prompt-replay',
    permissionModes: [],
    taskSource: 'none',
    usesMarkerFallback: true
  },
  mcpInjection: NO_MCP_INJECTION,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
