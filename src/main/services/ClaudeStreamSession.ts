// ClaudeStreamSession — registry of long-lived Claude stream-json processes
// keyed by conversationId. Spawns `claude` with streamInputFlags, attaches
// StreamParserService, and keeps stdin open for multi-turn NDJSON input.

import { spawn, type ChildProcess } from 'child_process'
import { streamParserService } from './StreamParserService'
import { settingsService } from './SettingsService'
import { resolveLoginShellPATH } from './shells'
import { resolveAgentCwd } from '../util/resolveCwd'
import { broadcast } from './windowBroadcast'
import { kleronMcpService } from './KleronMcpService'
import { getWorkspaceSteer } from './projectState'
import { getAdapter } from '../../shared/adapters'
import type { DelegatorAssertiveness } from '../../shared/settings/types'
import type { AgentImageBlock } from '@shared/agentImages'

// ---------------------------------------------------------------------------
// IPC batching — coalesce rapid stdout chunks into one message per event loop
// turn so the renderer's event loop isn't flooded during high-throughput turns.
// ---------------------------------------------------------------------------

const _pendingStreamData = new Map<string, string>()
let _streamFlushScheduled = false

function _flushStreamData(): void {
  _streamFlushScheduled = false
  if (_pendingStreamData.size === 0) return
  for (const [id, data] of _pendingStreamData) {
    broadcast('terminal:data', { id, data })
  }
  _pendingStreamData.clear()
}

