import {
  GATE_HOOK_TIMEOUT_S,
  type KleronAgentAdapter,
  type KleronMcpEndpoint,
  type ShellHookInvocation
} from './types'
import { codexTransport } from '../agentImages'
import { isWindows } from '../platform'

/**
 * Codex (OpenAI) — first non-Claude brand with full parity. No native
 * interaction tools, so Kleron registers the `kleron_*` parity tools; the
 * native `todo_list` stream items map to TaskCreate/TaskUpdate in the parser
 * (Phase 2).
 *
 * MCP attachment is ephemeral via `-c` TOML config overrides (verified on
 * codex-cli 0.137.0: streamable HTTP MCP is native, no experimental flag).
 * Values are TOML — string values need embedded quotes. `'default'` mode is
 * omitted from permissionModes: `codex exec` is non-interactive, so per-tool
 * CLI-side gating can't be enforced.
 */
export const CODEX_ADAPTER: KleronAgentAdapter = {
  brand: 'openai',
  capabilityId: 'cli.codex',
  parser: 'codex',
  capabilities: {
    nativeInteractionTools: false,
    mcp: 'streamable-http',
    planFlow: 'emulated',
    // App Server keeps one process and thread per chat; exec re-spawns with `resume`.
    multiTurn: codexTransport() === 'app-server' ? 'stream-session' : 'resume-exec',
    // App Server answers native approvals, so Default (ask before leaving the sandbox) is real there.
    permissionModes:
      codexTransport() === 'app-server' ? ['default', 'auto', 'plan'] : ['auto', 'plan'],
    taskSource: 'todo-list',
    usesMarkerFallback: false,
    // `codex exec resume <id>` in a new process, on the same PerTurnCliSession base as Cursor.
    sessionResume: true,
    // Verified live on codex-cli 0.177.4: App Server `thread/resume` with a new
    // `model` (and `codex exec resume -m <new>`) switches models with history intact.
    resumeAcrossModels: true,
    liveSteer: true,
    // `codex exec` has no compact or review RPC; App Server has `thread/compact/start` and `review/start`.
    ...(codexTransport() === 'app-server' && {
      manualCompact: 'native' as const,
      nativeReview: true
    })
  },
  mcpInjection: {
    kind: 'codex-config-overrides',
    // The URL carries no token: Codex sends `Authorization: Bearer` from the
    // env var (verified on 0.168.0), and `/proc/<pid>/environ` is owner-only
    // where argv is world-readable (WS38-4).
    buildArgs: (endpoint: KleronMcpEndpoint): string[] => {
      const args = [
        '-c',
        `mcp_servers.kleron.url="${endpoint.headerAuthUrl}"`,
        '-c',
        'mcp_servers.kleron.bearer_token_env_var="KLERON_MCP_TOKEN"',
        // Blocking parity tools hold their MCP call open while the user responds
        // — raise the per-tool timeout well past the app-side interaction timeout.
        '-c',
        'mcp_servers.kleron.tool_timeout_sec=14400'
      ]
      for (const ws of endpoint.widgetServers ?? []) {
        args.push(
          '-c',
          `mcp_servers.${ws.serverName}.url="${ws.headerAuthUrl}"`,
          '-c',
          `mcp_servers.${ws.serverName}.bearer_token_env_var="KLERON_MCP_TOKEN"`,
          '-c',
          `mcp_servers.${ws.serverName}.tool_timeout_sec=14400`
        )
      }
      return args
    },
    buildEnv: (endpoint: KleronMcpEndpoint): Record<string, string> => ({
      KLERON_MCP_TOKEN: endpoint.bearerToken
    })
  },
  // Codex speaks Claude's PreToolUse wire (shell calls arrive as `Bash`, writes
  // as `apply_patch`, MCP calls as `mcp__<server>__<tool>`), but a
  // `-c`-injected hook is SILENTLY skipped until it has persisted trust — so the
  // bypass flag is required (verified on 0.153.2). It also runs the user's own
  // enabled-but-untrusted hooks for that invocation. App Server ignores the
  // flag and trusts the hook by its hash instead (`adapters/codex/hookTrust.ts`).
  shellGate: {
    wire: 'pretooluse-hook',
    buildArgs: (hook): string[] => ['--dangerously-bypass-hook-trust', ...codexHookOverride(hook)]
  }
}

/**
 * Codex executes `PreToolUse` hooks via PowerShell on Windows, where a leading
 * double-quoted executable path (`"C:\..." "..."`) fails with exit code 1 unless
 * prefixed with the call operator `&`.
 */
export function codexHookCommand(hook: ShellHookInvocation): string {
  const cmd = hook.command('pretooluse-hook')
  return isWindows() && cmd.startsWith('"') ? `& ${cmd}` : cmd
}

/** The `-c` override that registers Kleron's gate as Codex's one session-flag `PreToolUse` hook. */
export function codexHookOverride(hook: ShellHookInvocation): string[] {
  return [
    '-c',
    `hooks.PreToolUse=[{matcher=${JSON.stringify(hook.scope === 'tools' ? '*' : 'Bash')},` +
      `hooks=[{type="command",command=${JSON.stringify(codexHookCommand(hook))},` +
      `timeout=${GATE_HOOK_TIMEOUT_S}}]}]`
  ]
}
