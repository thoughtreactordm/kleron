import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Muse runs over ACP (`muse acp`): MCP attaches via `session/new` `mcpServers` (so `mcpInjection`
 * is a no-op), shell permissions gate in-process, and plan mode is emulated. Muse 1.5.4+ only
 * dials declared MCP servers in trusted folders or with `--trust-workspace` (`museTrust.ts`).
 */
export const MUSE_ADAPTER: KleronAgentAdapter = {
  brand: 'muse',
  capabilityId: 'cli.muse',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'streamable-http',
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
