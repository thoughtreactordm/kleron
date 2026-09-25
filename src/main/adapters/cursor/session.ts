// CursorExecSession — multi-turn Cursor chat over the `agent` CLI with
// `--resume <sessionId>`. Like Codex, there is NO live process between turns:
// turn 1 spawns `agent -p --force ...` and captures the session_id from the
// system/init event; later turns spawn `agent --resume <sessionId> ...`.
//
// MCP attachment is via the workspace's `.cursor/mcp.json` — the one Kleron
// integration that writes into the user's project. The agent CLI only reads
// MCP servers from there or `~/.cursor/mcp.json` (CURSOR_CONFIG_DIR does not
// carry it; a HOME override would break the agent's own shell commands), so
// the `kleron` entry is merged in (other servers preserved), auto-approved via
// `--approve-mcps`, and removed on stop.
//
// One fixed `kleron` key, deliberately: Cursor connects to EVERY server in the
// file, so per-session keys would wire two chats in one folder to each other's
// bridges. Instead each session owns the entry by its URL: it re-asserts its
// URL before every turn's spawn (the CLI re-reads the file per turn) and only
// removes the entry while it is still its own.

import { spawn, type ChildProcess } from 'child_process'
import { writeFile, readFile, rm, mkdir } from 'fs/promises'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { streamParserService } from '../../services/StreamParserService'
import { settingsService } from '../../services/SettingsService'
import { resolveLoginShellPATH } from '../../services/shells'
import { resolveSpawnTarget } from '../../platform/executable'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpService } from '../../services/KleronMcpService'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import { getAdapter } from '../../../shared/adapters'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'

interface McpJsonFile {
  mcpServers?: Record<string, unknown>
  [key: string]: unknown
}

async function readMcpJson(path: string): Promise<McpJsonFile> {
  try {
    const raw = await readFile(path, 'utf-8')
    return JSON.parse(raw) as McpJsonFile
  } catch {
    return {}
  }
}

function kleronUrl(file: McpJsonFile): string | undefined {
  const entry = file.mcpServers?.kleron as { url?: unknown } | undefined
  return typeof entry?.url === 'string' ? entry.url : undefined
}

/**
 * Point the `kleron` entry at `url` if another session took it over. Sync: it
 * runs just before a turn's spawn, inside `sendUser`'s in-flight guard.
 */
function assertKleronInMcpJson(path: string, url: string): void {
  let file: McpJsonFile = {}
  try {
    file = JSON.parse(readFileSync(path, 'utf-8')) as McpJsonFile
  } catch {
    file = {}
  }
  if (kleronUrl(file) === url) return
  file.mcpServers = { ...file.mcpServers, kleron: { url } }
  writeFileSync(path, JSON.stringify(file, null, 2), 'utf-8')
}

/** Remove the `kleron` entry only while it still points at this session's `url`. */
async function removeKleronFromMcpJson(path: string, url: string): Promise<void> {
  const existing = await readMcpJson(path)
  if (!existing.mcpServers || kleronUrl(existing) !== url) return
  delete existing.mcpServers.kleron
  if (Object.keys(existing.mcpServers).length === 0) delete existing.mcpServers
  if (Object.keys(existing).length === 0) {
    await rm(path, { force: true })
    return
  }
  await writeFile(path, JSON.stringify(existing, null, 2), 'utf-8')
}

