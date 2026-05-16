// ClaudeStreamSession — registry of long-lived Claude stream-json processes
// keyed by conversationId. Spawns `claude` with streamInputFlags, attaches
// StreamParserService, and keeps stdin open for multi-turn NDJSON input.

import { BrowserWindow } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { streamParserService } from './StreamParserService'
import { settingsService } from './SettingsService'
import { resolveLoginShellPATH } from './shells'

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
}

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
  '--dangerously-skip-permissions'
]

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

export class ClaudeStreamSessionService {
  private sessions = new Map<string, SessionEntry>()
  private window: BrowserWindow | null = null

  setWindow(win: BrowserWindow): void {
    this.window = win
  }

  start(opts: StreamSessionStartOpts): string {
    const { conversationId, cwd, model, effort, resumeSessionId } = opts

    const existing = this.sessions.get(conversationId)
    if (existing) {
      // Mark dead immediately so the old process's stdout/stderr handlers
      // stop feeding data into the (about-to-be-replaced) parser.
      existing.dead = true
      this.stop(conversationId)
    }

    const terminalId = makeTerminalId(conversationId)

    const args: string[] = [...STREAM_INPUT_FLAGS]
    if (model) args.push('--model', model)
    if (effort) args.push('--effort', effort)
    if (resumeSessionId) args.push('--resume', resumeSessionId)

    if (resumeSessionId) {
      slog('replay-attempted', conversationId, { resumeSessionId, model })
    }
    slog('spawn', conversationId, { terminalId, model, effort, resumeSessionId })

    streamParserService.attach(terminalId, 'claude', 'claude', 'stream-session')

    const proc = spawn('claude', args, {
      cwd,
      env: buildEnv(),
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
      startedAt: Date.now()
    }

    this.sessions.set(conversationId, entry)

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('terminal:data', { id: terminalId, data })
      }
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

      this.resetIdleTimer(conversationId)
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('terminal:data', { id: terminalId, data })
      }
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
    })

    // Guard: only clean up parser/sessions if this entry is still the active
    // session. A retry may have already started a new session for the same
    // conversationId, in which case our entry was superseded.
    proc.on('close', () => {
      if (this.sessions.get(conversationId) === entry) {
        streamParserService.detach(terminalId)
        this.sessions.delete(conversationId)
      }
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('terminal:exit', { id: terminalId, exitCode })
      }
    })

    this.resetIdleTimer(conversationId)

    return terminalId
  }

  sendUser(conversationId: string, text: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return
    }

    slog('sendUser', conversationId, { promptLength: text.length })

    const ndjson = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: text }
    })

    entry.proc.stdin?.write(ndjson + '\n', 'utf-8')
    this.resetIdleTimer(conversationId)
  }

  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return

    slog('interrupt', conversationId)
    entry.proc.kill('SIGINT')
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return

    slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    this.clearIdleTimer(entry)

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

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return

    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      slog('idle-timeout', conversationId, {
        timeoutMinutes,
        lifetimeMs: Date.now() - entry.startedAt
      })

      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('stream:idle-end', {
          conversationId,
          terminalId: entry.terminalId
        })
      }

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
