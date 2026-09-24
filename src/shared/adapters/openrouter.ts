import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * OpenRouter — HTTP-agentic brand served by the in-process runtime
 * (`src/main/adapters/http-agentic/providers/openrouter.ts`), not a CLI spawn,
 * so MCP attachment doesn't apply. Descriptor-only floor: tool-capable models
 * gain the kleron_* tools via the OpenAI-compat tool-call API (probe flips
 * planFlow/taskSource/markerFallback in `resolveCapabilities`); tool-less
 * models stay on the marker grammar.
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
  shellGate: IN_PROCESS_SHELL_GATE,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
