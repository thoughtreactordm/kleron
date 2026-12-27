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

import { LineFramer, parseJsonLine } from '../util/ndjson'
import { spawn, type ChildProcess } from '../platform/process'
import { streamParserService, type StreamErrorOverride } from '../services/StreamParserService'
import { settingsService } from '../services/SettingsService'
import { bindCliSessionMcp, releaseSessionMcp } from '../services/sessionMcp'
import { recordSessionStop } from '../services/sessionStop'
import type { SessionStopReason } from '@shared/sessionStop'
import { SessionRegistry, type IdleTimer, type SessionEntryBase } from './sessionLifecycle'
import { resolveAgentCwd } from '../util/resolveCwd'
import { resolveSpawnTarget } from '../platform/executable'
import { buildAgentSpawnEnv } from '../platform/environment'
import { recordAgentOom, wrapAgentSpawn } from '../platform/agentContainment'
import { formatAgentOomMessage } from '../../shared/agentMemory'
import { broadcast, queueBroadcastText } from '../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../services/KleronMcpInteractionBroker'
import { sessionSteer } from '../kleron-tools/modeSteer'
import type { AgentBrand, KleronMcpEndpoint } from '../../shared/adapters/types'
import { STREAM_TERMINAL_PREFIX } from '../../shared/streamEvents'
import { getAdditionalWorkspaceDirs } from '../services/projectState'
import { openGateHook, type OpenGateHook } from '../services/gateHook'
import { openChatShellCheckHook } from '../services/checks/shellCheckGuard'
import { answerToolHook } from '../services/delegate/shellGate'
import type { StreamSessionStartOpts, ClaudePermissionMode } from '../services/ClaudeStreamSession'

