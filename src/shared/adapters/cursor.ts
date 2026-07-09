import type { KleronAgentAdapter } from './types'

/**
 * Cursor Composer — full parity via the `agent` CLI (verified on 2026.06.04).
 *
 * MCP attachment via workspace `.cursor/mcp.json` (written at session start,
 * cleaned on stop). Multi-turn via `--resume <sessionId>`. Native plan mode
 * via `--plan`. No native interaction tools — Kleron registers
 * `kleron_ask_user` / `kleron_task_*` / `kleron_propose_plan` parity tools.
 */
export const CURSOR_ADAPTER: KleronAgentAdapter = {
  brand: 'cursor',
  capabilityId: 'cli.cursor',
  parser: 'cursor',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'native',
    multiTurn: 'resume-exec',
    permissionModes: ['auto', 'plan'],
    taskSource: 'mcp',
    usesMarkerFallback: false
  },
  mcpInjection: {
    kind: 'cursor-mcp-json',
    buildArgs: (): string[] => ['--approve-mcps'],
    buildEnv: (): Record<string, string> => ({})
  }
}
