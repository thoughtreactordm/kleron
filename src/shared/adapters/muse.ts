import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Muse — driven over ACP (`muse acp`, one persistent process per
 * conversation, probed against Muse 1.4.28). ACP is JSON-RPC, so there is no
 * text stream to parse: `src/main/adapters/muse/` synthesizes StreamEvents
 * directly on the shared ACP session.
 *
 * The Kleron MCP endpoint is attached as an ACP `mcpServers` entry on
 * `session/new` (Muse advertises HTTP MCP), not through spawn argv/env, which
 * is why `mcpInjection` is the no-op recipe while `capabilities.mcp` stays
 * `'streamable-http'`.
 *
 * Muse runs its own file and shell tools and asks through ACP permission
 * requests, so its shell is gated in-process like Antigravity's. Plan mode is
 * Kleron's emulated prompt discipline: Muse's ACP modes are approval modes
 * (`onRequest`, `allowAll`, …), with no plan mode of their own.
 *
 * WS31-19: Muse's ACP adapter ignores the declared `mcpServers` on `session/new`.
 * The `bindAcpSessionMcp` + `KleronMcpService` tripwire remains wired in `session.ts`
 * to detect a future Muse release that begins dialing `mcpServers`.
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
