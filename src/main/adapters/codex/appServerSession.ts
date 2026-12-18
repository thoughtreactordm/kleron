import type { StreamEvent } from '@shared/streamEvents'
import { broadcast } from '../../services/windowBroadcast'
import { spawn } from 'child_process'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'
import { settingsService } from '../../services/SettingsService'
import { AppServerRpc } from './appServerRpc'
import { CodexExecSession, codexChatSandboxArgs, type CodexSessionEntry } from './session'

type Turn = { id?: string; early: Map<string, string>; finishing?: boolean }
type Entry = CodexSessionEntry & { rpc?: AppServerRpc; turn?: Turn; ready?: boolean }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** Inject explicitly into AgentSessionService for compatibility tests only. */
export class CodexAppServerSession extends CodexExecSession {
  protected override readonly usesCliParser = false
  private missing = new Set<string>()

  override lostResume(id: string): boolean {
    return this.missing.has(id)
  }

  override getSessionId(id: string): string | undefined {
    const entry: Entry | undefined = this.sessions.get(id)
    return entry?.ready ? entry.resumeId : undefined
  }

  override isAlive(id: string): boolean {
    return !this.starting.has(id) && super.isAlive(id)
  }

  private starting = new Map<string, AbortController>()

  override stop(id: string): void {
    this.starting.get(id)?.abort()
    this.missing.delete(id)
    super.stop(id)
  }

  override stopAll(): void {
    for (const start of this.starting.values()) start.abort()
    this.missing.clear()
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
    const current: Entry | undefined = this.sessions.get(id)
    if (current?.turn) throw new Error('Codex is still processing this conversation')
    if (current) this.stop(id)
    this.missing.delete(id)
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
        const threadId = opts.resumeSessionId
        const ownedElsewhere = (thread: string): boolean =>
          this.sessions
            .ids()
            .some((other) => other !== id && this.sessions.get(other)?.resumeId === thread)
        let previousStatus: unknown
        if (threadId !== undefined) {
          if (!threadId.trim() || ownedElsewhere(threadId))
            throw new Error('Invalid or busy thread')
          const history = record(
            record(await entry.rpc.request('thread/read', { threadId, includeTurns: true })).thread
          )
          if (history.id !== threadId || !Array.isArray(history.turns))
            throw new Error('Missing Codex history')
          const last = record(history.turns.at(-1))
          previousStatus = last.status
          if (last.status === 'inProgress') throw new Error('Codex turn still active')
        }
        const result = await entry.rpc.request(threadId ? 'thread/resume' : 'thread/start', {
          threadId,
          cwd: entry.cwd,
          model: entry.model,
          config: entry.effort ? { model_reasoning_effort: entry.effort } : undefined,
          sandbox: sandbox ? 'workspace-write' : 'danger-full-access',
          approvalPolicy: 'never'
        })
        const acknowledged = record(record(result).thread).id
        if (
          entry.dead ||
          typeof acknowledged !== 'string' ||
          !acknowledged.trim() ||
          ownedElsewhere(acknowledged) ||
          (threadId && threadId !== acknowledged)
        )
          throw new Error('Invalid Codex thread. Reconnect or start a new chat.')
        entry.resumeId = acknowledged
        entry.ready = true
        entry.rpc.onNotification = (method, params) => {
          const turn = entry.turn
          const data = record(params)
          if (!turn || entry.dead || method !== 'turn/completed' || data.threadId !== acknowledged)
            return
          const { id, status } = record(data.turn)
          if (typeof id !== 'string' || typeof status !== 'string') return
          // A response and its completion can arrive in the same stdout chunk.
          if (!turn.id) {
            if (turn.early.size >= 32) return this.stop(entry.conversationId)
            turn.early.set(id, status)
          } else if (turn.id === id) void this.finish(entry, turn, status)
        }
        this.emit(entry, 'agent:started', 'Codex connected')
        if (previousStatus === 'failed' || previousStatus === 'interrupted')
          this.emit(
            entry,
            'agent:warning',
            'The previous Codex turn did not complete. Check its changes before repeating any work.'
          )
        return terminal
      } catch (error) {
        if (this.sessions.get(id) === entry) this.stop(id)
        if (opts.resumeSessionId !== undefined) {
          this.missing.add(id)
          throw new Error(
            'Cannot verify Codex history. Check the thread before retrying or start a new chat.'
          )
        }
        throw error
      }
    } finally {
      this.starting.delete(id)
    }
  }

  private emit(entry: Entry, type: StreamEvent['type'], message: string): void {
    broadcast('parser:event', [
      {
        type,
        message,
        agentId: entry.terminalId,
        agentLabel: entry.agentLabel,
        timestamp: Date.now(),
        sessionId: entry.resumeId,
        model: entry.model
      } satisfies StreamEvent
    ])
  }

  protected override onStop(entry: Entry): void {
    entry.rpc?.close()
    if (entry.turn) {
      this.emit(
        entry,
        'agent:error',
        'Codex disconnected. The outcome is uncertain. Check thread history before retrying.'
      )
      if (!entry.turn.finishing) void this.afterTurn(entry)
    }
  }

  override sendUser(id: string, text: string, images?: unknown[]): boolean {
    const entry: Entry | undefined = this.sessions.get(id)
    // The renderer owns queued messages. Never accept work we cannot dispatch.
    if (!entry?.ready || entry.dead || entry.turn || images?.length) return false
    const turn: Turn = { early: new Map() }
    entry.turn = turn
    entry.idle.clear()
    void this.dispatch(entry, turn, text)
    return true
  }

  private async dispatch(entry: Entry, turn: Turn, text: string): Promise<void> {
    try {
      await this.beforeSpawn(entry)
      if (entry.dead) return await this.afterTurn(entry)
      const result = await entry.rpc!.request('turn/start', {
        threadId: entry.resumeId,
        cwd: entry.cwd,
        model: entry.model,
        effort: entry.effort,
        input: [{ type: 'text', text: this.withModeSteer(entry, text) }]
      })
      if (entry.dead) return
      const { id, status } = record(record(result).turn)
      if (typeof id !== 'string' || !id.trim()) throw new Error('Missing turn ID')
      turn.id = id
      this.emit(entry, 'turn:start', 'Turn started (Codex)')
      const completed = turn.early.get(id)
      turn.early.clear()
      if (completed) await this.finish(entry, turn, completed)
      else if (status === 'completed' || status === 'failed' || status === 'interrupted')
        await this.finish(entry, turn, status)
    } catch {
      // Dispatch may have reached the server. Close through the uncertain outcome path.
      if (!entry.dead) this.stop(entry.conversationId)
    }
  }

  private async finish(entry: Entry, turn: Turn, status: string): Promise<void> {
    if (turn.finishing) return
    turn.finishing = true
    await this.afterTurn(entry)
    if (entry.dead) return
    entry.turn = undefined
    entry.idle.reset()
    if (status === 'completed' || status === 'interrupted')
      this.emit(entry, 'turn:end', status === 'completed' ? 'Turn finished' : 'Turn interrupted')
    else this.emit(entry, 'agent:error', 'Codex turn failed. Check thread history before retrying.')
  }
}