export interface PerTurnSessionEntry extends SessionEntryBase {
  conversationId: string
  terminalId: string
  cwd: string
  /** The PM root the session is bound to; unset for a chat on the open project. */
  projectRoot: string | undefined
  /** A Familiar or headless run, which never leaves its own folder. */
  gated: boolean
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** Permission mode pushed from chat (applied on each turn's spawn by subclasses that support it). */
  permissionMode: ClaudePermissionMode
  /** Resume anchor, captured from the CLI's output on the first turn. */
  resumeId: string | undefined
  /** Asked to resume a session the CLI doesn't have, so this one starts empty. */
  lostResume: boolean
  /** The in-flight turn process, or null between turns. */
  proc: ChildProcess | null
  /** An awaited `beforeSpawn` is running: the turn's process is about to start. */
  spawning: boolean
  /** Prompts sent while a turn's process was still running: the next turn, once it exits. */
  queued: string[]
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
  protected sessions = new SessionRegistry<E>()

  /** Log prefix, e.g. `CodexExecSession`. */
  protected abstract readonly logTag: string
  protected abstract readonly brand: AgentBrand
  /** Parser/UI label when the caller passes no `agentLabel`. */
  protected abstract readonly defaultLabel: string
  /** Executable name, resolved through `resolveSpawnTarget` (handles `.cmd` shims). */
  protected abstract readonly command: string
  /** True when the prompt goes to stdin; false when `buildTurnArgs` carries it. */
  protected abstract readonly promptViaStdin: boolean
  protected readonly usesCliParser: boolean = true
  /** Opt-in: interactive chats without a `toolGate` attach a fail-open C7 shell check hook. */
  protected readonly attachChatShellHook: boolean = false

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

  /** Runs just before each turn's spawn; a returned promise holds the spawn until it settles. */
  protected beforeSpawn?(entry: E): void | Promise<void>

  /**
   * Runs when each turn's process closes, also after a stop or an interrupt,
   * so cleanup tied to a spawn always happens. Before the next queued turn,
   * which waits for a returned promise to settle.
   */
  protected afterTurn?(entry: E): void | Promise<void>

  /** Runs on stop, after the bridge is revoked. */
  protected onStop?(entry: E): void

  /** The workspace's other folders this session may work in, read fresh each turn. */
  protected siblingDirs(entry: E): string[] {
    return entry.gated ? [] : getAdditionalWorkspaceDirs(entry)
  }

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
  protected withModeSteer(entry: E, text: string): string {
    if (!entry.mcpToken) return text
    const steer = sessionSteer(entry.cwd, entry.conversationId, {
      workspaceRoots: [entry.cwd, ...this.siblingDirs(entry)]
    })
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

    if (this.sessions.has(conversationId)) this.stop(conversationId, 'superseded')

    const cwd = resolveAgentCwd(opts.cwd)
    const lostResume = !!resumeSessionId && this.hasSession?.(cwd, resumeSessionId) === false
    if (lostResume) this.slog('resume-missing', conversationId, { resumeId: resumeSessionId })
    const entry = {
      conversationId,
      terminalId,
      cwd,
      projectRoot: opts.projectRoot,
      gated: !!opts.toolGate || !!opts.permissionHandler,
      model,
      effort,
      agentLabel,
      permissionMode: 'default',
      // Reattaching to a dead session (idle timeout / app restart): seed the
      // resume id so the first turn resumes the prior CLI conversation.
      resumeId: lostResume ? undefined : resumeSessionId,
      lostResume,
      proc: null,
      queued: [],
      spawning: false,
      dead: false,
      startedAt: Date.now(),
      mcpToken: undefined,
      mcpArgs: [],
      mcpEnv: undefined,
      modeSteerSent: undefined,
      gateHook: undefined,
      gateArgs: [],
      idle: this.idleTimerFor(conversationId, terminalId)
    } as PerTurnSessionEntry as E

    // Attached first and NOT best-effort for Familiar runs: a toolGate that can't
    // be set up fails the start. Interactive chats opt in to a fail-open C7 shell
    // check hook instead.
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
    } else if (this.attachChatShellHook && (this.brand === 'openai' || this.brand === 'cursor')) {
      entry.gateHook =
        (await openChatShellCheckHook({
          brand: this.brand,
          conversationId,
          projectRoot: opts.projectRoot,
          cwd
        })) ?? undefined
      entry.gateArgs = entry.gateHook?.args ?? []
    }

    // Kleron MCP bridge — issued once for the session, reused on every turn's
    // spawn, revoked on stop. Best-effort: a bridge failure must never block
    // the chat session itself.
    const logMcpFailure = (err: unknown): void =>
      this.slog('mcp-inject-failed', conversationId, { error: String(err) })
    const mcp = await bindCliSessionMcp(
      {
        conversationId,
        brand: this.brand,
        agentLabel,
        terminalId,
        projectRoot: opts.projectRoot,
        cwd
      },
      logMcpFailure
    )
    if (mcp) {
      entry.mcpToken = mcp.endpoint.sessionToken
      entry.mcpArgs = mcp.args
      entry.mcpEnv = mcp.env
      await this.onMcpIssued?.(entry, mcp.endpoint).catch(logMcpFailure)
    }

    if (this.usesCliParser)
      streamParserService.attach(terminalId, agentLabel, this.brand, 'stream-session', model)

    this.sessions.set(conversationId, entry)
    entry.idle.reset()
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
    if (entry.proc || entry.spawning) {
      // A turn is still running (or about to spawn), or its process is still
      // exiting after its result (when a Familiar run's steer arrives). These
      // CLIs take one prompt at a time, so this one waits and spawns as the next turn when
      // the process exits, never as a racing process. Chat never gets here:
      // the renderer doesn't send during a turn.
      entry.queued.push(text)
      this.slog('sendUser', conversationId, { status: 'queued', reason: 'turn-in-flight' })
      return true
    }

    let before: void | Promise<void>
    try {
      before = this.beforeSpawn?.(entry)
    } catch (err) {
      before = Promise.reject(err)
    }
    if (!before) {
      this.spawnTurn(entry, text)
      return true
    }
    entry.spawning = true
    before
      .catch((err: unknown) => {
        this.slog('before-spawn-failed', conversationId, { error: String(err) })
      })
      .finally(() => {
        entry.spawning = false
        if (!entry.dead) this.spawnTurn(entry, text)
      })
      .catch((err: unknown) => {
        this.slog('spawn-turn-failed', conversationId, { error: String(err) })
      })
    return true
  }

