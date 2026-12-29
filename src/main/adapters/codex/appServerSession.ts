import { watchAccount } from './account'
import { CodexUsage, discoverModels } from './telemetry'
import { codexNativeImages, type AgentImageBlock } from '@shared/agentImages'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { evaluateAcpExecution } from '../acp/executionPolicy'
import { resolve } from 'node:path'
import { CodexActivity, record } from './activity'
import { clipToolResult, type BackgroundTask, type StreamEvent } from '@shared/streamEvents'
import { broadcast } from '../../services/windowBroadcast'
import { recordCompaction } from '../../services/StreamParserService'
import { spawn } from '../../platform/process'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveSpawnTarget } from '../../platform/executable'
import {
  recordAgentOom,
  wrapAgentSpawn,
  type AgentScopeExitHint,
  type AgentScopeHandle
} from '../../platform/agentContainment'
import { formatAgentOomMessage } from '@shared/agentMemory'
import { settingsService } from '../../services/SettingsService'
import type { SessionStopReason } from '@shared/sessionStop'
import { AppServerRpc } from './appServerRpc'
import {
  findKleronHook,
  requireTrustedKleronHook,
  trustOverride,
  verifyGateScript
} from './hookTrust'
import { codexHookCommand, codexHookOverride } from '@shared/adapters/codex'
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import {
  CodexExecSession,
  codexChatSandboxArgs,
  codexGitWritableRoots,
  type CodexSessionEntry
} from './session'

export type CodexReviewTarget =
  | { type: 'uncommittedChanges' }
  | { type: 'baseBranch'; branch: string }
  | { type: 'commit'; sha: string; title?: string }
  | { type: 'custom'; instructions: string }

/**
 * Parse a `/review [...]` composer command into a Codex App Server `ReviewTarget`.
 * Returns null for any non-review prompt.
 */
