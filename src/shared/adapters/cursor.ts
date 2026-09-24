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
  },
  // Cursor reads hooks.json only from home/project/enterprise paths — not
  // CURSOR_CONFIG_DIR — so the per-spawn route is a Kleron-owned local plugin
  // (`--plugin-dir`), whose `hooks/hooks.json` it loads (verified on 2026.09.23).
  shellGate: {
    wire: 'before-shell-hook',
    buildArgs: (hook): string[] => ['--plugin-dir', hook.hookDir],
    buildFiles: (hook): Record<string, string> => ({
      '.cursor-plugin/plugin.json': JSON.stringify({
        name: 'kleron-shell-gate',
        version: '1.0.0',
        description: "Routes shell commands through Kleron's delegate command policy."
      }),
      'hooks/hooks.json': JSON.stringify({
        version: 1,
        hooks: { beforeShellExecution: [{ command: hook.command }] }
      })
    })
  }
}
