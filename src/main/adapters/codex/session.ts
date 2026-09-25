// CodexExecSession — multi-turn Codex chat over `codex exec` / `codex exec
// resume`. Unlike Claude's persistent bidirectional stream, Codex has NO live
// process between turns: turn 1 spawns `codex exec --json … -` and captures the
// thread id from `thread.started`; later turns spawn `codex exec resume
// <threadId> …`. The thread id is the resume anchor (Codex's `claudeSessionId`
// analogue) and persists in-memory for the session's lifetime.
//
// The session presents the SAME surface as ClaudeStreamSessionService so the
// AgentSessionService facade can route to either transparently. The parser is
// attached ONCE at the stable `stream:<convId>` terminal id and fed across
// every turn's process — it emits turn:start/turn:end per turn (never a
// per-turn agent:complete) so the renderer's stream-session pipeline renders
// Codex turns identically to Claude's.

import { spawn, type ChildProcess } from 'child_process'
import { streamParserService } from '../../services/StreamParserService'
import { settingsService } from '../../services/SettingsService'
import { resolveLoginShellPATH } from '../../services/shells'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { resolveSpawnTarget } from '../../platform/executable'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpService } from '../../services/KleronMcpService'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import { getAdapter } from '../../../shared/adapters'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'

const CODEX_COMMAND = process.platform === 'win32' ? 'codex.cmd' : 'codex'

interface CodexSessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** Resume anchor, captured from `thread.started` on the first turn. */
  threadId: string | undefined
  /** The in-flight turn process, or null between turns. */
  proc: ChildProcess | null
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Kleron MCP bridge token (revoked on stop) + per-spawn injection. */
  mcpToken: string | undefined
  mcpArgs: string[]
  mcpEnv: Record<string, string> | undefined
}

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[CodexExecSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

function makeTerminalId(conversationId: string): string {
  return `stream:${conversationId}`
}

function buildEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = env.COLORTERM || 'truecolor'
  if (process.platform !== 'win32') {
    const loginPATH = resolveLoginShellPATH()
    env.PATH =
      loginPATH || env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  }
  return env
}

export class CodexExecSession {
  private sessions = new Map<string, CodexSessionEntry>()

  /**
   * Register a Codex session and attach its parser. No process is spawned —
   * `codex exec` runs per turn (see sendUser). Returns the stable terminal id.
   */
  async start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string> {
    const { conversationId, model, effort, resumeSessionId } = opts
    const cwd = resolveAgentCwd(opts.cwd)
    const terminalId = makeTerminalId(conversationId)

    const existing = this.sessions.get(conversationId)
    if (existing) this.stop(conversationId)

    // Kleron MCP bridge — issued once for the session, reused on every turn's
    // spawn, revoked on stop. Best-effort: a bridge failure must never block
    // the chat session itself.
    let mcpToken: string | undefined
    let mcpArgs: string[] = []
    let mcpEnv: Record<string, string> | undefined
    if (settingsService.get('agents.mcp.enabled')) {
      try {
        const adapter = getAdapter('openai')
        const endpoint = await kleronMcpService.issueSession({
          conversationId,
          brand: 'openai',
          agentLabel: opts.agentLabel ?? 'codex',
          transport: 'stream-session',
          terminalId
        })
        mcpToken = endpoint.sessionToken
        mcpArgs = adapter.mcpInjection.buildArgs(endpoint)
        mcpEnv = adapter.mcpInjection.buildEnv?.(endpoint)
      } catch (err) {
        slog('mcp-inject-failed', conversationId, { error: String(err) })
      }
    }

    streamParserService.attach(
      terminalId,
      opts.agentLabel ?? 'Codex',
      'openai',
      'stream-session',
      model
    )

    const entry: CodexSessionEntry = {
      conversationId,
      terminalId,
      cwd,
      model,
      effort,
      agentLabel: opts.agentLabel ?? 'Codex',
      // Reattaching to a dead session (idle timeout / app restart): seed the
      // thread id so the first turn resumes the prior Codex conversation.
      threadId: resumeSessionId,
      proc: null,
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      mcpToken,
      mcpArgs,
      mcpEnv
    }
    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    slog('start', conversationId, { terminalId, model, effort, mcp: !!mcpToken })
    return terminalId
  }

