// ClaudeStreamSession — registry of long-lived Claude stream-json processes
// keyed by conversationId. Spawns `claude` with streamInputFlags, attaches
// StreamParserService, and keeps stdin open for multi-turn NDJSON input.

import { spawn, type ChildProcess } from '../platform/process'
import { streamParserService } from './StreamParserService'
import { STREAM_INPUT_FLAGS, resumeFlags } from './claudeStreamFlags'
import { settingsService } from './SettingsService'
import { buildAgentSpawnEnv } from '../platform/environment'
import { recordAgentOom, wrapAgentSpawn, type AgentScopeHandle } from '../platform/agentContainment'
import { formatAgentOomMessage } from '@shared/agentMemory'
import { resolveAgentCwd } from '../util/resolveCwd'
import { broadcast, queueBroadcastText } from './windowBroadcast'
import { kleronMcpService } from './KleronMcpService'
import { bindCliSessionMcp, releaseSessionMcp, type CliSessionMcp } from './sessionMcp'
import { recordSessionStop } from './sessionStop'
import type { SessionStopReason } from '@shared/sessionStop'
import { parseJsonLine } from '../util/ndjson'
import {
  SessionRegistry,
  type IdleTimer,
  type SessionEntryBase
} from '../adapters/sessionLifecycle'
import { getWorkspaceSteer } from './projectState'
import { sessionSteer } from '../kleron-tools/modeSteer'
import type { DelegatorAssertiveness } from '../../shared/settings/types'
import { currentDelegatorSteer } from './delegate/sessionDelegatorSteer'
import { describePreviewTarget, getPreviewTargetRoot } from '../preview/previewTarget'
import type { AgentImageBlock } from '@shared/agentImages'
import {
  modeSkipsHost,
  type ClaudePermissionMode,
  type PermissionDecision,
  type PermissionHandler,
  type ToolGate
} from '@shared/permissions'
import { openGateHook, type OpenGateHook } from './gateHook'
import { openChatShellCheckHook } from './checks/shellCheckGuard'
import { answerToolHook } from './delegate/shellGate'
import { toolGatePermissionHandler } from './toolGate'
import type { PermissionRequest } from '@shared/streamEvents'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StreamSessionStartOpts {
  conversationId: string
  cwd: string
  /**
   * Binds the session's Kleron tools to this PM root instead of the window's
   * open project (WS31-5). Unset for every interactive chat.
   */
  projectRoot?: string
  model?: string
  effort?: string
  resumeSessionId?: string
  /**
   * With `resumeSessionId`: fork that session instead of continuing it. The new
   * session gets the history under a new id; the original is left as it was
   * (Continue in chat, spec-familiar §13 Q6). Claude and Kiro only.
   */
  forkSession?: boolean
  /**
   * Answers every permission request main-side (WS31-8). The session then
   * never broadcasts a card, refuses renderer replies and refuses any mode
   * that skips the host. Only Claude and Kiro sessions accept one.
   */
  permissionHandler?: PermissionHandler
  /**
   * Routes every tool call through this gate before it runs (a Familiar run,
   * WS31-9): a PreToolUse hook with matcher `*` is the primary check, and the
   * session's `can_use_tool` requests are answered from the same gate as the
   * backup. A gate that cannot be attached fails `start`.
   */
  toolGate?: ToolGate
}

/** Why a turn failed when its CLI exited before the turn's `result`. */
export function diedMidTurnMessage(code: number, signal: NodeJS.Signals | null): string {
  const how = signal ? `was killed (${signal})` : `exited with code ${code}`
  return `The agent's process ${how} before it finished this turn.`
}

interface SessionEntry extends SessionEntryBase {
  conversationId: string
  terminalId: string
  proc: ChildProcess
  scope?: AgentScopeHandle | null
  sessionId: string | undefined
  resumeSessionId: string | undefined
  startedAt: number
  /** Timestamp of the first system/init seen — used to measure CLI+MCP boot. */
  initAt: number | undefined
  /** Timestamp of the most recent sendUser — used to measure model round-trip. */
  lastSendAt: number | undefined
  /** Kleron MCP bridge session token — revoked when the session ends. */
  mcpToken: string | undefined
  /**
   * Armed by `interrupt()` only while work is in flight (see `hasWorkInFlight`):
   * SIGINTs the process if the in-band control request didn't end the turn in
   * time. Cleared when the turn's `result` arrives, on exit/error and on `stop()`,
   * and by `sendUser` when no turn is in flight (a Stop on a session parked on
   * background tasks, which no `result` disarms). Never armed for an idle
   * session, since no `result` would ever disarm it.
   */
  interruptFallback: ReturnType<typeof setTimeout> | null
  /**
   * Set while a `--resume` spawn is being confirmed (see `confirmResume`):
   * stdout collects here instead of reaching the parser, so a failed resume's
   * error result never shows up in the chat.
   */
  heldStdout: string[] | null
  /** See `StreamSessionStartOpts.permissionHandler`; aborted when the process ends. */
  permissionGate: { handler: PermissionHandler; abort: AbortController } | undefined
  /** The tool gate's hook (see `StreamSessionStartOpts.toolGate`); closed when the process ends. */
  gateHook: OpenGateHook | undefined
  /**
   * Kleron asked the work to end: `stop()` (a close, an idle timeout, a squad
   * park), or the user's Stop (`interrupt`, and its SIGINT fallback) until the
   * next message. An exit without it while work is unfinished is the CLI
   * dying mid-turn.
   */
  endRequested: boolean
}

