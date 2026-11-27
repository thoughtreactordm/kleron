import { IN_PROCESS_SHELL_GATE, NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Antigravity (Google's Cascade agent loop, reached via a local
 * `language_server` process) — no CLI spawn, so there's no argv/env to inject
 * an MCP endpoint into (`mcpInjection` is unused, like the HTTP-agentic
 * brands). Unlike those, this brand DOES make a real external Streamable-HTTP
 * MCP connection back to Kleron: `AntigravitySession` builds that connection's
 * config as a Cascade RPC field (`customizationDiscoveryConfig.mcp.servers`)
 * rather than through spawn args, which is why `capabilities.mcp` is
 * `'streamable-http'` (a genuine external MCP client attaches) while
 * `mcpInjection` stays the no-op recipe (nothing is ever spawned to inject
 * into).
 *
 * Tool execution for everything except Kleron's own MCP tools happens
 * server-side inside Antigravity's language server (file read/write/list,
 * shell commands) — Kleron only narrates the trajectory, it does not gate or
 * dispatch those calls the way it does for CLI/HTTP-agentic brands.
 */
export const ANTIGRAVITY_ADAPTER: KleronAgentAdapter = {
  brand: 'antigravity',
  // No text stream to parse — session.ts synthesizes StreamEvents directly.
  parser: 'none',
  capabilities: {
    // Cascade: 'ask' mode was proven live to gate run_command; 'plan' is
    // deliberately left out of permissionModes below since 'ask' does NOT
    // gate write_to_file yet - see the note on toInteractionMode() in
    // session.ts. agy ACP has its own variant below, with Plan.
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'none',
    multiTurn: 'stream-session', // resumes via a persisted cascade id, not a resume-exec re-spawn
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: false
  },
  mcpInjection: NO_MCP_INJECTION,
  shellGate: IN_PROCESS_SHELL_GATE
}

/**
 * Antigravity on `agy acp` (WS40-5) where the session offers a `plan` mode:
 * Plan maps onto it (`agyConfigFor`). Probed live (WS40-7, agy 1.5.18): in
 * `plan`, every workspace edit, shell command and MCP call still asks, so it
 * reaches the user as a permission card. An ordinary request stops after
 * agy writes its own `implementation_plan.md` (in agy's data dir, not the
 * workspace) and asks for approval in prose. agy sends no ACP `plan`
 * updates, so `planFlow` stays `'none'`. Cascade keeps the adapter above.
 */
export const ANTIGRAVITY_AGY_ADAPTER: KleronAgentAdapter = {
  ...ANTIGRAVITY_ADAPTER,
  capabilities: {
    ...ANTIGRAVITY_ADAPTER.capabilities,
    permissionModes: ['default', 'auto', 'plan']
  }
}
