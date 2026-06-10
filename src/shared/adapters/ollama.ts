import { NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * Ollama — descriptor-only template in v1. No CLI spawn (in-process HTTP chat
 * loop), so MCP attachment doesn't apply; tool-capable models will get the
 * kleron_* tools via Ollama's native tool-call API, and tool-less models fall
 * back to the marker grammar. Both land in the Ollama adapter phase.
 */
export const OLLAMA_ADAPTER: KleronAgentAdapter = {
  brand: 'ollama',
  parser: 'ollama',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none', // becomes 'emulated' when the Ollama tool loop lands
    multiTurn: 'prompt-replay',
    permissionModes: [],
    taskSource: 'none',
    usesMarkerFallback: true
  },
  mcpInjection: NO_MCP_INJECTION,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