  /** Spawn the turn's process and wire its output into the parser. */
  private spawnTurn(entry: E, text: string): void {
    const { conversationId } = entry
    const prompt = this.withModeSteer(entry, text)
    const args = this.buildTurnArgs(entry, prompt)
    this.slog('spawn-turn', conversationId, {
      resume: !!entry.resumeId,
      resumeId: entry.resumeId,
      promptLength: text.length
    })

    const target = resolveSpawnTarget(this.command, args)
    const wrapped = wrapAgentSpawn(target, {
      role: this.brand,
      sessionKey: conversationId,
      gated: entry.gated
    })
    const proc = spawn(wrapped.command, wrapped.args, {
      cwd: entry.cwd,
      env: { ...buildAgentSpawnEnv(), ...entry.mcpEnv, ...entry.gateHook?.env },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    entry.proc = proc
    const resumeLines = new LineFramer()
    let spawnError: string | undefined
    streamParserService.beginTurn(entry.terminalId)

    if (this.promptViaStdin) proc.stdin?.write(prompt, 'utf-8')
    proc.stdin?.end()

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      queueBroadcastText('terminal:data', entry.terminalId, data)
      streamParserService.feed(entry.terminalId, data)
      if (!entry.resumeId) this.captureResumeId(entry, resumeLines.push(data))
      entry.idle.reset()
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      queueBroadcastText('terminal:data', entry.terminalId, data)
      streamParserService.feedStderr(entry.terminalId, data)
    })

    proc.on('error', (err) => {
      this.slog('spawn-error', conversationId, { error: err.message })
      spawnError = err.message
    })

    // The turn process exits between turns; the SESSION stays alive (parser
    // attached, resume id retained) so the next sendUser can resume. Flush
    // the parser buffer and ensure the turn bubble is completed — the process
    // may exit without emitting its completion event (crash, API error,
    // missing trailing newline on the last JSONL line).
    proc.on('close', (code, signal) => {
      if (!entry.resumeId) this.captureResumeId(entry, [resumeLines.flush()])
      const reason = spawnError ?? signal ?? `exit code ${code}`
      const inspectOom =
        wrapped.scope && !entry.dead && (signal || (code ?? 0) !== 0)
          ? wrapped.scope
              .inspectExit({ code, signal })
              .then((oom): StreamErrorOverride | undefined => {
                if (!oom.oomKilled) return undefined
                recordAgentOom({
                  role: this.brand,
                  conversationId,
                  unitName: oom.unitName,
                  memoryLimitBytes: oom.memoryLimitBytes,
                  memoryPeakBytes: oom.memoryPeakBytes
                })
                this.slog('oom-kill', conversationId, {
                  unitName: oom.unitName,
                  memoryLimitBytes: oom.memoryLimitBytes,
                  memoryPeakBytes: oom.memoryPeakBytes
                })
                return {
                  message: formatAgentOomMessage(
                    entry.agentLabel,
                    oom.memoryLimitBytes,
                    oom.memoryPeakBytes
                  ),
                  errorCode: 'oom-kill',
                  oom: {
                    memoryLimitBytes: oom.memoryLimitBytes,
                    ...(oom.memoryPeakBytes !== undefined && {
                      memoryPeakBytes: oom.memoryPeakBytes
                    })
                  }
                }
              })
              .catch(() => {
                // scope inspection failed: fall back to standard turn completion
                return undefined
              })
          : null
      let after: void | Promise<void>
      try {
        after = this.afterTurn?.(entry)
      } catch (err) {
        after = Promise.reject(err)
      }
      if (!after && !inspectOom) return this.nextTurn(entry, reason)
      // `proc` still holds the closed process while this runs, so a prompt
      // sent meanwhile queues rather than spawning mid-cleanup.
      Promise.all([
        Promise.resolve(after).catch((err: unknown) => {
          this.slog('after-turn-failed', conversationId, { error: String(err) })
        }),
        inspectOom ?? Promise.resolve(undefined)
      ])
        .then(([, errorOverride]) => this.nextTurn(entry, reason, errorOverride))
        .catch((err: unknown) => {
          this.slog('next-turn-failed', conversationId, { error: String(err) })
        })
    })

    entry.idle.reset()
  }