  /** Spawn one Codex turn — `exec` for the first, `exec resume <threadId>` after. */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.proc) {
      // A turn is already running — Codex can't accept a second concurrent
      // prompt on the same thread. The renderer guards against this, but fail
      // loud rather than silently spawn a racing process.
      slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }

    const args = this.buildTurnArgs(entry)
    slog('spawn-turn', conversationId, {
      resume: !!entry.threadId,
      threadId: entry.threadId,
      promptLength: text.length
    })

    const target = resolveSpawnTarget(CODEX_COMMAND, args)
    const proc = spawn(target.command, target.args, {
      cwd: entry.cwd,
      env: { ...buildEnv(), ...entry.mcpEnv },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    entry.proc = proc

    // Codex reads the prompt from stdin when `-` is the prompt arg.
    proc.stdin?.write(text, 'utf-8')
    proc.stdin?.end()

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      broadcast('terminal:data', { id: entry.terminalId, data })
      streamParserService.feed(entry.terminalId, data)
      this.captureThreadId(entry, data)
      this.resetIdleTimer(conversationId)
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      broadcast('terminal:data', { id: entry.terminalId, data })
      streamParserService.feedStderr(entry.terminalId, data)
    })

    proc.on('error', (err) => {
      slog('spawn-error', conversationId, { error: err.message })
      entry.proc = null
    })

    // The turn process exits between turns; the SESSION stays alive (parser
    // attached, thread id retained) so the next sendUser can `resume`. Flush
    // the parser buffer and ensure the turn bubble is completed — the process
    // may exit without emitting turn.completed (crash, API error, missing
    // trailing newline on the last JSONL line).
    proc.on('close', () => {
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.completeStaleTurn(entry.terminalId)
        entry.proc = null
        this.resetIdleTimer(conversationId)
      }
    })

    this.resetIdleTimer(conversationId)
    return true
  }

  /** Build argv for one turn. Options precede the positional SESSION_ID / `-`. */
  private buildTurnArgs(entry: CodexSessionEntry): string[] {
    const args = ['exec']
    if (entry.threadId) args.push('resume')
    args.push('--json', '--dangerously-bypass-approvals-and-sandbox')
    if (entry.model) args.push('-m', entry.model)
    if (entry.effort) args.push('-c', `model_reasoning_effort="${entry.effort}"`)
    args.push(...entry.mcpArgs)
    if (entry.threadId) args.push(entry.threadId)
    args.push('-') // read the prompt from stdin
    return args
  }

  /** Best-effort thread-id capture from the raw `thread.started` line. */
  private captureThreadId(entry: CodexSessionEntry, data: string): void {
    if (entry.threadId || !data.includes('"thread_id"')) return
    try {
      for (const line of data.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue
        const obj = JSON.parse(trimmed)
        if (obj.thread_id) {
          entry.threadId = obj.thread_id as string
          slog('thread-captured', entry.conversationId, { threadId: entry.threadId })
          return
        }
      }
    } catch {
      // Partial chunk — the parser's own brace-counting handles the rest; this
      // is only a fast-path probe for the resume anchor.
    }
  }

  /** Codex has no live control protocol — interrupt kills the in-flight turn. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId)
    entry.proc?.kill('SIGINT')
  }

  /**
   * Codex plan flow is emulated (prompt discipline + kleron_propose_plan), not
   * CLI-enforced — there's no live `set_permission_mode` channel. The renderer
   * holds the mode and prepends the plan prompt at send time, so this is a
   * no-op success to satisfy the facade surface.
   */
  setPermissionMode(): boolean {
    return true
  }

  /**
   * Codex emits no native `can_use_tool` requests — every interactive prompt
   * arrives through the Kleron MCP broker, which the IPC layer routes before
   * reaching here. Returning false flags an unexpected call.
   */
  respondToPermission(): boolean {
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    this.clearIdleTimer(entry)
    this.sessions.delete(conversationId)

    if (entry.proc) {
      entry.proc.stdin?.end()
      const killTimeout = setTimeout(() => entry.proc?.kill('SIGTERM'), 5000)
      entry.proc.once('exit', () => clearTimeout(killTimeout))
    }
    // Session end: revoke the bridge AND drop per-conversation tool state
    // (bound card, task counter, preview grants, delegate jobs), like http-agentic.
    kleronMcpService.revokeByConversation(conversationId)
    streamParserService.detach(entry.terminalId, 0)
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.threadId
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  // -------------------------------------------------------------------------
  // Idle timer — Codex has no live process between turns, so this is the sole
  // session-expiry mechanism. Mirrors Claude's idle handling (same setting).
  // -------------------------------------------------------------------------

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // Don't kill the session while a blocking MCP interaction (a question /
      // plan approval) is awaiting the user — Codex's stdout is legitimately
      // quiet then. Re-arm and wait for the answer instead.
      if (kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
        this.resetIdleTimer(conversationId)
        return
      }
      slog('idle-timeout', conversationId, { timeoutMinutes })
      broadcast('stream:idle-end', { conversationId, terminalId: entry.terminalId })
      this.stop(conversationId)
    }, timeoutMs)
    entry.idleTimer.unref?.()
  }

  private clearIdleTimer(entry: CodexSessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const codexExecSession = new CodexExecSession()
