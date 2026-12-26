import { GATE_HOOK_TIMEOUT_S, type KleronAgentAdapter, type KleronMcpEndpoint } from './types'

/**
 * Claude Code — the reference brand. Interaction parity comes from its NATIVE
 * tools (AskUserQuestion / ExitPlanMode / TaskCreate / TaskUpdate) flowing
 * through the stream-json control protocol, so Kleron registers no parity
 * tools for it — only `kleron_report_progress` + domain tools.
 *
 * MCP attachment is ephemeral: `--mcp-config` pointing at the 0600 temp config
 * file the bridge writes for every Claude session (`endpoint.configFilePath`),
 * so the token-bearing URL stays off the world-readable argv (WS38-4). Inline
 * JSON is only the fallback for an endpoint issued without one.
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
    usesMarkerFallback: false,
    sessionFork: true,
    sessionResume: true,
    // Verified live on claude 2.1.347: `--resume <id> --model <new>` passes
    // the initialize handshake, switches models, and keeps full history.
    resumeAcrossModels: true,
    liveSteer: true,
    manualCompact: 'slash'
  },
  mcpInjection: {
    kind: 'claude-mcp-config',
    buildArgs: (endpoint: KleronMcpEndpoint): string[] => {
      if (endpoint.configFilePath) return ['--mcp-config', endpoint.configFilePath]
      const mcpServers: Record<string, { type: 'http'; url: string }> = {
        kleron: { type: 'http', url: endpoint.url }
      }
      for (const ws of endpoint.widgetServers ?? []) {
        mcpServers[ws.serverName] = { type: 'http', url: ws.url }
      }
      return ['--mcp-config', JSON.stringify({ mcpServers })]
    },
    // Blocking parity tools (kleron_ask_user, plan approval) hold their MCP
    // call open while the user responds — raise the CLI's per-tool timeout
    // well past the app-side interaction timeout (ms).
    buildEnv: (): Record<string, string> => ({ MCP_TOOL_TIMEOUT: String(4 * 60 * 60 * 1000) })
  },
  // `--settings` layers the hook over the user's own settings. A hook deny beats
  // an allow rule, so it governs even a `--allowedTools Bash` pre-approval
  // (verified on 2.1.280). On Windows the CLI also has a `PowerShell` tool;
  // matching only `Bash` let those commands skip the policy entirely.
  shellGate: {
    wire: 'pretooluse-hook',
    buildArgs: (hook): string[] => [
      '--settings',
      JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              // A Familiar run gates every tool; a delegate only its shell.
              matcher: hook.scope === 'tools' ? '*' : 'Bash|PowerShell',
              hooks: [
                {
                  type: 'command',
                  command: hook.command('pretooluse-hook'),
                  timeout: GATE_HOOK_TIMEOUT_S
                }
              ]
            }
          ]
        }
      })
    ]
  }
}
