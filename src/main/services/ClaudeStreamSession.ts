// Sessions are keyed by conversationId, and stdin stays open for multi-turn NDJSON input.

import { StringDecoder } from 'node:string_decoder'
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
import type { PermissionRequest, RewindTarget } from '@shared/streamEvents'

export interface StreamSessionStartOpts {
  conversationId: string
  cwd: string
  /**
   * Binds the session's Kleron tools to this PM root instead of the window's open project. Unset
   * for every interactive chat.
   */
  projectRoot?: string
  model?: string
  effort?: string
  resumeSessionId?: string
  /**
   * With `resumeSessionId`: fork that session instead of continuing it. The new session gets the
   * history under a new id and the original is left as it was (Continue in chat). Claude and Kiro
   * only.
   */
  forkSession?: boolean
  /** With `forkSession`: cut the fork off after this entry. Claude only. */
  rewind?: RewindTarget
  /**
   * Answers every permission request main-side. The session then never broadcasts a card, refuses
   * renderer replies and refuses any mode that skips the host. Only Claude and Kiro sessions
   * accept one.
   */
  permissionHandler?: PermissionHandler
  /**
   * Routes every tool call through this gate before it runs: a PreToolUse hook with a wildcard
   * matcher is the primary check, and the session's `can_use_tool` requests are answered from the
   * same gate as the backup. A gate that cannot be attached fails `start`.
   */
  toolGate?: ToolGate
  /**
   * The question being retried. Claude confirms that it is up, since the old answer goes once the
   * question is sent. HTTP brands, which read the chat from the database, stop before it.
   */
  retryOfMessageId?: string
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
   * Armed by `interrupt()` only while work is in flight: SIGINTs the process if the in-band
   * request does not end the turn. Cleared by `result`, exit, `stop()`, or `sendUser` with no turn
   * in flight. Never armed when idle: no `result` would disarm it.
   */
  interruptFallback: ReturnType<typeof setTimeout> | null
  /**
   * Set while a `--resume` spawn is being confirmed (see `confirmResume`):
   * stdout collects here instead of reaching the parser, so a failed resume's
   * error result never shows up in the chat.
   */
  heldStdout: string[] | null
  /** `stopTask` requests waiting for the CLI's answer, by request id. */
  taskStops: Map<string, (error?: Error) => void>
  /** The unfinished last line of stdout, kept only while `taskStops` has entries. */
  taskStopTail: string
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

/** The CLI answers a `stop_task` at once; past this it isn't going to. */
const STOP_TASK_TIMEOUT_MS = 10_000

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

// Delegator guidance (`delegate/delegatorGuidance.ts`) is injected only with the delegator on and
// the MCP bridge attached. Claude weights system-prompt steers over tool descriptions. It scales
// with `agents.delegator.assertiveness`; `force` also disables the native `Task` tool at spawn.

// Injected only when the bridge attached and agents may drive the preview. Claude ignores MCP tool
// descriptions and otherwise edits UI without checking it, so this is a standing self-review
// instruction. An admitted "couldn't verify" beats a confident wrong "looks good".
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
      this.stop(conversationId, 'superseded')
      existing.dead = true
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
      taskStops: new Map(),
      taskStopTail: '',
      permissionGate,
      gateHook
    }

    this.sessions.set(conversationId, entry)
    const handleStdout = this.stdoutHandler(entry)
    this.watchProcess(entry, handleStdout)
    entry.idle.reset()

    const mustConfirm = !!resumeSessionId || !!opts.retryOfMessageId
    if (mustConfirm && !(await this.confirmStart(entry, handleStdout))) {
      // The renderer sees isAlive() false: it starts a resume again fresh, and gives up a retry.
      slog('replay-failed', conversationId, { resumeSessionId, reason: 'no-handshake' })
    }

    return terminalId
  }

  /**
   * The CLI's argv: stream flags, model and resume, the tool gate's hook (attached before anything
   * else, so a gate that cannot be set up fails the start with nothing to clean up), the Kleron
   * MCP bridge and the system-prompt steers.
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
    if (resumeSessionId) args.push(...resumeFlags(resumeSessionId, opts.forkSession, opts.rewind))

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
      // Steers go in ONE `--append-system-prompt`, since a repeated flag keeps only its last value
      // and would drop the earlier steers. Only with the bridge, so they never reference tools
      // that aren't exposed.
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
    // Workspace awareness, only for a multi-root workspace. Joins the one `--append-system-prompt`
    // with the other steers, since a repeated flag drops all but its last value. A bound session
    // skips it: the window's folders aren't the ones it works in.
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
    // Standing instruction to verify user-visible changes, only when agents may drive the preview
    // and the target folder is a web app or has a saved config. Computed at spawn, so a later repo
    // switch can make it stale; the start tool's refusal is the backstop.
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
      if (entry.taskStops.size) this.settleTaskStops(entry, data)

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

      // Timing: sendUser to result is the model round-trip for that turn, cleared after the first
      // hit. A cheap substring check per chunk, not per char. `result` is also the turn-ended
      // signal, so an in-flight interrupt landed in-band: disarm its SIGINT fallback and keep the
      // session alive.
      if (/"type"\s*:\s*"result"/.test(data)) {
        if (entry.lastSendAt != null && !streamParserService.isAwaitingReply(terminalId)) {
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
    const stdoutDecoder = new StringDecoder('utf8')
    const stderrDecoder = new StringDecoder('utf8')
    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = stdoutDecoder.write(chunk)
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
      const data = stderrDecoder.write(chunk)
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
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.detach(terminalId)
        this.sessions.delete(conversationId)
      }
    })

    // The tasks end with the process, so a request still open got what it asked for.
    proc.on('exit', () => entry.taskStops.forEach((settle) => settle()))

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
        } | null,
        oomRuledOut = false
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
            !entry.endRequested && unfinished
              ? {
                  message: diedMidTurnMessage(exitCode, exitSignal),
                  signal: exitSignal,
                  oomRuledOut
                }
              : undefined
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
          .then((oom) => finishClose(oom.oomKilled ? oom : null, !!oom.unitResult))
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
   * Confirms a spawn is up, and a `--resume` loaded its session, before anything is sent. Asks with
   * `initialize`, since `system/init` only follows a user message. A missing session exits first.
   * Held stdout is replayed through `handleStdout`.
   */
  private confirmStart(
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
          ms: Date.now() - entry.startedAt,
          // The CLI's own reason, such as a rewind it won't do.
          ...(!loaded && { output: held.join('').slice(-300) })
        })
        if (loaded && held.length) handleStdout(held.join(''))
        resolve(loaded)
      }
      // Runs after the main stdout listener has pushed the chunk into `held`.
      const onData = (): void => {
        if (held.join('').includes(`"request_id":"${requestId}"`)) settle(true, 'handshake')
      }
      const onEnd = (): void => {
        // Before the caller's `await` returns: `close` can follow `exit` in the same tick, and
        // reports a session that is still listed as a crash in the chat.
        this.sessions.deleteIfCurrent(entry.conversationId, entry)
        settle(false, 'exited')
      }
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

  sendUser(
    conversationId: string,
    text: string,
    images?: AgentImageBlock[],
    messageId?: string
  ): boolean {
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
    streamParserService.messageSent(entry.terminalId, text)
    streamParserService.beginTurn(entry.terminalId)

    // Vision-capable models take the image(s) as inline content blocks alongside
    // the text; without images the content stays a bare string (unchanged wire
    // shape). The text block goes first so the prompt frames the attachments.
    const content = images && images.length > 0 ? [{ type: 'text', text }, ...images] : text

    const ndjson = JSON.stringify({
      type: 'user',
      ...(messageId && { uuid: messageId }),
      message: { role: 'user', content }
    })

    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    entry.idle.reset()
    return true
  }

  /**
   * Switches the live permission mode through the control protocol, which drives plan mode: `plan`
   * gates the agent until the plan is approved, then `acceptEdits` or `default` releases it.
   * Verified to override `--dangerously-skip-permissions` on a running session.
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
    // Only denials are logged: allows are the bulk of permission traffic and drowned the
    // diagnostics log.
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
   * Halts the turn but keeps the session: `interrupt` makes the CLI emit a `result`. SIGINT is the
   * fallback for a CLI that ignores it, armed only with work in flight and kept armed while that
   * turn runs, even after a new send. A late `turn:start` is dropped, or it opens a phantom bubble.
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
   * Asks the CLI to stop one background task. Rejects when it refuses or doesn't answer; the row
   * ends on the CLI's own `task_notification`, never on this answer.
   */
  stopTask(conversationId: string, taskId: string): Promise<void> {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      return Promise.reject(new Error("The agent's session has ended."))
    }
    const requestId = `req_task_${++this.controlReqSeq}`
    slog('stop-task', conversationId, { requestId, taskId })
    return new Promise((resolve, reject) => {
      const settle = (error?: Error): void => {
        clearTimeout(timer)
        entry.taskStops.delete(requestId)
        if (!entry.taskStops.size) entry.taskStopTail = ''
        if (error) {
          slog('stop-task-failed', conversationId, { requestId, taskId, error: error.message })
          reject(error)
        } else resolve()
      }
      const timer = setTimeout(
        () => settle(new Error("The agent didn't answer the request to stop it.")),
        STOP_TASK_TIMEOUT_MS
      )
      entry.taskStops.set(requestId, settle)
      entry.proc.stdin?.write(
        JSON.stringify({
          type: 'control_request',
          request_id: requestId,
          request: { subtype: 'stop_task', task_id: taskId }
        }) + '\n',
        'utf-8'
      )
    })
  }

  private settleTaskStops(entry: SessionEntry, data: string): void {
    const lines = (entry.taskStopTail + data).split('\n')
    entry.taskStopTail = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.includes('"control_response"')) continue
      const response = parseJsonLine<{
        response?: { subtype?: string; request_id?: string; error?: string }
      }>(line.trim())?.response
      entry.taskStops.get(response?.request_id ?? '')?.(
        response?.subtype === 'error'
          ? new Error(response.error || 'The agent refused to stop it.')
          : undefined
      )
    }
  }

  /**
   * Is there anything an `interrupt` could act on: a sent message awaiting its `result`
   * (`lastSendAt`, which covers the window before `system/init`), an open parser turn (turns the
   * CLI starts itself after a background task), or a session parked on background tasks.
   */
  private hasWorkInFlight(entry: SessionEntry): boolean {
    return (
      this.hasTurnInFlight(entry) || streamParserService.hasPendingBackgroundTasks(entry.terminalId)
    )
  }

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
    // Session end: drops the bridge and per-conversation tool state (bound card, task counter,
    // preview grants, delegate jobs). It happens here, not on process close, since a superseded
    // process can close after its replacement has started.
    releaseSessionMcp(conversationId)

    if (!entry.dead) {
      // Close stdin to signal EOF, then give the process time to drain stdout
      entry.proc.stdin?.end()

      // Not gated on `dead`: a superseded entry is dead while its process may still run.
      const killTimeout = setTimeout(() => entry.proc.kill('SIGTERM'), 5000)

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

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId, 'app-quit')
  }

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

  private previewControlEnabled(): boolean {
    try {
      return settingsService.get('agents.preview.control') as boolean
    } catch {
      // setting unreadable: fall back to the default (on)
      return true
    }
  }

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
      // A session parked on background work (a `run_in_background` Bash or sub-agent) is silent,
      // but the CLI auto-resumes when the task completes. Reaping it would destroy that recovery,
      // so the timer is re-armed.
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