function _sendStreamTerminalData(id: string, data: string): void {
  const existing = _pendingStreamData.get(id)
  _pendingStreamData.set(id, existing ? existing + data : data)
  if (!_streamFlushScheduled) {
    _streamFlushScheduled = true
    setImmediate(_flushStreamData)
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StreamSessionStartOpts {
  conversationId: string
  cwd: string
  model?: string
  effort?: string
  resumeSessionId?: string
}

interface SessionEntry {
  conversationId: string
  terminalId: string
  proc: ChildProcess
  sessionId: string | undefined
  idleTimer: ReturnType<typeof setTimeout> | null
  dead: boolean
  resumeSessionId: string | undefined
  startedAt: number
  /** Timestamp of the first system/init seen — used to measure CLI+MCP boot. */
  initAt: number | undefined
  /** Timestamp of the most recent sendUser — used to measure model round-trip. */
  lastSendAt: number | undefined
  /** Kleron MCP bridge session token — revoked when the session ends. */
  mcpToken: string | undefined
  /**
   * Armed by `interrupt()`: SIGINTs the process if the in-band control request
   * didn't end the turn in time. Cleared when the turn's `result` arrives.
   */
  interruptFallback: ReturnType<typeof setTimeout> | null
}

/**
 * Grace period for an in-band `interrupt` control request to land a `result`
 * before falling back to SIGINT. Generous enough to cover a tool call the agent
 * is mid-way through; short enough that a stuck turn still dies promptly.
 */
const INTERRUPT_FALLBACK_MS = 4000

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[ClaudeStreamSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const STREAM_INPUT_FLAGS = [
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  // Route permission decisions over the stream-json control protocol instead of
  // bypassing them. The CLI emits a `can_use_tool` control_request per gated
  // tool (and for AskUserQuestion / ExitPlanMode), which we forward to the
  // renderer and answer with a `control_response`. Verified on claude 2.1.156:
  // this is the only flag needed — no `--permission-mode` (acceptEdits /
  // bypassPermissions never emit system/init over this transport) and no
  // initialize handshake. The session starts in `default` mode; the renderer
  // drives auto-approve (Auto), prompt (Default), or `set_permission_mode plan`.
  '--permission-prompt-tool',
  'stdio'
]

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
// is the ONLY offload path left. Keyed by level; `suggest` has no entry.
const DELEGATOR_GUIDANCE: Record<'encourage' | 'insist' | 'force', string> = {
  encourage:
    'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). ' +
    'For read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
    'docs, logs, or directories — prefer calling kleron_delegate to run it on a cheaper model and ' +
    'await the result, INSTEAD OF reading that content yourself or spawning a subagent. It keeps ' +
    'the raw content out of your context and costs a fraction of doing it yourself. Preload the ' +
    'relevant files/wikiDocs on the call. Reserve your own reading and subagents for work that ' +
    'genuinely needs your full capability (reasoning, writing code, multi-step judgment).',
  insist:
    'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). You MUST ' +
    'route read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
    'docs, logs, or directories — through kleron_delegate: preload the relevant files/wikiDocs, ' +
    'call it to run on a cheaper model, then await the result. Do NOT read that content yourself ' +
    'and do NOT spawn a subagent for it — that wastes your context and costs far more. Reserve ' +
    'your own reading and subagents ONLY for work that genuinely needs your full capability ' +
    '(reasoning, writing code, multi-step judgment).',
  force:
    'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await), and your ' +
    'native subagent (Task) tool is DISABLED — kleron_delegate is your only way to offload work. ' +
    'You MUST route all read-and-digest work — reading, summarizing, extracting from, or searching ' +
    'large files, docs, logs, or directories — through kleron_delegate: preload the relevant ' +
    'files/wikiDocs, call it to run on a cheaper model, then await the result. Do NOT read that ' +
    'content yourself — it wastes your context and costs far more. Reserve your own reading ONLY ' +
    'for work that genuinely needs your full capability (reasoning, writing code, multi-step judgment).'
}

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
  'returns its URL), give HMR a moment, then screenshot it (kleron_preview_screenshot) to see what ' +
  'actually rendered and read kleron_preview_console for errors, and iterate until it looks right. ' +
  'If you cannot verify — no dev server, the preview will not start, or the page is broken — say so ' +
  'plainly rather than claiming success.'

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

// ---------------------------------------------------------------------------
// ClaudeStreamSessionService
// ---------------------------------------------------------------------------

/** Permission modes the Claude CLI accepts via a `set_permission_mode` control request. */
export type ClaudePermissionMode = 'plan' | 'acceptEdits' | 'default' | 'bypassPermissions'

/**
 * Host decision answering a `can_use_tool` control_request.
 *
 * - `allow` runs the tool. `updatedInput` overrides the tool's input — for
 *   AskUserQuestion this is how the user's selection is injected (an `answers`
 *   map keyed by question text → chosen label, plus optional `annotations`).
 * - `deny` blocks the tool. `message` is shown to the agent (e.g. plan-mode
 *   rejection feedback). `interrupt: true` also halts the current turn.
 */
export interface PermissionDecision {
  requestId: string
  behavior: 'allow' | 'deny'
  updatedInput?: Record<string, unknown>
  message?: string
  interrupt?: boolean
}

export class ClaudeStreamSessionService {
  private sessions = new Map<string, SessionEntry>()
  /** Monotonic id source for outbound control requests (no time/random needed). */
  private controlReqSeq = 0

  async start(opts: StreamSessionStartOpts): Promise<string> {
    const { conversationId, model, effort, resumeSessionId } = opts
    // Empty cwd (project-less welcome chat) → run in the user's home directory.
    const cwd = resolveAgentCwd(opts.cwd)

    const existing = this.sessions.get(conversationId)
    if (existing) {
      existing.dead = true
      this.stop(conversationId)
    }

    const terminalId = makeTerminalId(conversationId)

    const args: string[] = [...STREAM_INPUT_FLAGS]
    if (model) args.push('--model', model)
    if (effort) args.push('--effort', effort)
    if (resumeSessionId) args.push('--resume', resumeSessionId)

    // Kleron MCP bridge — ephemeral per-spawn attachment (argv-only; nothing
    // persisted to the user's Claude config). Best-effort: a bridge failure
    // must never block the chat session itself.
    let mcpToken: string | undefined
    let mcpEnv: Record<string, string> | undefined
    if (settingsService.get('agents.mcp.enabled')) {
      try {
        const adapter = getAdapter('claude')
        const endpoint = await kleronMcpService.issueSession({
          conversationId,
          brand: 'claude',
          agentLabel: 'claude',
          transport: 'stream-session',
          terminalId
        })
        mcpToken = endpoint.sessionToken
        args.push(...adapter.mcpInjection.buildArgs(endpoint))
        if (settingsService.get('agents.mcp.strictClaudeConfig')) {
          args.push('--strict-mcp-config')
        }
        mcpEnv = adapter.mcpInjection.buildEnv?.(endpoint)
      } catch (err) {
        slog('mcp-inject-failed', conversationId, { error: String(err) })
      }
    }

    // System-prompt steers — the real lever for redirecting Claude's priors (it
    // weights these far above tool descriptions). Gated on mcpToken so we never
    // reference tools that aren't exposed. Collected into ONE
    // --append-system-prompt because a repeated flag keeps only its last value,
    // which would drop whichever steer was pushed first.
    if (mcpToken) {
      const steers: string[] = []
      // Workspace awareness (WS19-15): only when the workspace is multi-root, so
      // single-folder sessions are unchanged. Combines with the other steers in
      // the one --append-system-prompt below (a repeated flag drops all but its
      // last value), so it never clobbers the delegator/preview steers.
      const workspaceSteer = getWorkspaceSteer()
      if (workspaceSteer) steers.push(workspaceSteer)
      // Delegator: strength user-tunable via agents.delegator.assertiveness —
      // `suggest` injects nothing, `force` also disables the native Task tool.
      if (this.delegatorEnabled()) {
        const level = this.delegatorAssertiveness()
        if (level !== 'suggest') steers.push(DELEGATOR_GUIDANCE[level])
        if (level === 'force') args.push('--disallowedTools', 'Task')
      }
      // Preview self-review loop (WS18-5): standing instruction to verify
      // user-visible changes, only when agents may actually drive the preview.
      if (this.previewControlEnabled()) steers.push(PREVIEW_GUIDANCE)
      if (steers.length) args.push('--append-system-prompt', steers.join('\n\n'))
    }

    if (resumeSessionId) {
      slog('replay-attempted', conversationId, { resumeSessionId, model })
    }
    slog('spawn', conversationId, { terminalId, model, effort, resumeSessionId })

    streamParserService.attach(terminalId, 'claude', 'claude', 'stream-session', model)

    const proc = spawn('claude', args, {
      cwd,
      env: { ...buildEnv(), ...mcpEnv },
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const entry: SessionEntry = {
      conversationId,
      terminalId,
      proc,
      sessionId: undefined,
      idleTimer: null,
      dead: false,
      resumeSessionId,
      startedAt: Date.now(),
      initAt: undefined,
      lastSendAt: undefined,
      mcpToken,
      interruptFallback: null
    }

    this.sessions.set(conversationId, entry)

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      _sendStreamTerminalData(terminalId, data)
      streamParserService.feed(terminalId, data)

      // Extract session_id from system/init events in the raw stream
      if (!entry.sessionId && data.includes('"session_id"')) {
        try {
          for (const line of data.split('\n')) {
            const trimmed = line.trim()
            if (!trimmed.startsWith('{')) continue
            const obj = JSON.parse(trimmed)
            if (obj.type === 'system' && obj.subtype === 'init' && obj.session_id) {
              entry.sessionId = obj.session_id
            }
          }
        } catch {
          // Not valid JSON yet — the brace-counting parser in StreamParserService
          // handles partial chunks; we only need best-effort extraction here.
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

      this.resetIdleTimer(conversationId)
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      _sendStreamTerminalData(terminalId, data)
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
      this.clearIdleTimer(entry)
      this.clearInterruptFallback(entry)
      if (entry.mcpToken) kleronMcpService.revoke(entry.mcpToken)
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
    proc.on('exit', (code) => {
      const lifetimeMs = Date.now() - entry.startedAt
      slog('exit', conversationId, { code: code ?? 0, lifetimeMs })
      if (entry.resumeSessionId && (code ?? 0) !== 0) {
        slog('replay-failed', conversationId, {
          resumeSessionId: entry.resumeSessionId,
          code: code ?? 0
        })
      }
      exitCode = code ?? 0
      entry.dead = true
      this.clearIdleTimer(entry)
      this.clearInterruptFallback(entry)
    })

    // Guard: only clean up parser/sessions if this entry is still the active
    // session. A retry may have already started a new session for the same
    // conversationId, in which case our entry was superseded.
    proc.on('close', () => {
      if (entry.mcpToken) kleronMcpService.revoke(entry.mcpToken)
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.detach(terminalId, exitCode)
        this.sessions.delete(conversationId)
        broadcast('terminal:exit', { id: terminalId, exitCode })
      }
    })

    this.resetIdleTimer(conversationId)

    return terminalId
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }

    slog('sendUser', conversationId, { promptLength: text.length, images: images?.length ?? 0 })
    entry.lastSendAt = Date.now()

    // Vision-capable models take the image(s) as inline content blocks alongside
    // the text; without images the content stays a bare string (unchanged wire
    // shape). The text block goes first so the prompt frames the attachments.
    const content = images && images.length > 0 ? [{ type: 'text', text }, ...images] : text

    const ndjson = JSON.stringify({
      type: 'user',
      message: { role: 'user', content }
    })

    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    this.resetIdleTimer(conversationId)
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

    const requestId = `req_pm_${++this.controlReqSeq}`
    const ndjson = JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'set_permission_mode', mode }
    })
    slog('setPermissionMode', conversationId, { mode, requestId })
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    this.resetIdleTimer(conversationId)
    return true
  }

  /**
   * Answer a `can_use_tool` control_request the CLI emitted (forwarded to the
   * renderer as an `agent:permission-request` event). Writes the matching
   * `control_response` to stdin. `request_id` MUST echo the CLI's request id.
   */
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('respondToPermission', conversationId, {
        status: 'rejected',
        requestId: decision.requestId
      })
      return false
    }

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
    slog('respondToPermission', conversationId, {
      requestId: decision.requestId,
      behavior: decision.behavior
    })
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    this.resetIdleTimer(conversationId)
    return true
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
    slog('interrupt', conversationId, { requestId })
    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')

    this.clearInterruptFallback(entry)
    entry.interruptFallback = setTimeout(() => {
      entry.interruptFallback = null
      if (entry.dead) return
      slog('interrupt-fallback-sigint', conversationId, { requestId })
      entry.proc.kill('SIGINT')
    }, INTERRUPT_FALLBACK_MS)
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return

    slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    this.clearIdleTimer(entry)
    this.clearInterruptFallback(entry)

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
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  // -------------------------------------------------------------------------
  // Idle timer
  // -------------------------------------------------------------------------

  /** Whether the Delegator is enabled (guards the append-system-prompt steer). */
  private delegatorEnabled(): boolean {
    try {
      return settingsService.get('agents.delegator.enabled') as boolean
    } catch {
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
      return 'insist'
    }
  }

  /** Whether agents may drive the preview (guards the self-review steer). */
  private previewControlEnabled(): boolean {
    try {
      return settingsService.get('agents.preview.control') as boolean
    } catch {
      return true
    }
  }

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return

    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // A session parked on background work (a run_in_background Bash / sub-agent)
      // is silent — no stdout — but the CLI will auto-resume when the task
      // completes. Reaping it here would destroy that recovery, so defer: re-arm
      // the timer and let the task's completion stdout reset it normally.
      if (streamParserService.hasPendingBackgroundTasks(entry.terminalId)) {
        slog('idle-timeout-deferred', conversationId, {
          timeoutMinutes,
          reason: 'pending-background-tasks'
        })
        this.resetIdleTimer(conversationId)
        return
      }

      slog('idle-timeout', conversationId, {
        timeoutMinutes,
        lifetimeMs: Date.now() - entry.startedAt
      })

      broadcast('stream:idle-end', {
        conversationId,
        terminalId: entry.terminalId
      })

      this.stop(conversationId)
    }, timeoutMs)
  }

  private clearIdleTimer(entry: SessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const claudeStreamSessionService = new ClaudeStreamSessionService()
