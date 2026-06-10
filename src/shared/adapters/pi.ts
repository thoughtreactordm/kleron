import { NO_MCP_INJECTION, type KleronAgentAdapter } from './types'

/**
 * Pi — descriptor-only template in v1. One-shot JSON transport, no Kleron MCP
 * attachment yet (per-spawn MCP flags unverified for the `pi` CLI).
 */
export const PI_ADAPTER: KleronAgentAdapter = {
  brand: 'pi',
  capabilityId: 'cli.pi',
  parser: 'pi',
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