  /** Close out a finished turn, then spawn the next queued one. */
  private nextTurn(entry: E, reason: string, errorOverride?: StreamErrorOverride): void {
    const { conversationId } = entry
    if (this.sessions.get(conversationId) !== entry) return
    streamParserService.completeStaleTurn(entry.terminalId, reason, errorOverride)
    entry.proc = null
    entry.idle.reset()
    if (entry.queued.length && !entry.dead) {
      this.sendUser(conversationId, entry.queued.splice(0).join('\n\n'))
    }
  }

  private captureResumeId(entry: E, lines: string[]): void {
    for (const line of lines) {
      const obj = parseJsonLine<Record<string, unknown>>(line)
      const resumeId = obj && this.resumeIdFrom(obj)
      if (resumeId) {
        entry.resumeId = resumeId
        this.slog('resume-captured', entry.conversationId, { resumeId })
        return
      }
    }
  }

  /** No live control protocol — interrupt kills the in-flight turn. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.slog('interrupt', conversationId)
    if (entry.proc?.kill('SIGINT')) streamParserService.markTurnInterrupted(entry.terminalId)
  }

  /**
   * No live control channel to push mid-turn, so record the mode on the session
   * entry for subclasses (e.g. Cursor's `--plan`) to apply on the next turn's spawn.
   */
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return false
    entry.permissionMode = mode
    this.slog('permission-mode', conversationId, { mode })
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

  stop(conversationId: string, reason: SessionStopReason): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    recordSessionStop({
      conversationId,
      reason,
      lifetimeMs: Date.now() - entry.startedAt,
      turnRunning: !!entry.proc
    })
    entry.dead = true
    entry.idle.clear()
    this.sessions.delete(conversationId)
    void entry.gateHook?.close()

    if (entry.proc) {
      entry.proc.stdin?.end()
      const killTimeout = setTimeout(() => entry.proc?.kill('SIGTERM'), 5000)
      entry.proc.once('exit', () => clearTimeout(killTimeout))
    }
    // Session end: revoke the bridge AND drop per-conversation tool state
    // (bound card, task counter, preview grants, delegate jobs), like http-agentic.
    releaseSessionMcp(conversationId)
    this.onStop?.(entry)
    if (this.usesCliParser) streamParserService.detach(entry.terminalId, 0)
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    return this.sessions.isAlive(conversationId)
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.resumeId
  }

  /** True when the session was asked to resume one the CLI no longer has (see `hasSession`). */
  lostResume(conversationId: string): boolean {
    return this.sessions.get(conversationId)?.lostResume ?? false
  }

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId, 'app-quit')
  }

  /** The sole expiry: no live process between turns. Mirrors Claude's (same setting). */
  private idleTimerFor(conversationId: string, terminalId: string): IdleTimer {
    return this.sessions.idleTimer(conversationId, {
      timeoutMs: () => settingsService.get('chat.claudeSessionIdleTimeoutMinutes') * 60 * 1000,
      // Don't kill the session while a blocking MCP interaction (a question /
      // plan approval) is awaiting the user — stdout is legitimately quiet
      // then. Re-arm and wait for the answer instead.
      busy: () => kleronMcpInteractionBroker.hasPendingFor(conversationId),
      onExpire: () => {
        this.slog('idle-timeout', conversationId, {
          timeoutMinutes: settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
        })
        broadcast('stream:idle-end', { conversationId, terminalId })
        this.stop(conversationId, 'idle')
      }
    })
  }
}
