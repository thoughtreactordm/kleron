import {
  GATE_HOOK_TIMEOUT_S,
  type GateHookWire,
  type KleronAgentAdapter,
  type ShellHookInvocation
} from './types'

/**
 * Cursor reaches Kleron's MCP bridge through a Kleron-owned local plugin, not the project's
 * `.cursor/mcp.json`. Its `mcp.json` URL is `${env:KLERON_MCP_URL}`, expanded from each turn's
 * spawn env, so the file holds no token and is the same for every session.
 */
export const CURSOR_MCP_URL_ENV = 'KLERON_MCP_URL'
/** The plugin directory's name. Cursor builds the server id from it. */
export const CURSOR_MCP_PLUGIN_DIR = 'kleron-mcp'
export const CURSOR_MCP_PLUGIN_FILES: Readonly<Record<string, string>> = {
  '.cursor-plugin/plugin.json': JSON.stringify({
    name: 'kleron-mcp',
    version: '1.0.0',
    description: "Attaches Kleron's MCP bridge to the chat."
  }),
  'mcp.json': JSON.stringify({ mcpServers: { kleron: { url: `\${env:${CURSOR_MCP_URL_ENV}}` } } })
}
/**
 * The id Cursor gives the plugin's server: `plugin-<dir>-<key>`. Hooks report
 * it as `mcp_server_name` (verified on 2026.11.13).
 */
export const CURSOR_KLERON_MCP_SERVER = `plugin-${CURSOR_MCP_PLUGIN_DIR}-kleron`

/**
 * Cursor via the `agent` CLI (verified on 2026.06.04). With no native interaction tools, Kleron
 * registers the `kleron_ask_user`, `kleron_task_*` and `kleron_propose_plan` parity tools. Native
 * plan mode is `--plan`.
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
    usesMarkerFallback: false,
    // `agent --resume <id>` in a new process (verified on 2026.10.22).
    sessionResume: true,
    // No process between turns, so a steer is the next `--resume` turn, and
    // an interrupt ends the live turn's process first.
    liveSteer: true
  },
  // The session adds `--plugin-dir <the MCP plugin>`: its path is the app's, not the endpoint's.
  mcpInjection: {
    kind: 'cursor-mcp-plugin',
    buildArgs: (): string[] => ['--approve-mcps'],
    buildEnv: (endpoint): Record<string, string> => ({ [CURSOR_MCP_URL_ENV]: endpoint.url })
  },
  // A Familiar run adds `preToolUse` (every tool) and `beforeMCPExecution` (names the MCP server)
  // to the shell hook. Cursor ignores CURSOR_CONFIG_DIR for hooks.json, so the hooks ride a
  // per-spawn plugin via `--plugin-dir` (verified on 2026.09.23).
  shellGate: {
    wire: 'before-shell-hook',
    buildArgs: (hook): string[] => ['--plugin-dir', hook.hookDir],
    buildFiles: (hook): Record<string, string> => ({
      '.cursor-plugin/plugin.json': JSON.stringify({
        name: 'kleron-shell-gate',
        version: '1.0.0',
        description:
          "Routes tool calls through Kleron's gate (delegate shell policy, Familiar PolicyGate)."
      }),
      'hooks/hooks.json': JSON.stringify({ version: 1, hooks: cursorGateHooks(hook) })
    })
  }
}

function cursorGateHooks(
  hook: ShellHookInvocation
): Record<string, { command: string; timeout: number }[]> {
  const entry = (wire: GateHookWire): { command: string; timeout: number }[] => [
    { command: hook.command(wire), timeout: GATE_HOOK_TIMEOUT_S }
  ]
  const shell = { beforeShellExecution: entry('before-shell-hook') }
  if (hook.scope === 'shell') return shell
  return {
    preToolUse: entry('cursor-pre-tool-hook'),
    beforeMCPExecution: entry('before-mcp-hook'),
    ...shell
  }
}
