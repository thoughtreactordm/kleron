import path from 'path'
import { createDropRecorder, recordDiagnostic } from '../diagnostics/record'
import { isWindows } from '@shared/platform'
import fs from 'fs'
import os from 'os'
import { spawn as cpSpawn } from '../platform/process'
import type { IPty } from 'node-pty'
import { ptyRegistry } from '../services/ptyRegistry'
import { streamParserService } from '../services/StreamParserService'
import { getShellSpawnConfig, listAvailableShells } from '../services/shells'
import { resolveLoginShellPATH } from '../platform'
import { ptySpawnHelperStatus, spawnPty } from '../platform/ptyHelper'
import { getCurrentProjectPath } from '../services/projectState'
import { broadcast, flushQueuedBroadcasts, queueBroadcastText } from '../services/windowBroadcast'
import { kleronMcpService } from '../services/KleronMcpService'

const terminalDrop = createDropRecorder('terminal:probe')

function isReadableDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch (err) {
    terminalDrop('TerminalManager.ts:isDirectory', err)
    // missing or unreadable path: not a usable cwd, caller falls back
    return false
  }
}

function resolveTerminalCwd(
  requestedCwd: string | undefined,
  allowFallback: boolean
): {
  cwd: string
  warning?: string
} {
  if (requestedCwd && isReadableDirectory(requestedCwd)) {
    return { cwd: requestedCwd }
  }

  // An explicit but missing cwd is honored, not silently relocated. An empty one means "no
  // project", so it falls through to the home directory.
  if (!allowFallback && requestedCwd) {
    return { cwd: requestedCwd }
  }

  const fallbackCandidates = [getCurrentProjectPath(), os.homedir(), process.cwd()].filter(
    (candidate): candidate is string => !!candidate
  )
  const fallback = fallbackCandidates.find((candidate) => isReadableDirectory(candidate))

  if (fallback) {
    const warning = requestedCwd
      ? `\u001b[33mTerminal cwd not found: ${requestedCwd}\r\nOpening in: ${fallback}\u001b[0m\r\n`
      : undefined
    return { cwd: fallback, warning }
  }

  return { cwd: process.cwd() }
}

function buildTerminalEnv(
  shellPath: string,
  extraEnv?: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }

  for (const [key, value] of Object.entries(extraEnv ?? {})) {
    if (typeof value === 'string') {
      env[key] = value
    }
  }

  env.TERM = 'xterm-256color'
  env.COLORTERM = env.COLORTERM || 'truecolor'
  env.SHELL = shellPath

  if (!isWindows()) {
    const loginPATH = resolveLoginShellPATH()
    env.PATH =
      loginPATH || env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  }

  return env
}

export interface TerminalSpawnOptions {
  id: string
  shell?: string
  command?: string
  stdinData?: string
  cwd?: string
  env?: Record<string, string>
  agentId?: string
  agentBrand?: string
  headless?: boolean
}

export function listShells(): ReturnType<typeof listAvailableShells> {
  return listAvailableShells()
}

/** The helper's state without its path, which holds the user's name. */
function helperState(status: string | null): string | undefined {
  return status?.match(/mode=\d+|unavailable|unresolved/)?.[0]
}

