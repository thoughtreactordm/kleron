import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * Ollama, a descriptor-only template in v1: no CLI spawn (in-process HTTP chat loop), so MCP
 * doesn't apply. Tool-capable models get the kleron_* tools via Ollama's native tool-call API;
 * tool-less models fall back to the marker grammar.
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
    // The in-process loop gates writes through the same permission card as the CLI brands, so
    // expose Default (prompt) ⇄ Auto (silent). 'plan' joins once capability detection flips
    // planFlow to 'emulated' and kleron_propose_plan surfaces.
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: true,
    // Verified for Familiar: a reply resumes the kept history, and a steer lands between tool
    // calls.
    sessionResume: true,
    liveSteer: true,
    steerBetweenTools: true
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE,
  markerGrammar: KLERON_MARKER_GRAMMAR
}
