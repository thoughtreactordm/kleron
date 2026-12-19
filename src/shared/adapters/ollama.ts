import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * Ollama — descriptor-only template in v1. No CLI spawn (in-process HTTP chat
 * loop), so MCP attachment doesn't apply; tool-capable models will get the
 * kleron_* tools via Ollama's native tool-call API, and tool-less models fall
 * back to the marker grammar. Both land in the Ollama adapter phase.
 */
export const OLLAMA_ADAPTER: KleronAgentAdapter = {
  brand: 'ollama',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none', // becomes 'emulated' when the Ollama tool loop lands
    multiTurn: 'prompt-replay',
    manualCompact: 'kleron',
    // The in-process loop gates writes through the same permission card as the
    // CLI brands, so expose the selector: Default (prompt) ⇄ Auto (silent). 'plan'
    // joins once capability detection (WS2-7) flips planFlow to 'emulated' and
    // kleron_propose_plan surfaces.
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: true,
    // Verified for Familiar in WS31-83: a reply resumes the kept history, and a
    // steer lands between tool calls.
    sessionResume: true,
    liveSteer: true,
    steerBetweenTools: true
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