export function spawnTerminal(opts: TerminalSpawnOptions): string {
  const shellConfig = getShellSpawnConfig(opts.shell, opts.command)
  const shell = shellConfig.shell.path
  const spawnArgs = shellConfig.args
  const { cwd, warning: cwdWarning } = resolveTerminalCwd(opts.cwd, !opts.agentId && !opts.command)
  const env = buildTerminalEnv(shell, opts.env)

  // Headless agent mode: bypass PTY entirely to avoid ConPTY character duplication on Windows. Use
  // child_process.spawn for clean stdout.
  if (opts.headless && opts.agentId) {
    recordDiagnostic({
      level: 'info',
      tag: 'terminal:spawn',
      msg: 'Headless mode — using child_process for agentId="{optsAgentId}" tabId="{optsId}"',
      data: { optsAgentId: opts.agentId, optsId: opts.id }
    })
    streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)

    const hasStdin = !!opts.stdinData
    const proc = cpSpawn(shell, spawnArgs, {
      cwd,
      env,
      stdio: [hasStdin ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })

    if (hasStdin && proc.stdin) {
      // A write to a process that failed or exited early; the handlers below report it.
      proc.stdin.on('error', () => {})
      proc.stdin.write(opts.stdinData!, 'utf-8', () => {
        proc.stdin!.end()
      })
    }

    const pseudoPty = {
      pid: proc.pid,
      kill: (): void => {
        proc.kill()
      },
      write: (): void => {},
      resize: (): void => {},
      onData: (): { dispose: () => void } => ({ dispose: () => {} }),
      onExit: (): { dispose: () => void } => ({ dispose: () => {} })
    }
    ptyRegistry.set(opts.id, pseudoPty as unknown as IPty)

    proc.stdout?.setEncoding('utf8')
    proc.stdout?.on('data', (data: string) => {
      queueBroadcastText('terminal:data', opts.id, data)
      streamParserService.feed(opts.id, data)
    })

    proc.stderr?.setEncoding('utf8')
    proc.stderr?.on('data', (data: string) => {
      queueBroadcastText('terminal:data', opts.id, data)
      streamParserService.feedStderr(opts.id, data)
    })

    const finish = (exitCode: number): void => {
      ptyRegistry.delete(opts.id)
      streamParserService.detach(opts.id, exitCode)
      kleronMcpService.revokeByTerminal(opts.id)
      broadcast('terminal:exit', { id: opts.id, exitCode })
    }

    proc.on('error', (err) => {
      const message = `Could not run the agent in ${cwd}: ${err.message}`
      recordDiagnostic({
        level: 'error',
        tag: 'terminal:spawn',
        msg: 'headless agent process error',
        data: { tabId: opts.id, message }
      })
      // A failed kill lands here too; only a process that never started has no `exit` to come.
      if (proc.pid !== undefined) return
      queueBroadcastText('terminal:data', opts.id, `\x1b[31m${message}\x1b[0m\r\n`)
      streamParserService.feedStderr(opts.id, message)
      finish(1)
    })

    proc.on('exit', (code, signal) => {
      // Stop sends SIGINT and closing the tab leaves the registry first: neither is a failure.
      const killed = !!signal && signal !== 'SIGINT' && ptyRegistry.has(opts.id)
      finish(code ?? (killed ? 1 : 0))
    })

    return opts.id
  }

  let term: IPty
  try {
    term = spawnPty(shell, spawnArgs, { cwd, env, retryWithoutArgs: !opts.command })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const helperStatus = ptySpawnHelperStatus()
    const detailedMessage = helperStatus ? `${message}\n${helperStatus}` : message
    recordDiagnostic({
      level: 'error',
      tag: 'terminal:spawn',
      msg: 'a terminal could not be started',
      data: {
        tabId: opts.id,
        shell: path.basename(shell),
        code: (err as NodeJS.ErrnoException | null)?.code,
        messageChars: message.length,
        cwdMissing: !isReadableDirectory(cwd),
        helper: helperState(helperStatus)
      }
    })
    queueBroadcastText(
      'terminal:data',
      opts.id,
      [
        '\x1b[31mFailed to open terminal.\x1b[0m',
        `Shell: ${shell}`,
        `Cwd: ${cwd}`,
        detailedMessage.replace(/\n/g, '\r\n'),
        ''
      ].join('\r\n')
    )
    kleronMcpService.revokeByTerminal(opts.id)
    broadcast('terminal:exit', { id: opts.id, exitCode: 1 })
    return opts.id
  }

  ptyRegistry.set(opts.id, term)
  if (cwdWarning) {
    queueBroadcastText('terminal:data', opts.id, cwdWarning)
  }

  if (opts.agentId) {
    recordDiagnostic({
      level: 'info',
      tag: 'terminal:spawn',
      msg: 'PTY mode — attaching StreamParser for agentId="{optsAgentId}" tabId="{optsId}"',
      data: { optsAgentId: opts.agentId, optsId: opts.id }
    })
    streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)
  }

  term.onData((data) => {
    queueBroadcastText('terminal:data', opts.id, data)

    const rcMatch = data.match(/https:\/\/claude\.ai\/code\/[A-Za-z0-9/_-]+/)
    if (rcMatch) {
      broadcast('terminal:remote-control-url', { id: opts.id, url: rcMatch[0] })
    }

    if (opts.agentId) {
      streamParserService.feed(opts.id, data)
    }
  })

  const spawnedAt = Date.now()
  term.onExit(({ exitCode, signal }) => {
    // A shell that dies on launch otherwise leaves a blank pane. On macOS the usual cause is the
    // kernel killing a spawn-helper it won't run, so add the helper's state.
    const how = signal ? `signal ${signal}` : `code ${exitCode}`
    const immediate = Date.now() - spawnedAt < 2000 && (signal || exitCode !== 0)
    const helperStatus = immediate ? ptySpawnHelperStatus() : null
    if (immediate) {
      recordDiagnostic({
        level: 'error',
        tag: 'terminal:spawn',
        msg: 'a terminal exited on launch',
        data: {
          tabId: opts.id,
          shell: path.basename(shell),
          how,
          helper: helperState(helperStatus)
        }
      })
    }

    if (!opts.agentId) {
      queueBroadcastText(
        'terminal:data',
        opts.id,
        [
          `\r\n\x1b[2m[process exited with ${how}]\x1b[0m`,
          ...(immediate ? [`Shell: ${shell} ${spawnArgs.join(' ')}`] : []),
          ...(helperStatus ? [helperStatus] : [])
        ].join('\r\n') + '\r\n'
      )
    }
    flushQueuedBroadcasts()
    ptyRegistry.delete(opts.id)
    if (opts.agentId) {
      streamParserService.detach(opts.id)
    }
    kleronMcpService.revokeByTerminal(opts.id)
    broadcast('terminal:exit', { id: opts.id, exitCode })
  })

  return opts.id
}

export function writeTerminal(payload: { id: string; data: string }): void {
  const term = ptyRegistry.get(payload.id)
  if (term) term.write(payload.data)
}

export function resizeTerminal(payload: { id: string; cols: number; rows: number }): void {
  const term = ptyRegistry.get(payload.id)
  if (term) {
    try {
      term.resize(payload.cols, payload.rows)
    } catch (err) {
      terminalDrop('TerminalManager.ts:resize', err)
      // Resize can throw if process already exited — safe to ignore
    }
  }
}

export function interruptTerminal(payload: { id: string }): void {
  const term = ptyRegistry.get(payload.id)
  if (!term || !term.pid) return
  try {
    process.kill(term.pid, 'SIGINT')
  } catch (err) {
    terminalDrop('TerminalManager.ts:kill', err)
  }
}

export function killTerminal(payload: { id: string }): void {
  const term = ptyRegistry.get(payload.id)
  if (term) {
    term.kill()
    ptyRegistry.delete(payload.id)
  }
}
