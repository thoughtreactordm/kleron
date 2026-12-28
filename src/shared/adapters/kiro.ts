import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Kiro, driven over ACP (`kiro-cli acp --agent-engine=v3`), one process per conversation. MCP
 * attaches as an ACP `mcpServers` entry, so `mcpInjection` is the no-op recipe. Shell runs
 * client-vended via `terminal/create`, gated in-process.
 */
export const KIRO_ADAPTER: KleronAgentAdapter = {
  brand: 'kiro',
  capabilityId: 'cli.kiro',
  parser: 'none',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'none',
    multiTurn: 'stream-session',
    // 'plan' applies only when the live session advertises a plan mode; otherwise it is hidden.
    permissionModes: ['default', 'auto', 'plan'],
    taskSource: 'mcp',
    usesMarkerFallback: false,
    // Used only when the live agent advertises `sessionCapabilities.fork`.
    sessionFork: true,
    // `session/load`; a load that fails opens a new session, which the
    // executor spots by its id and answers with the fallback prompt.
    // `resumeAcrossModels` stays unset until `kiro-cli` is probed live.
    sessionResume: true,
    // ACP has no way into a `session/prompt` in flight, so a steer is the
    // next prompt, and an interrupt is `session/cancel` first.
    liveSteer: true
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE
}
