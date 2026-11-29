// PerTurnCliSession — shared base for agent CLIs with NO live process between
// turns (Codex `codex exec resume`, Cursor `agent --resume`). Turn 1 spawns
// the CLI and captures a resume id from its JSONL output; later turns spawn it
// again against that id, which persists in-memory for the session's lifetime.
//
// The session presents the SAME surface as ClaudeStreamSessionService so the
// AgentSessionService facade can route to any brand transparently. The parser
// is attached ONCE at the stable `stream:<convId>` terminal id and fed across
// every turn's process — it emits turn:start/turn:end per turn (never a
// per-turn agent:complete) so the renderer's stream-session pipeline renders
// these turns identically to Claude's.
//
// The base owns the Kleron MCP bridge lifecycle (issue on start, per-turn
// injection, revoke on stop) so a new brand can't forget any step of it.
// Subclasses supply argv, resume-id capture, and optional hooks.

import { spawn, type ChildProcess } from 'child_process'
import { streamParserService } from '../services/StreamParserService'
import { settingsService } from '../services/SettingsService'
import { resolveAgentCwd } from '../util/resolveCwd'
import { resolveSpawnTarget } from '../platform/executable'
import { buildAgentSpawnEnv } from '../platform/environment'
import { broadcast } from '../services/windowBroadcast'
import { kleronMcpService } from '../services/KleronMcpService'
import { kleronMcpInteractionBroker } from '../services/KleronMcpInteractionBroker'
import { sessionSteer } from '../kleron-tools/modeSteer'
import { getAdapter } from '../../shared/adapters'
import type { AgentBrand, KleronMcpEndpoint } from '../../shared/adapters/types'
import { STREAM_TERMINAL_PREFIX } from '../../shared/streamEvents'
import { openGateHook, type OpenGateHook } from '../services/gateHook'
import { answerToolHook } from '../services/delegate/shellGate'
import type { StreamSessionStartOpts } from '../services/ClaudeStreamSession'

export interface PerTurnSessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** Resume anchor, captured from the CLI's output on the first turn. */
  resumeId: string | undefined
  /** Asked to resume a session the CLI doesn't have, so this one starts empty. */
  lostResume: boolean
  /** The in-flight turn process, or null between turns. */
  proc: ChildProcess | null
  /** Prompts sent while a turn's process was still running: the next turn, once it exits. */
  queued: string[]
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Kleron MCP bridge token (revoked on stop) + per-spawn injection. */
  mcpToken: string | undefined
  mcpArgs: string[]
  mcpEnv: Record<string, string> | undefined
  /** The experience-mode steer this CLI conversation last received, if any. */
  modeSteerSent: string | undefined
  /**
   * The tool gate's hook (a Familiar run, WS31-9), opened once for the session
   * and registered on every turn's spawn: subclasses put `gateArgs` among the
   * options, the base merges its env. Closed on stop.
   */
  gateHook: OpenGateHook | undefined
  gateArgs: string[]
}

export abstract class PerTurnCliSession<E extends PerTurnSessionEntry = PerTurnSessionEntry> {
  protected sessions = new Map<string, E>()

  /** Log prefix, e.g. `CodexExecSession`. */
  protected abstract readonly logTag: string
  protected abstract readonly brand: AgentBrand
  /** Parser/UI label when the caller passes no `agentLabel`. */
  protected abstract readonly defaultLabel: string
  /** Executable name, resolved through `resolveSpawnTarget` (handles `.cmd` shims). */
  protected abstract readonly command: string
  /** True when the prompt goes to stdin; false when `buildTurnArgs` carries it. */
  protected abstract readonly promptViaStdin: boolean
  /** Raw substring that must appear in a chunk before it's probed for a resume id. */
  protected abstract readonly resumeIdProbe: string

  /** Build argv for one turn (resume when `entry.resumeId` is set). */
  protected abstract buildTurnArgs(entry: E, prompt: string): string[]

  /** Extract the resume id from one parsed JSONL object, if it carries it. */
  protected abstract resumeIdFrom(obj: Record<string, unknown>): string | undefined

  /**
   * Whether the CLI still has session `id` for `cwd`: false only when it
   * certainly doesn't, undefined when it can't tell. A CLI that silently opens
   * an empty session for an unknown id (Cursor) needs this.
   */
  protected hasSession?(cwd: string, id: string): boolean | undefined

  /** Brand-specific MCP attachment beyond argv/env (e.g. a config file). May throw. */
  protected onMcpIssued?(entry: E, endpoint: KleronMcpEndpoint): Promise<void>

  /** Runs just before each turn's spawn. */
  protected beforeSpawn?(entry: E): void

