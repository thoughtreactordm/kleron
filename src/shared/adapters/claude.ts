import type { KleronAgentAdapter, KleronMcpEndpoint } from './types'

/**
 * Claude Code — the reference brand. Interaction parity comes from its NATIVE
 * tools (AskUserQuestion / ExitPlanMode / TaskCreate / TaskUpdate) flowing
 * through the stream-json control protocol, so Kleron registers no parity
 * tools for it — only `kleron_report_progress` + domain tools.
 *
 * MCP attachment is ephemeral: `--mcp-config` with inline JSON for argv-array
 * spawns (stream sessions), or a temp config file for shell-quoted one-shot
 * spawns (`endpoint.configFilePath`).
 */
export const CLAUDE_ADAPTER: KleronAgentAdapter = {
  brand: 'claude',
  capabilityId: 'cli.claude',
  parser: 'claude',
  capabilities: {
    nativeInteractionTools: true,
    mcp: 'streamable-http',
    planFlow: 'native',
    multiTurn: 'stream-session',
    permissionModes: ['default', 'auto', 'plan'],
    taskSource: 'native-task-tools',
    usesMarkerFallback: false
  },
  mcpInjection: {
    kind: 'claude-mcp-config',
    buildArgs: (endpoint: KleronMcpEndpoint): string[] => [
      '--mcp-config',
      endpoint.configFilePath ??
        JSON.stringify({ mcpServers: { kleron: { type: 'http', url: endpoint.url } } })
    ]
  }
}
