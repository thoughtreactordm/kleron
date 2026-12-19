import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * Kimi (Moonshot) — HTTP-agentic brand served by the in-process runtime
 * (`src/main/adapters/http-agentic/`), reachable directly via Moonshot's
 * OpenAI-compat API or routed through OpenRouter. No CLI spawn, so MCP
 * attachment doesn't apply. Descriptor-only floor; the full provider adapter
 * (direct + via-OpenRouter routing) lands in a later WS2 card (see
 * [[kra-runtime-design]] card 10).
 */
export const KIMI_ADAPTER: KleronAgentAdapter = {
  brand: 'kimi',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none', // becomes 'emulated' when the tool loop resolves native tools
    multiTurn: 'prompt-replay',
    manualCompact: 'kleron',
    // Same in-process loop and permission card as Ollama: Default (prompt) ⇄
    // Auto (silent); 'plan' joins when the probe finds native tools.
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: true
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
