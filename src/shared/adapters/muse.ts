import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Muse over ACP (`muse acp`, probed on Muse 1.4.28). Muse ignores the declared ACP `mcpServers`
 * entry, so MCP is a no-op; the `bindAcpSessionMcp` tripwire in `session.ts` flags a future
 * release that dials it. Its shell is gated in-process.
 */
export const MUSE_ADAPTER: KleronAgentAdapter = {
  brand: 'muse',
  capabilityId: 'cli.muse',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'emulated',
    multiTurn: 'stream-session',
    permissionModes: ['default', 'auto', 'plan'],
    taskSource: 'none',
    usesMarkerFallback: false,
    // `session/load` (Muse advertises `loadSession`).
    sessionResume: true,
    // ACP has no way into a `session/prompt` in flight, so a steer is the
    // next prompt, and an interrupt is `session/cancel` first.
    liveSteer: true
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE
}
