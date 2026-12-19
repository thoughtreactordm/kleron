import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'
import { KLERON_MARKER_GRAMMAR } from './markerGrammar'

/**
 * OpenRouter — HTTP-agentic brand served by the in-process runtime
 * (`src/main/adapters/http-agentic/providers/openrouter.ts`), not a CLI spawn,
 * so MCP attachment doesn't apply. Descriptor-only floor: tool-capable models
 * gain the kleron_* tools via the OpenAI-compat tool-call API (probe flips
 * planFlow/taskSource/markerFallback in `resolveCapabilities`); tool-less
 * models stay on the marker grammar.
 */
export const OPENROUTER_ADAPTER: KleronAgentAdapter = {
  brand: 'openrouter',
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