interface CursorSessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** Resume anchor, captured from `system/init` on the first turn. */
  sessionId: string | undefined
  /** The in-flight turn process, or null between turns. */
  proc: ChildProcess | null
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Kleron MCP bridge token (revoked on stop). */
  mcpToken: string | undefined
  /** Extra spawn args from the adapter (--approve-mcps). */
  mcpArgs: string[]
  /** Path to the .cursor/mcp.json written for this session. */
  mcpJsonPath: string | undefined
  /** This session's bridge URL — its claim on the `kleron` entry. */
  mcpUrl: string | undefined
}

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[CursorExecSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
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

export class CursorExecSession {
  private sessions = new Map<string, CursorSessionEntry>()

  async start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string> {
    const { conversationId, model, effort, resumeSessionId } = opts
    const cwd = resolveAgentCwd(opts.cwd)
    const terminalId = makeTerminalId(conversationId)

    const existing = this.sessions.get(conversationId)
    if (existing) this.stop(conversationId)

    let mcpToken: string | undefined
    let mcpArgs: string[] = []
    let mcpJsonPath: string | undefined
    let mcpUrl: string | undefined
    if (settingsService.get('agents.mcp.enabled')) {
      try {
        const adapter = getAdapter('cursor')
        const endpoint = await kleronMcpService.issueSession({
          conversationId,
          brand: 'cursor',
          agentLabel: opts.agentLabel ?? 'cursor',
          transport: 'stream-session',
          terminalId
        })
        mcpToken = endpoint.sessionToken
        mcpArgs = adapter.mcpInjection.buildArgs(endpoint)

        // Merge kleron entry into .cursor/mcp.json (preserving existing servers)
        const cursorDir = join(cwd, '.cursor')
        await mkdir(cursorDir, { recursive: true })
        mcpJsonPath = join(cursorDir, 'mcp.json')
        const existing = await readMcpJson(mcpJsonPath)
        existing.mcpServers = existing.mcpServers ?? {}
        existing.mcpServers.kleron = { url: endpoint.url }
        await writeFile(mcpJsonPath, JSON.stringify(existing, null, 2), 'utf-8')
        mcpUrl = endpoint.url
        slog('mcp-json-merged', conversationId, { path: mcpJsonPath })
      } catch (err) {
        slog('mcp-inject-failed', conversationId, { error: String(err) })
      }
    }

    streamParserService.attach(
      terminalId,
      opts.agentLabel ?? 'Cursor',
      'cursor',
      'stream-session',
      model
    )

    const entry: CursorSessionEntry = {
      conversationId,
      terminalId,
      cwd,
      model,
      effort,
      agentLabel: opts.agentLabel ?? 'Cursor',
      sessionId: resumeSessionId,
      proc: null,
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      mcpToken,
      mcpArgs,
      mcpJsonPath,
      mcpUrl
    }
    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    slog('start', conversationId, { terminalId, model, effort, mcp: !!mcpToken })
    return terminalId
  }

  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.proc) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }

    if (entry.mcpJsonPath && entry.mcpUrl) {
      try {
        assertKleronInMcpJson(entry.mcpJsonPath, entry.mcpUrl)
      } catch (err) {
        slog('mcp-json-reassert-failed', conversationId, { error: String(err) })
      }
    }

    const args = this.buildTurnArgs(entry, text)
    slog('spawn-turn', conversationId, {
      resume: !!entry.sessionId,
      sessionId: entry.sessionId,
      promptLength: text.length
    })

    // Windows installs `agent.cmd`, which a shell-less spawn cannot run.
    const target = resolveSpawnTarget('agent', args)
    const proc = spawn(target.command, target.args, {
      cwd: entry.cwd,
      env: buildEnv(),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    entry.proc = proc

    // Close stdin — agent reads prompt from args, not stdin
    proc.stdin?.end()

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (entry.dead) return
      const data = chunk.toString('utf-8')
      broadcast('terminal:data', { id: entry.terminalId, data })
      streamParserService.feed(entry.terminalId, data)
      this.captureSessionId(entry, data)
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

  private buildTurnArgs(entry: CursorSessionEntry, prompt: string): string[] {
    const args: string[] = []
    if (entry.sessionId) args.push('--resume', entry.sessionId)
    args.push('-p', '--force', '--trust', '--output-format', 'stream-json')
    if (entry.model) args.push('--model', entry.model)
    args.push(...entry.mcpArgs)
    args.push(prompt)
    return args
  }

  private captureSessionId(entry: CursorSessionEntry, data: string): void {
    if (entry.sessionId || !data.includes('"session_id"')) return
    try {
      for (const line of data.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue
        const obj = JSON.parse(trimmed)
        if (obj.session_id && obj.type === 'system') {
          entry.sessionId = obj.session_id as string
          slog('session-captured', entry.conversationId, { sessionId: entry.sessionId })
          return
        }
      }
    } catch {
      // Partial chunk — the parser handles the rest
    }
  }

  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId)
    entry.proc?.kill('SIGINT')
  }

  /**
   * Plan mode is native in the agent CLI (`--plan`), but like Codex there's no
   * live control channel to switch modes mid-session. The renderer holds the
   * mode and the session service adjusts spawn args on the next turn.
   */
  setPermissionMode(): boolean {
    return true
  }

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
    // Best-effort removal of our kleron entry from .cursor/mcp.json
    if (entry.mcpJsonPath && entry.mcpUrl) {
      removeKleronFromMcpJson(entry.mcpJsonPath, entry.mcpUrl).catch(() => {})
    }
    streamParserService.detach(entry.terminalId, 0)
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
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

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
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

  private clearIdleTimer(entry: CursorSessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const cursorExecSession = new CursorExecSession()
