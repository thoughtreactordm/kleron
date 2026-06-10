import { NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Cursor Composer — descriptor-only template in v1. One-shot transport, no
 * Kleron MCP attachment yet (the `agent` CLI's per-spawn MCP story is
 * unverified — per project policy, flags are confirmed per-brand before
 * implementing).
 */
export const CURSOR_ADAPTER: KleronAgentAdapter = {
  brand: 'cursor',
  capabilityId: 'cli.cursor',
  parser: 'cursor',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none',
    multiTurn: 'none',
    permissionModes: [],
    taskSource: 'none',
    usesMarkerFallback: false
  },
  mcpInjection: NO_MCP_INJECTION
}
