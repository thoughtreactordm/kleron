import { spawn } from 'child_process'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'
import { settingsService } from '../../services/SettingsService'
import { AppServerRpc } from './appServerRpc'
import { CodexExecSession, codexChatSandboxArgs, type CodexSessionEntry } from './session'

type Entry = CodexSessionEntry & { rpc?: AppServerRpc }

/** Inject explicitly into AgentSessionService for compatibility tests only. */
export class CodexAppServerSession extends CodexExecSession {
  private starting = new Map<string, AbortController>()

  override stop(id: string): void {
    this.starting.get(id)?.abort()
    super.stop(id)
  }

  override stopAll(): void {
    for (const start of this.starting.values()) start.abort()
    super.stopAll()
  }

  protected override slog(event: string, id: string): void {
    // Base MCP failures may include endpoint details.
    super.slog(event, id)
  }

  override async start(opts: Parameters<CodexExecSession['start']>[0]): Promise<string> {
    const id = opts.conversationId
    // Exec's hook trust override has no proven App Server equivalent.
    if (opts.toolGate || opts.permissionHandler)
      throw new Error('Codex App Server cannot enforce this tool policy')
    if (this.starting.has(id)) throw new Error('Codex is already connecting')
    if (this.sessions.has(id)) this.stop(id)
    const start = new AbortController()
    this.starting.set(id, start)
    try {
      const terminal = await super.start(opts)
      const entry: Entry | undefined = this.sessions.get(id)
      if (!entry) throw new Error('Codex session closed')
      try {
        if (start.signal.aborted) throw new Error('Codex connection cancelled')
        const token = entry.mcpEnv?.KLERON_MCP_TOKEN
        if (settingsService.get('agents.mcp.enabled') && (!token || !entry.mcpToken))
          throw new Error('Workspace bridge unavailable. Restart Kleron.')
        const sandbox = settingsService.get('chat.codexSandbox') === true
        const policy = sandbox
          ? codexChatSandboxArgs(true) // No writable Git roots outside a guarded turn.
          : ['-c', 'sandbox_mode="danger-full-access"', '-c', 'approval_policy="never"']
        const args = ['app-server', '--listen', 'stdio://', ...policy, ...entry.mcpArgs]
        if (token && args.some((arg) => arg.includes(token)))
          throw new Error('Unsafe workspace configuration')
        const target = resolveSpawnTarget(this.command, args)
        const child = spawn(target.command, target.args, {
          cwd: entry.cwd,
          env: { ...buildAgentSpawnEnv(), KLERON_MCP_TOKEN: undefined, ...entry.mcpEnv },
          stdio: 'pipe'
        })
        entry.rpc = new AppServerRpc(child, () => {
          if (this.sessions.get(id) === entry) this.stop(id)
        })
        await entry.rpc.initialize()
        if (entry.dead) throw new Error('Codex disconnected during initialization')
        return terminal
      } catch (error) {
        if (this.sessions.get(id) === entry) this.stop(id)
        throw error
      }
    } finally {
      this.starting.delete(id)
    }
  }

  protected override onStop(entry: Entry): void {
    entry.rpc?.close()
  }

  // Never fall through to exec. Future turn dispatch must bracket each turn
  // with inherited beforeSpawn/afterTurn Git protection, never the idle lifetime.
  override sendUser(): boolean {
    return false
  }
}
