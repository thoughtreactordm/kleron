import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Kiro CLI — driven over ACP (`kiro-cli acp --agent-engine=v3`), one persistent
 * process per conversation. ACP is JSON-RPC, so there is no text stream to
 * parse: `src/main/adapters/kiro/` synthesizes StreamEvents directly.
 *
 * The Kleron MCP endpoint is attached as an ACP `mcpServers` entry on
 * `session/new`, not through spawn argv/env, which is why `mcpInjection` is the
 * no-op recipe while `capabilities.mcp` stays `'streamable-http'`.
 *
 * Shell runs client-vended: Kleron advertises `terminal` (and the `fs`
 * capabilities), so Kiro routes `execute_bash` through `terminal/create` and
 * Kleron gates it in-process (WS28-1 locked decision 2, see the
 * `kiro-cli-acp-integration` spec).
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
    // 'plan' applies only when the live session advertises a `plan` mode;
    // WS28-9 hides it otherwise.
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
