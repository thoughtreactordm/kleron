import { GATE_HOOK_TIMEOUT_S, type KleronAgentAdapter, type KleronMcpEndpoint } from './types'

/**
 * Claude Code, the reference brand. Its native interaction tools flow through the control protocol,
 * so no parity tools are registered. MCP attaches via `--mcp-config` pointing at the 0600 temp
 * file, keeping the token off world-readable argv; inline JSON is only a fallback.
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
  // `--settings` layers the hook over the user's own settings. A hook deny beats an allow rule,
  // even a `--allowedTools Bash` pre-approval (verified on 2.1.280). On Windows the matcher must
  // also cover `PowerShell`, or those commands skip the policy.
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