/**
 * Grace period for an in-band `interrupt` control request to land a `result`
 * before falling back to SIGINT. Generous enough to cover a tool call the agent
 * is mid-way through; short enough that a stuck turn still dies promptly.
 */
const INTERRUPT_FALLBACK_MS = 4000

/**
 * How long a `--resume` spawn gets to answer the `initialize` handshake. A
 * missing session exits in well under a second and a loaded one answers in
 * about one, so hitting this means the CLI is slow, not that the resume failed.
 */
const RESUME_CONFIRM_TIMEOUT_MS = 15_000

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[ClaudeStreamSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Claude weights a system-prompt instruction far more than a lone MCP tool
// description, and left to its own priors it reads large content itself or
// spawns a native subagent instead of the (cheaper) Kleron delegator. So when
// the delegator is enabled we inject this via `--append-system-prompt` — the only
// Kleron-side steer strong enough to redirect that behavior. Injected ONLY when
// the Kleron MCP bridge attached (the delegate tools exist); delegator is
// opt-in (default off), so this reaches only users who asked for it.
// The steer scales with `agents.delegator.assertiveness` (Claude has strong
// native priors — reading content itself or spawning a subagent — so soft
// wording under-lands; `insist`/`force` are the rungs that actually redirect
// it). `suggest` injects nothing (tool descriptions only); `force` additionally
// disables the native `Task` tool at spawn (see the spawn path) so delegation
// is the ONLY offload path left. The guidance text itself lives in
// `delegate/delegatorGuidance.ts`, shared with the Antigravity session so the
// assertiveness setting steers every brand consistently, not just Claude.

// Tools existing is not the same as Claude using them: it ignores MCP tool
// descriptions and, left to its priors, edits UI and calls it done without ever
// looking at the result. The system-prompt steer is the real lever (same reason
// as DELEGATOR_GUIDANCE), so we make the self-review loop a standing instruction
// (WS18-5). Injected only when the MCP bridge attached AND agents may drive the
// preview — off → the tools aren't advertised, so we don't steer toward a
// half-state. Failure honesty is part of the steer: a confident wrong "looks
// good" is worse than an admitted "couldn't verify".
const PREVIEW_GUIDANCE =
  "This session can drive a live preview of the user's running app through the Kleron preview " +
  'tools (kleron_preview_start, kleron_preview_screenshot, kleron_preview_snapshot, ' +
  'kleron_preview_console, kleron_preview_navigate). When you make a user-visible UI change, do ' +
  'not just assert it works — verify it: make sure a preview is running (kleron_preview_start ' +
  'shows the Preview panel, waits for the dev server and returns its URL; calling it again is ' +
  'safe), give HMR a moment, then screenshot it (kleron_preview_screenshot) to see what ' +
  'actually rendered and read kleron_preview_console for errors, and iterate until it looks right. ' +
  'If you cannot verify — no dev server, the preview will not start, or the page is broken — say so ' +
  'plainly rather than claiming success.'

function makeTerminalId(conversationId: string): string {
  return `stream:${conversationId}`
}

// ---------------------------------------------------------------------------
// ClaudeStreamSessionService
// ---------------------------------------------------------------------------

// Moved to src/shared/permissions.ts; re-exported so existing importers stay put.
// Claude's control protocol has no option list, so `optionId` is ignored here.
export type { ClaudePermissionMode, PermissionDecision } from '@shared/permissions'

export class ClaudeStreamSessionService {
  private sessions = new SessionRegistry<SessionEntry>()
  /** Monotonic id source for outbound control requests (no time/random needed). */
  private controlReqSeq = 0

  async start(opts: StreamSessionStartOpts): Promise<string> {
    const { conversationId, model, effort, resumeSessionId } = opts
    // Empty cwd (project-less welcome chat) → run in the user's home directory.
    const cwd = resolveAgentCwd(opts.cwd)
    const baseEnv = buildAgentSpawnEnv()

    const existing = this.sessions.get(conversationId)
    if (existing) {
      existing.dead = true
      this.stop(conversationId, 'superseded')
    }

    const terminalId = makeTerminalId(conversationId)
    const { args, gateHook, mcp } = await this.spawnArgs(opts, cwd, terminalId)

    if (resumeSessionId) {
      slog('replay-attempted', conversationId, { resumeSessionId, model })
    }
    slog('spawn', conversationId, { terminalId, model, effort, resumeSessionId })

    const { toolGate } = opts
    const permissionHandler =
      opts.permissionHandler ?? (toolGate && toolGatePermissionHandler(toolGate, cwd))
    const permissionGate = permissionHandler
      ? { handler: permissionHandler, abort: new AbortController() }
      : undefined
    streamParserService.attach(
      terminalId,
      'claude',
      'claude',
      'stream-session',
      model,
      permissionGate && ((request) => this.gatePermission(entry, request)),
      () => this.streamRepliesEnabled()
    )

    const wrapped = wrapAgentSpawn(
      { command: 'claude', args },
      {
        role: 'claude',
        sessionKey: conversationId,
        gated: Boolean(toolGate || permissionGate)
      }
    )
    const proc = spawn(wrapped.command, wrapped.args, {
      cwd,
      env: { ...baseEnv, ...mcp?.env, ...gateHook?.env },
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const entry: SessionEntry = {
      conversationId,
      terminalId,
      proc,
      scope: wrapped.scope,
      sessionId: undefined,
      idle: this.idleTimerFor(conversationId, terminalId),
      dead: false,
      resumeSessionId,
      startedAt: Date.now(),
      initAt: undefined,
      lastSendAt: undefined,
      mcpToken: mcp?.endpoint.sessionToken,
      interruptFallback: null,
      endRequested: false,
      heldStdout: null,
      permissionGate,
      gateHook
    }

    this.sessions.set(conversationId, entry)
    const handleStdout = this.stdoutHandler(entry)
    this.watchProcess(entry, handleStdout)
    entry.idle.reset()

    if (resumeSessionId && !(await this.confirmResume(entry, handleStdout))) {
      // The session to resume is gone (deleted transcript, moved cwd) and the
      // CLI has exited. Forget the spawn quietly: with the entry gone, `close`
      // neither finalizes the parser into the chat nor broadcasts an exit. The
      // renderer sees isAlive() false and starts fresh with injected history.
      slog('replay-failed', conversationId, { resumeSessionId, reason: 'no-handshake' })
      entry.dead = true
      entry.idle.clear()
      this.sessions.deleteIfCurrent(conversationId, entry)
    }

    return terminalId
  }

  /**
   * The CLI's argv: stream flags, model and resume, the tool gate's hook
   * (attached before anything else is issued, so a gate that can't be set up
   * fails the start with nothing to clean up), the Kleron MCP bridge and the
   * system-prompt steers.
   */
  private async spawnArgs(
    opts: StreamSessionStartOpts,
    cwd: string,
    terminalId: string
  ): Promise<{ args: string[]; gateHook: OpenGateHook | undefined; mcp: CliSessionMcp | null }> {
    const { conversationId, model, effort, resumeSessionId, projectRoot, toolGate } = opts
    const args: string[] = [...STREAM_INPUT_FLAGS]
    if (model) args.push('--model', model)
    if (effort) args.push('--effort', effort)
    if (resumeSessionId) args.push(...resumeFlags(resumeSessionId, opts.forkSession))

    // Familiar runs attach a fail-closed tool gate (`matcher: '*'`); interactive
    // chats attach a fail-open PreToolUse shell hook (`Bash|PowerShell`) without
    // setting `permissionHandler`, preserving interactive user permission cards.
    const gateHook = toolGate
      ? ((await openGateHook({
          brand: 'claude',
          scope: 'tools',
          answer: (wire, payload) => answerToolHook(wire, payload, toolGate),
          dirName: 'familiar-gate'
        })) ?? undefined)
      : ((await openChatShellCheckHook({
          brand: 'claude',
          conversationId,
          projectRoot,
          cwd
        })) ?? undefined)
    if (gateHook) args.push(...gateHook.args)

    // Kleron MCP bridge — ephemeral per-spawn attachment (argv-only; nothing
    // persisted to the user's Claude config).
    const mcp = await bindCliSessionMcp(
      { conversationId, brand: 'claude', agentLabel: 'claude', terminalId, projectRoot, cwd },
      (err) => slog('mcp-inject-failed', conversationId, { error: String(err) })
    )
    if (mcp) {
      args.push(...mcp.args)
      if (settingsService.get('agents.mcp.strictClaudeConfig')) {
        args.push('--strict-mcp-config')
      }
      // System-prompt steers — the real lever for redirecting Claude's priors
      // (it weights these far above tool descriptions). Only with the bridge, so
      // they never reference tools that aren't exposed. Collected into ONE
      // --append-system-prompt because a repeated flag keeps only its last
      // value, which would drop whichever steer was pushed first.
      const steers = this.systemPromptSteers(cwd, conversationId, projectRoot, args)
      if (steers.length) args.push('--append-system-prompt', steers.join('\n\n'))
    }
    return { args, gateHook, mcp }
  }

  /** The `--append-system-prompt` steers. `force` delegation also disallows `Task` in `args`. */
  private systemPromptSteers(
    cwd: string,
    conversationId: string,
    projectRoot: string | undefined,
    args: string[]
  ): string[] {
    const steers: string[] = []
    // Experience mode (WS24-4): pick-a-mode before one is set, the switched-off
    // features after — so Claude neither reaches for nor suggests them. A Hub
    // chat also gets the squad's (a Familiar's thread runs as that Familiar).
    const modeSteer = sessionSteer(cwd, conversationId)
    if (modeSteer) steers.push(modeSteer)
    // Workspace awareness (WS19-15): only when the workspace is multi-root, so
    // single-folder sessions are unchanged. Combines with the other steers in
    // the one --append-system-prompt below (a repeated flag drops all but its
    // last value), so it never clobbers the delegator/preview steers. A bound
    // session skips it: the window's folders aren't the ones it works in.
    const workspaceSteer = projectRoot ? null : getWorkspaceSteer()
    if (workspaceSteer) steers.push(workspaceSteer)
    // Delegator: strength user-tunable via agents.delegator.assertiveness —
    // `suggest` injects nothing (unless a wiki playbook is configured),
    // `force` also disables the native Task tool.
    if (this.delegatorEnabled()) {
      const delegatorSteer = currentDelegatorSteer({
        cwd,
        projectRoot,
        disabledNativeSubagentTool: 'Task'
      })
      if (delegatorSteer) steers.push(delegatorSteer)
      if (this.delegatorAssertiveness() === 'force') args.push('--disallowedTools', 'Task')
    }
    // Preview self-review loop (WS18-5): standing instruction to verify
    // user-visible changes, only when agents may actually drive the preview
    // AND the target folder is a web app or has a saved config (WS18-6 D3).
    // Computed at spawn, so a later repo switch can make it stale; the start
    // tool's refusal is the backstop.
    if (this.previewControlEnabled() && this.previewTargetTrusted()) {
      steers.push(PREVIEW_GUIDANCE)
    }
    return steers
  }

  /**
   * What the CLI's stdout does once it reaches the chat: feed the parser, pick
   * up the CLI session id, time the boot and each turn, and count as activity.
   */
  private stdoutHandler(entry: SessionEntry): (data: string) => void {
    const { conversationId, terminalId } = entry
    return (data) => {
      streamParserService.feed(terminalId, data)

      // Extract session_id from system/init events in the raw stream. Best
      // effort: a partial line is the parser's to frame, not this probe's.
      if (!entry.sessionId && data.includes('"session_id"')) {
        for (const line of data.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('{')) continue
          const obj = parseJsonLine<Record<string, unknown>>(trimmed)
          if (obj?.type === 'system' && obj.subtype === 'init' && obj.session_id) {
            entry.sessionId = obj.session_id as string
          }
        }
      }

      // Timing: spawn → first system/init ≈ CreateProcess + Defender + MCP boot.
      if (entry.initAt == null && /"type"\s*:\s*"system"/.test(data)) {
        entry.initAt = Date.now()
        slog('init', conversationId, { spawnToInitMs: entry.initAt - entry.startedAt })
      }

      // Timing: sendUser → result ≈ model round-trip for that turn. Cheap
      // substring/regex check per chunk (not per-char); cleared after first hit.
      // `result` is also the turn-ended signal, so an in-flight interrupt landed
      // in-band — disarm its SIGINT fallback and keep the session alive.
      if (/"type"\s*:\s*"result"/.test(data)) {
        if (entry.lastSendAt != null) {
          slog('result', conversationId, { sendToResultMs: Date.now() - entry.lastSendAt })
          entry.lastSendAt = undefined
        }
        this.clearInterruptFallback(entry)
      }

      entry.idle.reset()
    }
  }

  /** The process's stdout, stderr and lifecycle: how its end reaches the chat. */
  private watchProcess(entry: SessionEntry, handleStdout: (data: string) => void): void {
    const { conversationId, terminalId, proc } = entry
    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      queueBroadcastText('terminal:data', terminalId, data)
      if (entry.heldStdout) entry.heldStdout.push(data)
      else handleStdout(data)
    })

    // A write racing the CLI's exit (e.g. the resume handshake against a session
    // that doesn't exist) fails with EPIPE; unhandled, that would crash main.
    // The exit itself is reported through the process handlers below.
    proc.stdin?.on('error', (err) => {
      slog('stdin-error', conversationId, { error: err.message })
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      queueBroadcastText('terminal:data', terminalId, data)
      streamParserService.feedStderr(terminalId, data)
    })

    proc.on('error', (err) => {
      slog('spawn-error', conversationId, { error: err.message })
      if (entry.resumeSessionId) {
        slog('replay-failed', conversationId, {
          resumeSessionId: entry.resumeSessionId,
          error: err.message
        })
      }
      entry.dead = true
      entry.idle.clear()
      this.clearInterruptFallback(entry)
      entry.permissionGate?.abort.abort()
      if (entry.mcpToken) kleronMcpService.revoke(entry.mcpToken)
      void entry.gateHook?.close()
      // Only clean up if this entry is still the active session
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.detach(terminalId)
        this.sessions.delete(conversationId)
      }
    })

    // `exit` fires when the process ends but stdout may still have buffered
    // data (thinking, text response after tool calls). Mark dead + clear timer
    // here, but defer detach/finalize to `close` so the parser sees all output.
    let exitCode = 0
    let exitSignal: NodeJS.Signals | null = null
    proc.on('exit', (code, signal) => {
      const lifetimeMs = Date.now() - entry.startedAt
      slog('exit', conversationId, { code: code ?? 0, signal, lifetimeMs })
      if (entry.resumeSessionId && (code ?? 0) !== 0) {
        slog('replay-failed', conversationId, {
          resumeSessionId: entry.resumeSessionId,
          code: code ?? 0
        })
      }
      exitCode = code ?? 0
      exitSignal = signal
      entry.dead = true
      entry.idle.clear()
      this.clearInterruptFallback(entry)
      entry.permissionGate?.abort.abort()
    })

    // Guard: only clean up parser/sessions if this entry is still the active
    // session. A retry may have already started a new session for the same
    // conversationId, in which case our entry was superseded.
    proc.on('close', () => {
      if (entry.mcpToken) kleronMcpService.revoke(entry.mcpToken)
      void entry.gateHook?.close()
      const finishClose = (
        oom?: {
          unitName: string
          memoryLimitBytes: number
          memoryPeakBytes?: number
        } | null
      ): void => {
        if (this.sessions.get(conversationId) !== entry) return
        if (oom) {
          recordAgentOom({
            role: 'claude',
            conversationId,
            unitName: oom.unitName,
            memoryLimitBytes: oom.memoryLimitBytes,
            memoryPeakBytes: oom.memoryPeakBytes
          })
          slog('oom-kill', conversationId, {
            unitName: oom.unitName,
            memoryLimitBytes: oom.memoryLimitBytes,
            memoryPeakBytes: oom.memoryPeakBytes
          })
          streamParserService.detach(terminalId, exitCode, undefined, {
            message: formatAgentOomMessage('Claude', oom.memoryLimitBytes, oom.memoryPeakBytes),
            errorCode: 'oom-kill',
            oom: {
              memoryLimitBytes: oom.memoryLimitBytes,
              ...(oom.memoryPeakBytes !== undefined && { memoryPeakBytes: oom.memoryPeakBytes })
            }
          })
        } else {
          // A turn still open, or parked on background work the CLI would have
          // resumed for, when the process ended on its own (killed, crashed, OOM)
          // never finished: report it as failed, not as a clean end.
          const unfinished =
            streamParserService.hasOpenTurn(terminalId) ||
            streamParserService.hasPendingBackgroundTasks(terminalId)
          const diedMidTurn =
            !entry.endRequested && unfinished ? diedMidTurnMessage(exitCode, exitSignal) : undefined
          if (diedMidTurn)
            slog('died-mid-turn', conversationId, { code: exitCode, signal: exitSignal })
          streamParserService.detach(terminalId, exitCode, diedMidTurn)
        }
        this.sessions.delete(conversationId)
        broadcast('terminal:exit', { id: terminalId, exitCode })
      }

      if (entry.scope && !entry.endRequested && (exitSignal || exitCode !== 0)) {
        void entry.scope
          .inspectExit({ code: exitCode, signal: exitSignal })
          .then((oom) => finishClose(oom.oomKilled ? oom : null))
          .catch(() => {
            // scope inspection failed: fall back to the standard exit handler
            finishClose(null)
          })
        return
      }
      finishClose(null)
    })
  }

  /**
   * Confirm a `--resume` spawn loaded its session before anything is sent. The
   * CLI emits `system/init` only after it reads a user message, so init can't
   * be the signal (waiting on it timed out, and the renderer then replayed the
   * whole history into a session that already had it). An `initialize` control
   * request is answered once the session is loaded, while a missing session
   * makes the CLI exit before it reads stdin. Stdout is held meanwhile and
   * replayed through `handleStdout` on success.
   */
  private confirmResume(
    entry: SessionEntry,
    handleStdout: (data: string) => void
  ): Promise<boolean> {
    const requestId = `req_init_${++this.controlReqSeq}`
    const held: string[] = []
    entry.heldStdout = held
    const { proc } = entry

    return new Promise((resolve) => {
      const settle = (loaded: boolean, reason: string): void => {
        clearTimeout(timer)
        proc.stdout?.off('data', onData)
        proc.off('exit', onEnd)
        proc.off('error', onEnd)
        entry.heldStdout = null
        slog('resume-confirm', entry.conversationId, {
          loaded,
          reason,
          ms: Date.now() - entry.startedAt
        })
        if (loaded && held.length) handleStdout(held.join(''))
        resolve(loaded)
      }
      // Runs after the main stdout listener has pushed the chunk into `held`.
      const onData = (): void => {
        if (held.join('').includes(`"request_id":"${requestId}"`)) settle(true, 'handshake')
      }
      const onEnd = (): void => settle(false, 'exited')
      // A slow CLI is still alive and resumed as far as anyone can tell, and a
      // duplicated history is worse than a slow first turn: treat it as loaded.
      const timer = setTimeout(() => settle(true, 'timeout'), RESUME_CONFIRM_TIMEOUT_MS)

      proc.stdout?.on('data', onData)
      proc.once('exit', onEnd)
      proc.once('error', onEnd)
      proc.stdin?.write(
        JSON.stringify({
          type: 'control_request',
          request_id: requestId,
          request: { subtype: 'initialize' }
        }) + '\n',
        'utf-8'
      )
    })
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }

    slog('sendUser', conversationId, { promptLength: text.length, images: images?.length ?? 0 })
    // A fallback armed while no turn is in flight (a Stop on a session parked
    // on background tasks) has no `result` coming to disarm it, so it would
    // SIGINT this new turn. Checked before this send counts as a turn.
    if (!this.hasTurnInFlight(entry)) this.clearInterruptFallback(entry)
    // A new message is new work: an exit before it ends is a death again.
    entry.endRequested = false
    entry.lastSendAt = Date.now()
    // Sent before an interrupted turn's `result` (a resend or a pushed message):
    // the chat has opened this message's bubble, which that turn's closing
    // events would otherwise close.
    streamParserService.supersedeInterruptedTurn(entry.terminalId)

    // Vision-capable models take the image(s) as inline content blocks alongside
    // the text; without images the content stays a bare string (unchanged wire
    // shape). The text block goes first so the prompt frames the attachments.
    const content = images && images.length > 0 ? [{ type: 'text', text }, ...images] : text

    const ndjson = JSON.stringify({
      type: 'user',
      message: { role: 'user', content }
    })

    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    entry.idle.reset()
    return true
  }

  /**
   * Switch the live session's permission mode via the stream-json control
   * protocol. This is how plan mode is driven: send `plan` to gate the agent
   * (it researches read-only, writes a plan file, then calls ExitPlanMode and
   * yields), and `acceptEdits` / `default` to release it once the plan is
   * approved. Verified to override `--dangerously-skip-permissions` on a
   * running session.
   */
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('setPermissionMode', conversationId, { status: 'rejected', mode })
      return false
    }
    if (entry.permissionGate && modeSkipsHost(mode)) {
      slog('setPermissionMode', conversationId, { status: 'rejected', mode, reason: 'gated' })
      return false
    }

    const requestId = `req_pm_${++this.controlReqSeq}`
    const ndjson = JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'set_permission_mode', mode }
    })
    slog('setPermissionMode', conversationId, { mode, requestId })
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    entry.idle.reset()
    return true
  }

  /**
   * Answer a `can_use_tool` control_request the CLI emitted (forwarded to the
   * renderer as an `agent:permission-request` event). Writes the matching
   * `control_response` to stdin. `request_id` MUST echo the CLI's request id.
   */
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead || entry.permissionGate) {
      slog('respondToPermission', conversationId, {
        status: 'rejected',
        requestId: decision.requestId,
        ...(entry?.permissionGate && { reason: 'gated' })
      })
      return false
    }
    // Only denials are logged: allows are the bulk of permission traffic and
    // drowned the diagnostics log (WS25-16).
    if (decision.behavior !== 'allow') {
      slog('respondToPermission', conversationId, {
        requestId: decision.requestId,
        behavior: decision.behavior
      })
    }
    this.writePermissionResponse(entry, decision)
    return true
  }

  /**
   * Answer a gated session's `can_use_tool` with its handler's decision. A
   * handler that throws denies, with the failure as the reason, so the turn
   * goes on without the tool instead of hanging on an unanswered request.
   */
  private gatePermission(entry: SessionEntry, request: PermissionRequest): void {
    const gate = entry.permissionGate
    if (!gate) return
    const { conversationId } = entry
    const { requestId } = request
    new Promise<PermissionDecision>((resolve) =>
      resolve(gate.handler({ conversationId, request, signal: gate.abort.signal }))
    )
      .catch((err: unknown): PermissionDecision => ({
        requestId,
        behavior: 'deny',
        message: `Kleron's permission check failed: ${err instanceof Error ? err.message : String(err)}`
      }))
      .then((decision) => {
        if (entry.dead) return
        // A gate answers every tool call, so only its denials are logged.
        if (decision.behavior !== 'allow') {
          slog('permission-gate', conversationId, { requestId, tool: request.toolName })
        }
        this.writePermissionResponse(entry, { ...decision, requestId })
      })
  }

  private writePermissionResponse(entry: SessionEntry, decision: PermissionDecision): void {
    const response =
      decision.behavior === 'allow'
        ? { behavior: 'allow', updatedInput: decision.updatedInput ?? {} }
        : {
            behavior: 'deny',
            message: decision.message ?? 'The user declined this action.',
            ...(decision.interrupt && { interrupt: true })
          }

    const ndjson = JSON.stringify({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: decision.requestId,
        response
      }
    })
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    entry.idle.reset()
  }

  /**
   * Halt the in-flight turn WITHOUT tearing down the session.
   *
   * The stream-json control protocol has a first-class `interrupt` subtype —
   * the CLI stops the turn and emits a `result`, leaving the process (and its
   * conversation state) alive so the very next `sendUser` continues the same
   * session. That is what makes "push a queued message" work: the turn is cut
   * short and the pushed prompt lands on the same agent, no history replay.
   *
   * SIGINT is kept only as a fallback for a CLI that ignores the request: it
   * kills the process, and the renderer recovers by replaying history into a
   * fresh session (see `stopCurrentTurn` / `streamSessionKickoff`).
   *
   * The fallback is armed only while work is in flight (`hasWorkInFlight`: a
   * sent message awaiting its `result`, an open parser turn, or a session parked
   * on background tasks). With none of those there is nothing to interrupt and
   * no `result` will come to disarm it, so the control request is still written
   * but no timer is armed.
   * `sendUser` disarms it only when no turn is in flight (`hasTurnInFlight`):
   * a Stop on a session parked on background tasks gets no `result`, so the
   * timer would otherwise SIGINT the next message. While a turn is in flight it
   * stays armed: a pushed message is sent right after the interrupt, before the
   * interrupted turn's `result`, and a CLI that ignored the interrupt must still
   * be SIGINTed.
   *
   * With a turn in flight (`hasTurnInFlight`) the parser also drops that turn's
   * remaining start and content through its `result` (`markTurnInterrupted`).
   * The chat has already closed the turn, and the CLI may start it only now: a
   * late `turn:start` would open a phantom bubble. Its closing events pass
   * unless `sendUser` sends a newer message first, whose bubble they would close.
   */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return

    const requestId = `req_int_${++this.controlReqSeq}`
    const ndjson = JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'interrupt' }
    })
    const turnInFlight = this.hasWorkInFlight(entry)
    // The chat closes the turn at Stop, so the turn's late start and content
    // must not reach it. Only when a `result` will come to end the drop: never
    // on a session that is idle or only parked on background tasks.
    const dropTurn = this.hasTurnInFlight(entry)
    slog('interrupt', conversationId, {
      requestId,
      ...(!turnInFlight && { fallback: 'skipped-no-turn' }),
      ...(dropTurn && { dropTurn })
    })
    if (dropTurn) streamParserService.markTurnInterrupted(entry.terminalId)
    // You stopped it: an exit before its `result` is that Stop, not a death.
    if (turnInFlight) entry.endRequested = true
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')

    this.clearInterruptFallback(entry)
    // No turn in flight: the CLI has nothing to interrupt and will never emit a
    // `result`, so an armed timer would outlive the interrupt and SIGINT the
    // NEXT turn the user sends.
    if (!turnInFlight) return
    entry.interruptFallback = setTimeout(() => {
      entry.interruptFallback = null
      if (entry.dead) return
      slog('interrupt-fallback-sigint', conversationId, { requestId })
      entry.proc.kill('SIGINT')
    }, INTERRUPT_FALLBACK_MS)
  }

  /**
   * Is there anything an `interrupt` could act on? True when any of:
   * - a message was sent and its `result` has not been seen (`lastSendAt`; covers
   *   the window between `sendUser` and the CLI's `system/init`);
   * - the parser has an open turn (covers turns the CLI starts by itself after a
   *   background task finishes);
   * - the session is parked on background tasks (Stop there ends the process via
   *   the fallback; the idle timer uses the same check).
   */
  private hasWorkInFlight(entry: SessionEntry): boolean {
    return (
      this.hasTurnInFlight(entry) || streamParserService.hasPendingBackgroundTasks(entry.terminalId)
    )
  }

  /** A sent message awaits its `result`, or the parser has an open turn. */
  private hasTurnInFlight(entry: SessionEntry): boolean {
    return entry.lastSendAt != null || streamParserService.hasOpenTurn(entry.terminalId)
  }

  stop(conversationId: string, reason: SessionStopReason): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return

    recordSessionStop({
      conversationId,
      reason,
      lifetimeMs: Date.now() - entry.startedAt,
      turnRunning: this.hasWorkInFlight(entry)
    })
    entry.endRequested = true
    entry.idle.clear()
    this.clearInterruptFallback(entry)
    // Session end: revoke the bridge AND drop per-conversation tool state
    // (bound card, task counter, preview grants, delegate jobs), like http-agentic.
    // Here, not on process close: a superseded process can close after a
    // replacement session for the same conversation has already started.
    releaseSessionMcp(conversationId)

    if (!entry.dead) {
      // Close stdin to signal EOF, then give the process time to drain stdout
      entry.proc.stdin?.end()

      const killTimeout = setTimeout(() => {
        if (!entry.dead) {
          entry.proc.kill('SIGTERM')
        }
      }, 5000)

      entry.proc.once('exit', () => {
        clearTimeout(killTimeout)
      })
    }
  }

  /** Disarm a pending interrupt fallback so it can't SIGINT a settled session. */
  private clearInterruptFallback(entry: SessionEntry): void {
    if (!entry.interruptFallback) return
    clearTimeout(entry.interruptFallback)
    entry.interruptFallback = null
  }

  isAlive(conversationId: string): boolean {
    return this.sessions.isAlive(conversationId)
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId, 'app-quit')
  }

  // -------------------------------------------------------------------------
  // Idle timer
  // -------------------------------------------------------------------------

  /** Whether the Delegator is enabled (guards the append-system-prompt steer). */
  private delegatorEnabled(): boolean {
    try {
      return settingsService.get('agents.delegator.enabled') as boolean
    } catch {
      // setting unreadable: the Delegator stays off
      return false
    }
  }

  /** How hard to steer Claude toward the delegate tools (falls back to `insist`). */
  private delegatorAssertiveness(): DelegatorAssertiveness {
    try {
      const v = settingsService.get('agents.delegator.assertiveness') as DelegatorAssertiveness
      if (v === 'suggest' || v === 'encourage' || v === 'insist' || v === 'force') return v
      return 'insist'
    } catch {
      // setting unreadable: fall back to the documented default
      return 'insist'
    }
  }

  /** Whether the parser shows reply deltas (`chat.claudeStreamReplies`, default on). */
  private streamRepliesEnabled(): boolean {
    try {
      return settingsService.get('chat.claudeStreamReplies') !== false
    } catch {
      // setting unreadable: fall back to the default (on)
      return true
    }
  }

  /** Whether agents may drive the preview (guards the self-review steer). */
  private previewControlEnabled(): boolean {
    try {
      return settingsService.get('agents.preview.control') as boolean
    } catch {
      // setting unreadable: fall back to the default (on)
      return true
    }
  }

  /** Whether the preview target folder is one an agent may start (see previewTarget). */
  private previewTargetTrusted(): boolean {
    try {
      const root = getPreviewTargetRoot()
      return root ? describePreviewTarget(root).trusted : false
    } catch {
      // no resolvable preview target: treat as untrusted
      return false
    }
  }

  private idleTimerFor(conversationId: string, terminalId: string): IdleTimer {
    const startedAt = Date.now()
    const timeoutMinutes = (): number => settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    return this.sessions.idleTimer(conversationId, {
      timeoutMs: () => timeoutMinutes() * 60 * 1000,
      // A session parked on background work (a run_in_background Bash / sub-agent)
      // is silent — no stdout — but the CLI will auto-resume when the task
      // completes. Reaping it here would destroy that recovery, so defer: re-arm
      // the timer and let the task's completion stdout reset it normally.
      busy: () => streamParserService.hasPendingBackgroundTasks(terminalId),
      onDeferred: () =>
        slog('idle-timeout-deferred', conversationId, {
          timeoutMinutes: timeoutMinutes(),
          reason: 'pending-background-tasks'
        }),
      onExpire: () => {
        slog('idle-timeout', conversationId, {
          timeoutMinutes: timeoutMinutes(),
          lifetimeMs: Date.now() - startedAt
        })
        broadcast('stream:idle-end', { conversationId, terminalId })
        this.stop(conversationId, 'idle')
      }
    })
  }
}

export const claudeStreamSessionService = new ClaudeStreamSessionService()
