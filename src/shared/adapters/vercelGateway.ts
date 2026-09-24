import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * Vercel AI Gateway — HTTP-agentic brand served by the in-process runtime
 * (`src/main/adapters/http-agentic/providers/vercelGateway.ts`), not a CLI
 * spawn, so MCP attachment doesn't apply. Same floor as OpenRouter: tool-capable
 * models gain the kleron_* tools via the OpenAI-compat tool-call API (probe
 * flips planFlow/taskSource/markerFallback in `resolveCapabilities`); tool-less
 * models stay on the marker grammar.
 *
 * `parser: 'ollama'` is vestigial — the runtime emits StreamEvents directly.
 */
export const VERCEL_GATEWAY_ADAPTER: KleronAgentAdapter = {
  brand: 'vercel-gateway',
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