export function parseCodexReviewTarget(text: string): CodexReviewTarget | null {
  const match = /^\/review(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return null
  const args = (match[1] ?? '').trim()
  if (!args) return { type: 'uncommittedChanges' }
  const baseMatch = /^--base\s+(\S+)$/.exec(args)
  if (baseMatch) return { type: 'baseBranch', branch: baseMatch[1] }
  const commitMatch = /^--commit\s+(\S+)(?:\s+([\s\S]+))?$/.exec(args)
  if (commitMatch) {
    const title = commitMatch[2]?.trim()
    return { type: 'commit', sha: commitMatch[1], ...(title ? { title } : {}) }
  }
  return { type: 'custom', instructions: args }
}

type Turn = {
  /**
   * A context compaction in this turn: opened by `thread/compact/start` or a `contextCompaction`
   * item, then `done` once the server reports it, waiting for the next usage update to give
   * `postTokens`.
   */
  compaction?: { trigger: 'auto' | 'manual'; preTokens?: number; started?: boolean; done?: boolean }
  compacted?: boolean
  effectiveModel?: string
  requests: Set<string | number>
  pending?: { id: string | number; item: string; controller: AbortController; event?: StreamEvent }
  interactive: boolean
  activity?: CodexActivity
  id?: string
  early: Array<[string, Record<string, unknown>, boolean?]>
  segments: Map<string, string>
  hasAssistantText?: boolean
  completed: Set<string>
  stopping?: boolean
  steering?: Promise<void>
  finishing?: boolean
  /** A server-started turn (`thread/compact/start`): its id arrives on `turn/started`. */
  awaitingStart?: boolean
}
type Entry = CodexSessionEntry & {
  children?: Map<string, BackgroundTask>
  rpc?: AppServerRpc
  scope?: AgentScopeHandle | null
  lastExit?: AgentScopeExitHint
  suppressDisconnectError?: boolean
  turn?: Turn
  ready?: boolean
  usage?: CodexUsage
}

/** Interactive Codex chat over `codex app-server`; AgentSessionService picks it by `codexTransport()`. */
export class CodexAppServerSession extends CodexExecSession {
  // Diagnostics must say which transport ran the turn.
  protected override readonly logTag = 'CodexAppServerSession'
  protected override readonly usesCliParser = false
  protected override readonly attachChatShellHook = true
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

  override stop(id: string, reason: SessionStopReason): void {
    this.starting.get(id)?.abort()
    this.missing.delete(id)
    super.stop(id, reason)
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
    // Tool gates run through a trusted PreToolUse hook (`./hookTrust`). Codex has no handler route.
    if (opts.permissionHandler) throw new Error('Codex App Server cannot route permission requests')
    if (this.starting.has(id)) throw new Error('Codex is already connecting')
    const current: Entry | undefined = this.sessions.get(id)
    if (current?.turn) throw new Error('Codex is still processing this conversation')
    if (current) this.stop(id, 'superseded')
    this.missing.delete(id)
    const start = new AbortController()
    this.starting.set(id, start)
    try {
      const terminal = await super.start(opts)
      const entry: Entry | undefined = this.sessions.get(id)
      if (!entry) throw new Error('Codex session closed')
      let resuming = false
      try {
        if (start.signal.aborted) throw new Error('Codex connection cancelled')
        const token = entry.mcpEnv?.KLERON_MCP_TOKEN
        if (settingsService.get('agents.mcp.enabled') && (!token || !entry.mcpToken))
          throw new Error('Workspace bridge unavailable. Restart Kleron.')
        const sandbox = settingsService.get('chat.codexSandbox') === true
        const policy = sandbox
          ? codexChatSandboxArgs(true) // No writable Git roots outside a guarded turn.
          : ['-c', 'sandbox_mode="danger-full-access"', '-c', 'approval_policy="never"']
        const failOpen = !opts.toolGate
        let gate = entry.gateHook
        let hook = gate && {
          args: codexHookOverride(gate.invocation),
          expected: {
            command: codexHookCommand(gate.invocation),
            matcher: gate.invocation.scope === 'tools' ? '*' : 'Bash'
          }
        }
        const dropFailOpenHook = (phase: string, err: unknown): void => {
          recordDiagnostic({
            level: 'warn',
            tag: 'gate:hook-failed',
            msg: 'fail-open Codex hook trust failed; starting chat without it',
            data: { brand: 'openai', phase, error: serializeError(err) }
          })
          const closing = entry.gateHook
          entry.gateHook = undefined
          entry.gateArgs = []
          gate = undefined
          hook = undefined
          void closing?.close()
        }
        const baseArgs = ['app-server', '--listen', 'stdio://', ...policy, ...entry.mcpArgs]
        let args = hook ? [...baseArgs, ...hook.args] : [...baseArgs]
        if (token && args.some((arg) => arg.includes(token)))
          throw new Error('Unsafe workspace configuration')
        if (hook && gate) {
          try {
            await verifyGateScript(gate.scriptPath)
            // A throwaway server reads the hook's hash; the session's own starts with it trusted.
            const probe = this.connect(entry, args, () => {}, {
              role: 'codex-probe',
              gated: !failOpen
            })
            try {
              await probe.rpc.initialize()
              const found = findKleronHook(
                await probe.rpc.request('hooks/list', { cwds: [entry.cwd] }),
                hook.expected
              )
              if (!found) throw new Error("Codex did not load Kleron's policy hook")
              args = [...args, ...trustOverride(found)]
            } finally {
              probe.rpc.close()
            }
          } catch (err) {
            if (!failOpen || start.signal.aborted || entry.dead) throw err
            dropFailOpenHook('probe', err)
            args = [...baseArgs]
          }
          if (start.signal.aborted || entry.dead) throw new Error('Codex connection cancelled')
        }
        const conn = this.connect(entry, args, () => {
          if (this.sessions.get(id) === entry) this.handleUnexpectedDisconnect(entry)
        })
        entry.rpc = conn.rpc
        entry.scope = conn.scope
        await entry.rpc.initialize()
        if (entry.dead) throw new Error('Codex disconnected during initialization')
        if (hook) {
          try {
            const listed = requireTrustedKleronHook(
              await entry.rpc.request('hooks/list', { cwds: [entry.cwd] }),
              hook.expected,
              { failOpen }
            )
            if (!listed) {
              const closing = entry.gateHook
              entry.gateHook = undefined
              entry.gateArgs = []
              void closing?.close()
            }
          } catch (err) {
            if (!failOpen || start.signal.aborted || entry.dead) throw err
            dropFailOpenHook('verify', err)
          }
        }
        const account = watchAccount(entry.rpc, () => !!entry.dead)
        entry.rpc.onNotification = (method, params) => account(method, record(params))
        const codexModels = await discoverModels(entry.rpc).catch(() => {
          // Older servers can lack discovery. Keep the static picker and omit unverified effort.
          return []
        })
        const selected = codexModels.find((m) =>
          entry.model ? m.model === entry.model : m.default
        )
        if (!selected?.efforts.some((e) => e === entry.effort)) entry.effort = undefined
        const threadId = opts.resumeSessionId
        entry.usage = new CodexUsage(!!threadId)
        const ownedElsewhere = (thread: string): boolean =>
          this.sessions
            .ids()
            .some((other) => other !== id && this.sessions.get(other)?.resumeId === thread)
        let previousStatus: unknown
        if (threadId !== undefined) {
          resuming = true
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
        const actual = record(result).model
        if (typeof actual === 'string' && actual !== entry.model) {
          entry.model = actual
          if (!codexModels.find((m) => m.model === actual)?.efforts.some((e) => e === entry.effort))
            entry.effort = undefined
        }
        entry.resumeId = acknowledged
        resuming = false
        entry.ready = true
        entry.rpc.onApproval = (rpcId, method, params) => {
          const turn = entry.turn
          if (!turn || turn.finishing) return entry.rpc!.answer(rpcId, false)
          if (turn.requests.has(rpcId)) return
          turn.requests.add(rpcId)
          const data = { ...record(params), rpcId }
          if (!turn.id) {
            if (turn.early.length >= 4096) return this.stop(id, 'error-reap')
            turn.early.push([method, data, true])
          } else this.approve(entry, turn, method, data)
        }
        entry.rpc.onNotification = (method, params) => {
          const turn = entry.turn
          const data = record(params)
          if (entry.dead) return
          account(method, data)
          if (!turn || turn.finishing) return
          // Notifications may share a read with the start response.
          if (!turn.id) {
            if (turn.awaitingStart && method === 'turn/started')
              return this.adoptStarted(entry, turn, data)
            if (turn.early.length >= 4096) return this.stop(id, 'error-reap')
            turn.early.push([method, data])
          } else this.receive(entry, turn, method, data)
        }
        this.emit(entry, 'agent:started', 'Codex connected', { codexModels })
        if (entry.model && entry.model !== opts.model)
          this.emit(entry, 'agent:config', 'Codex selected model', {
            config: { model: entry.model }
          })
        if (previousStatus === 'failed' || previousStatus === 'interrupted')
          this.emit(
            entry,
            'agent:warning',
            'The previous Codex turn did not complete. Check its changes before repeating any work.'
          )
        return terminal
      } catch (error) {
        if (this.sessions.get(id) === entry) this.stop(id, 'error-reap')
        if (resuming) {
          this.missing.add(id)
          recordDiagnostic({
            level: 'warn',
            tag: 'session:start',
            msg: 'Codex thread could not be resumed',
            data: { conversationId: id, error: serializeError(error) }
          })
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

  /** One App Server child for this session's cwd, credentials and gate. No listening port. */
  private connect(
    entry: Entry,
    args: string[],
    disconnected: () => void,
    containment: { role?: string; gated?: boolean } = {}
  ): { rpc: AppServerRpc; scope: AgentScopeHandle | null } {
    const target = resolveSpawnTarget(this.command, args)
    const wrapped = wrapAgentSpawn(target, {
      role: containment.role ?? 'codex',
      sessionKey: entry.conversationId,
      gated: containment.gated ?? entry.gated
    })
    const child = spawn(wrapped.command, wrapped.args, {
      cwd: entry.cwd,
      env: {
        ...buildAgentSpawnEnv(),
        KLERON_MCP_TOKEN: undefined,
        ...entry.mcpEnv,
        ...entry.gateHook?.env
      },
      stdio: 'pipe'
    })
    child.once('exit', (code, signal) => {
      entry.lastExit = { code, signal }
    })
    return { rpc: new AppServerRpc(child, disconnected), scope: wrapped.scope }
  }

  private handleUnexpectedDisconnect(entry: Entry): void {
    const scope = entry.scope
    if (!scope) {
      this.stop(entry.conversationId, 'error-reap')
      return
    }
    const hadTurn = Boolean(entry.turn)
    entry.suppressDisconnectError = true
    this.stop(entry.conversationId, 'error-reap')
    void scope
      .inspectExit(entry.lastExit)
      .then((oom) => {
        if (oom.oomKilled) {
          recordAgentOom({
            role: 'codex',
            conversationId: entry.conversationId,
            unitName: oom.unitName,
            memoryLimitBytes: oom.memoryLimitBytes,
            memoryPeakBytes: oom.memoryPeakBytes
          })
          this.slog('oom-kill', entry.conversationId)
          this.emit(
            entry,
            'agent:error',
            formatAgentOomMessage(entry.agentLabel, oom.memoryLimitBytes, oom.memoryPeakBytes),
            {
              errorCode: 'oom-kill',
              oom: {
                memoryLimitBytes: oom.memoryLimitBytes,
                ...(oom.memoryPeakBytes !== undefined && { memoryPeakBytes: oom.memoryPeakBytes })
              }
            }
          )
        } else if (hadTurn) {
          this.emit(
            entry,
            'agent:error',
            'Codex disconnected. The outcome is uncertain. Check thread history before retrying.'
          )
        }
      })
      .catch(() => {
        // scope inspection failed: surface the standard disconnect error if a turn was in flight
        if (hadTurn) {
          this.emit(
            entry,
            'agent:error',
            'Codex disconnected. The outcome is uncertain. Check thread history before retrying.'
          )
        }
      })
  }

  private emit(
    entry: Entry,
    type: StreamEvent['type'],
    message: string,
    extra: Partial<StreamEvent> = {}
  ): void {
    broadcast('parser:event', [
      {
        type,
        message,
        agentId: entry.terminalId,
        agentLabel: entry.agentLabel,
        timestamp: Date.now(),
        sessionId: entry.resumeId,
        model: entry.turn?.effectiveModel ?? entry.model,
        ...extra
      } satisfies StreamEvent
    ])
  }

  protected override onStop(entry: Entry): void {
    if (entry.turn) this.cancelApproval(entry, entry.turn, true)
    entry.rpc?.close()
    if (entry.turn) {
      if (!entry.suppressDisconnectError) {
        this.emit(
          entry,
          'agent:error',
          'Codex disconnected. The outcome is uncertain. Check thread history before retrying.'
        )
      }
      if (!entry.turn.finishing) void this.afterTurn(entry)
    }
  }

  override sendUser(id: string, text: string, images: AgentImageBlock[] = []): boolean {
    const entry: Entry | undefined = this.sessions.get(id)
    if (images.length && entry && !codexNativeImages(entry.model, 'app-server')) return false
    const turn = this.openTurn(entry)
    if (!turn) return false
    void this.dispatch(entry!, turn, text, images)
    return true
  }

  /**
   * Compact the thread now (`thread/compact/start`). The server runs it as a turn of its own, so
   * it streams and ends like one. False when the session can't take a turn now.
   */
  compact(id: string): boolean {
    const entry: Entry | undefined = this.sessions.get(id)
    const turn = this.openTurn(entry)
    if (!turn) return false
    this.compactionStarted(entry!, turn, 'manual')
    void this.startCompaction(entry!, turn)
    return true
  }

  /** Claim the session for a new turn, or null when it can't take one. */
  private openTurn(entry: Entry | undefined): Turn | null {
    // The renderer owns queued messages. Never accept work we cannot dispatch.
    if (!entry?.ready || entry.dead || entry.turn) return null
    const turn: Turn = {
      requests: new Set(),
      interactive: entry.permissionMode === 'default',
      early: [],
      segments: new Map(),
      completed: new Set()
    }
    entry.usage?.begin()
    entry.turn = turn
    entry.idle.clear()
    return turn
  }

  private async startCompaction(entry: Entry, turn: Turn): Promise<void> {
    try {
      await this.beforeSpawn(entry)
      if (entry.dead) return await this.afterTurn(entry)
      await entry.rpc!.request('thread/compact/start', { threadId: entry.resumeId })
      if (entry.dead || turn.id) return
      // `turn/started` may share a read with the response and already be queued.
      const index = turn.early.findIndex(([method]) => method === 'turn/started')
      if (index < 0) {
        turn.awaitingStart = true
        return
      }
      const [[, data]] = turn.early.splice(index, 1)
      this.adoptStarted(entry, turn, data)
    } catch {
      // The request may have reached the server. Close through the uncertain outcome path.
      if (!entry.dead) this.stop(entry.conversationId, 'error-reap')
    }
  }

  /** Take a server-started turn's id from its `turn/started` notification. */
  private adoptStarted(entry: Entry, turn: Turn, data: Record<string, unknown>): void {
    turn.awaitingStart = false
    const { id } = record(data.turn)
    if (typeof id !== 'string' || !id.trim()) return this.stop(entry.conversationId, 'error-reap')
    this.adopt(entry, turn, id)
  }

  private async dispatch(
    entry: Entry,
    turn: Turn,
    text: string,
    images: AgentImageBlock[]
  ): Promise<void> {
    try {
      await this.beforeSpawn(entry)
      if (entry.dead) return await this.afterTurn(entry)
      const reviewTarget = images.length === 0 ? parseCodexReviewTarget(text) : null
      const result = reviewTarget
        ? await entry.rpc!.request('review/start', {
            threadId: entry.resumeId,
            target: reviewTarget,
            delivery: 'inline'
          })
        : await entry.rpc!.request('turn/start', {
            threadId: entry.resumeId,
            approvalPolicy: turn.interactive ? 'on-request' : 'never',
            // Per turn: Default mode is only truthful inside the sandbox (`wantsSandbox`).
            sandboxPolicy: entry.sandboxed
              ? {
                  type: 'workspaceWrite',
                  writableRoots: [...codexGitWritableRoots(entry.cwd), ...this.siblingDirs(entry)],
                  networkAccess: false
                }
              : { type: 'dangerFullAccess' },
            cwd: entry.cwd,
            model: entry.model,
            effort: entry.effort,
            input: [
              { type: 'text', text: this.withModeSteer(entry, text) },
              ...images.map(({ source }) => ({
                type: 'image',
                url: `data:${source.media_type};base64,${source.data}`
              }))
            ]
          })
      if (entry.dead) return
      const { id, status } = record(record(result).turn)
      if (typeof id !== 'string' || !id.trim()) throw new Error('Missing turn ID')
      const done = status === 'completed' || status === 'failed' || status === 'interrupted'
      this.adopt(entry, turn, id, done ? record(result) : undefined)
    } catch {
      // Dispatch may have reached the server. Close through the uncertain outcome path.
      if (!entry.dead) this.stop(entry.conversationId, 'error-reap')
    }
  }

  /**
   * The turn has its id: start tracking it and replay what arrived before.
   * `completed` is the start response of a turn that already ended.
   */
  private adopt(entry: Entry, turn: Turn, id: string, completed?: Record<string, unknown>): void {
    turn.id = id
    turn.activity = new CodexActivity(
      [entry.conversationId, entry.resumeId!, id],
      (entry.children ??= new Map()),
      (type, message, extra) => this.emit(entry, type, message, extra)
    )
    this.emit(entry, 'turn:start', 'Turn started (Codex)')
    for (const [method, data, approval] of turn.early) {
      if (approval) this.approve(entry, turn, method, data)
      else this.receive(entry, turn, method, data)
    }
    turn.early = []
    if (completed) this.receive(entry, turn, 'turn/completed', completed)
    if (turn.stopping && !turn.finishing) this.sendInterrupt(entry, turn)
  }

  /**
   * Default mode asks before Codex leaves its sandbox, so it always runs
   * sandboxed: with full access, `on-request` never asks. Auto follows the setting.
   */
  protected override wantsSandbox(entry: Entry): boolean {
    return entry.permissionMode === 'default' || super.wantsSandbox(entry)
  }

  pendingPermission(id: string): StreamEvent | undefined {
    const entry: Entry | undefined = this.sessions.get(id)
    return entry?.turn?.pending?.event
  }

  private cancelApproval(entry: Entry, turn: Turn, resolved = false): void {
    const pending = turn.pending
    if (!pending) return
    turn.pending = undefined
    pending.controller.abort()
    if (!resolved) entry.rpc!.answer(pending.id, false)
  }

  private approve(entry: Entry, turn: Turn, method: string, data: Record<string, unknown>): void {
    const id = data.rpcId as string | number
    const item = data.itemId
    const decline = (): void => entry.rpc!.answer(id, false)
    if (
      !turn.interactive ||
      turn.stopping ||
      turn.finishing ||
      turn.pending ||
      data.threadId !== entry.resumeId ||
      data.turnId !== turn.id ||
      typeof item !== 'string' ||
      !item.trim() ||
      turn.completed.has(item) ||
      (data.availableDecisions != null &&
        (!Array.isArray(data.availableDecisions) || !data.availableDecisions.includes('accept'))) ||
      (data.environmentId != null && data.environmentId !== 'local') ||
      data.grantRoot != null ||
      data.additionalPermissions != null ||
      data.networkApprovalContext != null
    )
      return decline()
    const roots = [entry.cwd, ...this.siblingDirs(entry)]
    let toolInput: Record<string, unknown>
    const shell = method === 'item/commandExecution/requestApproval'
    if (shell) {
      const { command, cwd } = data
      if (
        typeof command !== 'string' ||
        !command.trim() ||
        typeof cwd !== 'string' ||
        !evaluateAcpExecution({ kind: 'shell', command, cwd }, roots, 'Codex').allow
      )
        return decline()
      toolInput = { command, cwd }
    } else {
      const changes = turn.activity?.fileChanges(item)
      if (!Array.isArray(changes) || !changes.length) return decline()
      for (const change of changes) {
        const { path, kind } = record(change)
        if (
          typeof path !== 'string' ||
          !path ||
          record(kind).movePath != null ||
          !evaluateAcpExecution({ kind: 'write', path: resolve(entry.cwd, path) }, roots, 'Codex')
            .allow
        )
          return decline()
      }
      toolInput = { changes }
    }
    const controller = new AbortController()
    const pending: NonNullable<Turn['pending']> = { id, item, controller }
    turn.pending = pending
    const settle = (allow: boolean): void => {
      if (turn.pending !== pending) return
      turn.pending = undefined
      entry.rpc!.answer(id, allow)
    }
    void requestKleronDecision({
      conversationId: entry.conversationId,
      nativeApproval: true,
      signal: controller.signal,
      request: {
        toolName: shell ? 'CodexCommand' : 'CodexFileChange',
        toolInput,
        toolUseId: item,
        message: 'Codex requests approval',
        description: 'Allow this operation outside the sandbox once?',
        options: [
          { optionId: 'accept', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'decline', kind: 'reject_once', name: 'Deny' }
        ]
      },
      emit: (event) => {
        pending.event = {
          ...event,
          agentId: entry.terminalId,
          agentLabel: entry.agentLabel,
          timestamp: Date.now()
        }
        broadcast('parser:event', [pending.event])
      }
    }).then(
      (decision) => settle(decision.behavior === 'allow' && decision.optionId === 'accept'),
      () => settle(false)
    )
  }

  private receive(entry: Entry, turn: Turn, method: string, data: Record<string, unknown>): void {
    if (turn.finishing) return
    if (
      method === 'serverRequest/resolved' &&
      data.threadId === entry.resumeId &&
      turn.pending &&
      data.requestId === turn.pending.id
    )
      return this.cancelApproval(entry, turn, true)
    if (data.threadId !== entry.resumeId) {
      const child = typeof data.threadId === 'string' && entry.children?.get(data.threadId)
      const item = record(data.item)
      if (
        child &&
        !child.finishedAt &&
        method === 'item/completed' &&
        item.type === 'agentMessage' &&
        typeof item.text === 'string' &&
        typeof data.turnId === 'string' &&
        typeof item.id === 'string'
      ) {
        this.emit(entry, 'agent:task-updated', child.label, {
          backgroundTask: { ...child },
          subagentStep: {
            kind: 'text',
            timestamp: Date.now(),
            text: clipToolResult(item.text).content,
            callId: JSON.stringify([child.id, data.turnId, item.id])
          }
        })
      }
      return
    }
    const final = record(data.turn)
    const id = method === 'turn/completed' ? final.id : data.turnId
    if (id !== turn.id && !(method === 'warning' && id == null)) return
    if (method === 'thread/compacted') return this.compacted(entry, turn)
    if (method === 'thread/tokenUsage/updated') {
      const usage = entry.usage?.update(data.tokenUsage)
      // A finished compaction's first usage update is its post-compaction size.
      if (turn.compaction?.done) this.compactionCompleted(entry, turn, usage?.contextUsedTokens)
      if (usage) this.emit(entry, 'agent:usage', 'Codex usage', usage)
      return
    }
    if (method === 'turn/plan/updated' && Array.isArray(data.plan)) {
      const plan = data.plan.map((step) => record(step))
      if (plan.every((step) => typeof step.step === 'string' && step.step.trim()))
        this.emit(entry, 'agent:tool-use', 'Plan progress', {
          toolName: 'update_plan',
          toolInput: { plan }
        })
      return
    }
    if (method === 'item/started') {
      const item = record(data.item)
      if (item.type === 'contextCompaction') this.compactionStarted(entry, turn, 'auto')
      if (typeof item.id === 'string' && !turn.completed.has(item.id))
        turn.activity?.item(item, false)
      return
    }
    turn.activity?.update(method, data)
    if (method === 'warning' || (method === 'error' && data.willRetry === true)) {
      const message = data.message ?? record(data.error).message
      this.emit(
        entry,
        'agent:warning',
        typeof message === 'string' ? message : 'Codex is retrying.'
      )
    } else if (method === 'model/rerouted' && typeof data.toModel === 'string') {
      turn.effectiveModel = data.toModel
      this.emit(entry, 'agent:config', 'Codex changed model', {
        model: data.toModel,
        config: { model: data.toModel }
      })
    } else if (method === 'turn/completed' && typeof final.status === 'string') {
      if (Array.isArray(final.items))
        for (const item of final.items) this.snapshot(entry, turn, record(item))
      void this.finish(entry, turn, final.status)
    } else if (method === 'item/completed') this.snapshot(entry, turn, record(data.item))
    else if (
      typeof data.itemId === 'string' &&
      typeof data.delta === 'string' &&
      !turn.completed.has(data.itemId)
    ) {
      if (method === 'item/plan/delta') {
        const first = !turn.segments.has(JSON.stringify([turn.id, data.itemId, undefined]))
        this.segment(
          entry,
          turn,
          data.itemId,
          (first ? 'Draft plan (advisory)\n\n' : '') + data.delta,
          false
        )
      }
      if (method === 'item/agentMessage/delta')
        this.segment(entry, turn, data.itemId, data.delta, false)
      if (method === 'item/reasoning/summaryTextDelta' && typeof data.summaryIndex === 'number')
        this.segment(entry, turn, data.itemId, data.delta, false, data.summaryIndex)
    }
  }

  /**
   * Open a compaction on the shared `agent:compaction` contract: the HUD shows it running and the
   * usage store stops inferring one.
   */
  private compactionStarted(entry: Entry, turn: Turn, trigger: 'auto' | 'manual'): void {
    if (turn.compaction?.started) return
    const preTokens = entry.usage?.contextTokens
    turn.compaction = {
      trigger: turn.compaction?.trigger ?? trigger,
      started: true,
      ...(preTokens != null && { preTokens })
    }
    this.compactionEvent(entry, 'Compacting context…', { compactionPhase: 'started' })
  }

  /** The server compacted the thread; `completed` waits for the size after it. */
  private compacted(entry: Entry, turn: Turn): void {
    if (turn.compacted) return
    turn.compacted = true
    if (!turn.compaction?.started) this.compactionStarted(entry, turn, 'auto')
    turn.compaction!.done = true
  }

  /** Close the turn's compaction once: one divider and one count. */
  private compactionCompleted(entry: Entry, turn: Turn, postTokens?: number): void {
    const compaction = turn.compaction
    if (!compaction?.done) return
    turn.compaction = undefined
    const { trigger, preTokens } = compaction
    this.compactionEvent(entry, `Context compacted (${trigger})`, {
      compactionPhase: 'completed',
      compactionTrigger: trigger,
      ...(preTokens != null && { compactionPreTokens: preTokens }),
      ...(postTokens != null && { compactionPostTokens: postTokens })
    })
  }

  /** The turn ended with a compaction open: close it, or fail it if the server never reported it. */
  private settleCompaction(entry: Entry, turn: Turn, status: string): void {
    const compaction = turn.compaction
    if (!compaction?.started) return
    if (compaction.done) return this.compactionCompleted(entry, turn)
    turn.compaction = undefined
    const error = status === 'completed' ? 'Codex did not report a compaction' : status
    this.compactionEvent(entry, `Context compaction failed: ${error}`, {
      compactionPhase: 'failed',
      compactionError: error
    })
  }

  private compactionEvent(entry: Entry, message: string, extra: Partial<StreamEvent>): void {
    // This transport bypasses StreamParserService, so it records its own phases.
    recordCompaction(entry.terminalId, this.brand, {
      type: 'agent:compaction',
      message,
      agentId: entry.terminalId,
      timestamp: Date.now(),
      ...extra
    })
    this.emit(entry, 'agent:compaction', message, extra)
  }

  private snapshot(entry: Entry, turn: Turn, item: Record<string, unknown>): void {
    const id = item.id
    if (typeof id !== 'string' || turn.completed.has(id)) return
    if (turn.pending?.item === id) this.cancelApproval(entry, turn, true)
    if (item.type === 'contextCompaction') {
      this.compacted(entry, turn)
    } else if (item.type === 'plan' && typeof item.text === 'string')
      this.segment(entry, turn, id, 'Draft plan (advisory)\n\n' + item.text, true)
    else if (item.type === 'agentMessage' && typeof item.text === 'string')
      this.segment(entry, turn, id, item.text, true)
    else if (
      item.type === 'exitedReviewMode' &&
      typeof item.review === 'string' &&
      item.review.trim() &&
      !turn.hasAssistantText
    )
      this.segment(entry, turn, id, item.review, true)
    else if (item.type === 'reasoning' && Array.isArray(item.summary)) {
      item.summary.forEach((text, index) => {
        if (typeof text === 'string') this.segment(entry, turn, id, text, true, index)
      })
    } else turn.activity?.item(item, true)
    turn.completed.add(id)
  }

  private segment(
    entry: Entry,
    turn: Turn,
    id: string,
    text: string,
    snapshot: boolean,
    index?: number
  ): void {
    const segmentId = JSON.stringify([turn.id, id, index])
    const prior = turn.segments.get(segmentId) ?? ''
    const replaceSegment = snapshot && !text.startsWith(prior)
    const content = snapshot && !replaceSegment ? text.slice(prior.length) : text
    if (!content && !replaceSegment) return
    turn.segments.set(segmentId, snapshot ? text : prior + text)
    if (index === undefined) turn.hasAssistantText = true
    this.emit(entry, index === undefined ? 'agent:reasoning' : 'agent:thinking', content, {
      content,
      segmentId,
      replaceSegment
    })
  }

  steer(id: string, text: string, rejected?: () => void): boolean {
    const entry: Entry | undefined = this.sessions.get(id)
    const turn = entry?.turn
    if (!entry?.rpc || entry.dead || !turn?.id || turn.finishing || turn.stopping || turn.steering)
      return false
    turn.steering = entry.rpc
      .request('turn/steer', {
        threadId: entry.resumeId,
        expectedTurnId: turn.id,
        input: [{ type: 'text', text }]
      })
      .then((result) => {
        if (record(result).turnId !== turn.id) throw new Error('Unexpected Codex turn')
      })
      .catch(() => {
        if (entry.dead) return // Disconnect already reports an uncertain outcome.
        if (rejected) rejected()
        else
          this.emit(
            entry,
            'agent:warning',
            'Codex rejected this instruction. Send it again: ' + text
          )
      })
      .finally(() => {
        turn.steering = undefined
      })
    return true
  }

  override interrupt(id: string): void {
    const entry: Entry | undefined = this.sessions.get(id)
    const turn = entry?.turn
    if (!entry || entry.dead || !turn || turn.stopping || turn.finishing) return
    turn.stopping = true
    this.cancelApproval(entry, turn)
    if (turn.id) this.sendInterrupt(entry, turn)
  }

  private sendInterrupt(entry: Entry, turn: Turn): void {
    void entry
      .rpc!.request('turn/interrupt', { threadId: entry.resumeId, turnId: turn.id })
      .catch(() => {
        if (entry.dead || turn.finishing) return
        turn.stopping = false
        this.emit(entry, 'agent:warning', 'Codex could not stop this turn. Try Stop again.')
      })
  }

  private async finish(entry: Entry, turn: Turn, status: string): Promise<void> {
    if (turn.finishing) return
    turn.finishing = true
    this.settleCompaction(entry, turn, status)
    this.cancelApproval(entry, turn)
    if (turn.steering) await turn.steering
    await this.afterTurn(entry)
    if (entry.dead) return
    turn.activity?.finish()
    const filesChanged = Array.from(turn.activity?.files.values() ?? [])
    if (filesChanged.length) {
      const agentId = entry.terminalId
      broadcast('parser:handoff', {
        agentId,
        agentLabel: entry.agentLabel,
        completedAt: Date.now(),
        filesChanged,
        decisions: [],
        warnings: [],
        cost: {
          agentId,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          cacheCreateTokens: 0,
          cacheReadTokens: 0
        }
      })
      this.emit(entry, 'agent:handoff', 'Handoff: ' + filesChanged.length + ' file(s)')
    }
    entry.turn = undefined
    entry.idle.reset()
    if (status === 'completed' || status === 'interrupted')
      this.emit(entry, 'turn:end', status === 'completed' ? 'Turn finished' : 'interrupted')
    else this.emit(entry, 'agent:error', 'Codex turn failed. Check thread history before retrying.')
  }
}