  /**
   * Runs when each turn's process closes, also after a stop or an interrupt,
   * so cleanup tied to a spawn always happens. Before the next queued turn.
   */
  protected afterTurn?(entry: E): void

  /** Runs on stop, after the bridge is revoked. */
  protected onStop?(entry: E): void

  protected slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
    console.log(
      `[${this.logTag}] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
    )
  }

  /**
   * Prefix the turn with the experience-mode steer (WS24-4) when it differs from
   * what this CLI conversation last received. These CLIs take no system prompt,
   * and a resumed conversation keeps the earlier prefix, so it is resent only on
   * the first turn and after a mode or feature change. MCP-gated like the steers
   * on the other brands: it names Kleron tools.
   */
  private withModeSteer(entry: E, text: string): string {
    if (!entry.mcpToken) return text
    const steer = sessionSteer(entry.cwd, entry.conversationId)
    if (!steer || steer === entry.modeSteerSent) return text
    entry.modeSteerSent = steer
    return `<kleron-context>\n${steer}\n</kleron-context>\n\n${text}`
  }

  /**
   * Register a session and attach its parser. No process is spawned — the CLI
   * runs per turn (see sendUser). Returns the stable terminal id.
   */
  async start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string> {
    const { conversationId, model, effort, resumeSessionId } = opts
    const terminalId = `${STREAM_TERMINAL_PREFIX}${conversationId}`
    const agentLabel = opts.agentLabel ?? this.defaultLabel

    if (this.sessions.has(conversationId)) this.stop(conversationId)

    const cwd = resolveAgentCwd(opts.cwd)
    const lostResume = !!resumeSessionId && this.hasSession?.(cwd, resumeSessionId) === false
    if (lostResume) this.slog('resume-missing', conversationId, { resumeId: resumeSessionId })
    const entry = {
      conversationId,
      terminalId,
      cwd,
      model,
      effort,
      agentLabel,
      // Reattaching to a dead session (idle timeout / app restart): seed the
      // resume id so the first turn resumes the prior CLI conversation.
      resumeId: lostResume ? undefined : resumeSessionId,
      lostResume,
      proc: null,
      queued: [],
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      mcpToken: undefined,
      mcpArgs: [],
      mcpEnv: undefined,
      modeSteerSent: undefined,
      gateHook: undefined,
      gateArgs: []
    } as PerTurnSessionEntry as E

    // Attached first and NOT best-effort: a gate that can't be set up fails
    // the start, so no turn of a gated session ever spawns without its hook.
    const { toolGate } = opts
    if (toolGate) {
      entry.gateHook =
        (await openGateHook({
          brand: this.brand,
          scope: 'tools',
          answer: (wire, payload) => answerToolHook(wire, payload, toolGate),
          dirName: 'familiar-gate'
        })) ?? undefined
      if (!entry.gateHook) throw new Error(`${this.brand} declares no gate hook`)
      entry.gateArgs = entry.gateHook.args
    }

    // Kleron MCP bridge — issued once for the session, reused on every turn's
    // spawn, revoked on stop. Best-effort: a bridge failure must never block
    // the chat session itself.
    if (settingsService.get('agents.mcp.enabled')) {
      try {
        const adapter = getAdapter(this.brand)
        const endpoint = await kleronMcpService.issueSession({
          conversationId,
          brand: this.brand,
          agentLabel,
          transport: 'stream-session',
          terminalId,
          projectRoot: opts.projectRoot,
          cwd: entry.cwd,
          toolProfile: opts.toolProfile
        })
        entry.mcpToken = endpoint.sessionToken
        entry.mcpArgs = adapter.mcpInjection.buildArgs(endpoint)
        entry.mcpEnv = adapter.mcpInjection.buildEnv?.(endpoint)
        await this.onMcpIssued?.(entry, endpoint)
      } catch (err) {
        this.slog('mcp-inject-failed', conversationId, { error: String(err) })
      }
    }

    streamParserService.attach(terminalId, agentLabel, this.brand, 'stream-session', model)

    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    this.slog('start', conversationId, { terminalId, model, effort, mcp: !!entry.mcpToken })
    return terminalId
  }

  /** Spawn one turn — a fresh session first, a resume of `resumeId` after. */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      this.slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.proc) {
      // A turn is still running, or its process is still exiting after its
      // result (when a Familiar run's steer arrives). These CLIs take one
      // prompt at a time, so this one waits and spawns as the next turn when
      // the process exits, never as a racing process. Chat never gets here:
      // the renderer doesn't send during a turn.
      entry.queued.push(text)
      this.slog('sendUser', conversationId, { status: 'queued', reason: 'turn-in-flight' })
      return true
    }

    this.beforeSpawn?.(entry)

    const prompt = this.withModeSteer(entry, text)
    const args = this.buildTurnArgs(entry, prompt)
    this.slog('spawn-turn', conversationId, {
      resume: !!entry.resumeId,
      resumeId: entry.resumeId,
      promptLength: text.length
    })

    const target = resolveSpawnTarget(this.command, args)
    const proc = spawn(target.command, target.args, {
      cwd: entry.cwd,
      env: { ...buildAgentSpawnEnv(), ...entry.mcpEnv, ...entry.gateHook?.env },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    entry.proc = proc

    if (this.promptViaStdin) proc.stdin?.write(prompt, 'utf-8')
    proc.stdin?.end()

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      broadcast('terminal:data', { id: entry.terminalId, data })
      streamParserService.feed(entry.terminalId, data)
      this.captureResumeId(entry, data)
      this.resetIdleTimer(conversationId)
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      broadcast('terminal:data', { id: entry.terminalId, data })
      streamParserService.feedStderr(entry.terminalId, data)
    })

    proc.on('error', (err) => {
      this.slog('spawn-error', conversationId, { error: err.message })
      entry.proc = null
    })

    // The turn process exits between turns; the SESSION stays alive (parser
    // attached, resume id retained) so the next sendUser can resume. Flush
    // the parser buffer and ensure the turn bubble is completed — the process
    // may exit without emitting its completion event (crash, API error,
    // missing trailing newline on the last JSONL line).
    proc.on('close', () => {
      try {
        this.afterTurn?.(entry)
      } catch (err) {
        this.slog('after-turn-failed', conversationId, { error: String(err) })
      }
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.completeStaleTurn(entry.terminalId)
        entry.proc = null
        this.resetIdleTimer(conversationId)
        if (entry.queued.length && !entry.dead) {
          this.sendUser(conversationId, entry.queued.splice(0).join('\n\n'))
        }
      }
    })

    this.resetIdleTimer(conversationId)
    return true
  }

  /** Best-effort resume-id capture from the raw output chunk. */
  private captureResumeId(entry: E, data: string): void {
    if (entry.resumeId || !data.includes(this.resumeIdProbe)) return
    try {
      for (const line of data.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue
        const resumeId = this.resumeIdFrom(JSON.parse(trimmed))
        if (resumeId) {
          entry.resumeId = resumeId
          this.slog('resume-captured', entry.conversationId, { resumeId })
          return
        }
      }
    } catch {
      // Partial chunk — the parser's own buffering handles the rest; this is
      // only a fast-path probe for the resume anchor.
    }
  }

  /** No live control protocol — interrupt kills the in-flight turn. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.slog('interrupt', conversationId)
    entry.proc?.kill('SIGINT')
  }

  /**
   * No live `set_permission_mode` channel. The renderer holds the mode and
   * applies it at send time, so this is a no-op success for the facade.
   */
  setPermissionMode(): boolean {
    return true
  }

  /**
   * These CLIs emit no native `can_use_tool` requests — every interactive
   * prompt arrives through the Kleron MCP broker, which the IPC layer routes
   * before reaching here. Returning false flags an unexpected call.
   */
  respondToPermission(): boolean {
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    this.slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    this.clearIdleTimer(entry)
    this.sessions.delete(conversationId)
    void entry.gateHook?.close()

    if (entry.proc) {
      entry.proc.stdin?.end()
      const killTimeout = setTimeout(() => entry.proc?.kill('SIGTERM'), 5000)
      entry.proc.once('exit', () => clearTimeout(killTimeout))
    }
    // Session end: revoke the bridge AND drop per-conversation tool state
    // (bound card, task counter, preview grants, delegate jobs), like http-agentic.
    kleronMcpService.revokeByConversation(conversationId)
    this.onStop?.(entry)
    streamParserService.detach(entry.terminalId, 0)
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.resumeId
  }

  /** True when the session was asked to resume one the CLI no longer has (see `hasSession`). */
  lostResume(conversationId: string): boolean {
    return this.sessions.get(conversationId)?.lostResume ?? false
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  // -------------------------------------------------------------------------
  // Idle timer — no live process between turns, so this is the sole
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
      // plan approval) is awaiting the user — stdout is legitimately quiet
      // then. Re-arm and wait for the answer instead.
      if (kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
        this.resetIdleTimer(conversationId)
        return
      }
      this.slog('idle-timeout', conversationId, { timeoutMinutes })
      broadcast('stream:idle-end', { conversationId, terminalId: entry.terminalId })
      this.stop(conversationId)
    }, timeoutMs)
    entry.idleTimer.unref?.()
  }

  private clearIdleTimer(entry: E): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}
