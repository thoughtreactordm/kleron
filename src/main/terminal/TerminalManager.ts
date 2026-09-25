// =============================================================================
// TerminalManager — node-pty spawn (with macOS spawn-helper + shell-args
// fallback), headless child_process mode, output batching, and the
// input/resize/interrupt/kill operations behind the terminal:* IPC channels.
// =============================================================================
// Extracted from src/main/index.ts. This is a verbatim move — the spawn
// fallback semantics, the per-terminal batching, and the headless vs PTY
// branching are preserved EXACTLY. Only the closure captures (mainWindow,
// currentProjectPath) were swapped for getMainWindow() / getCurrentProjectPath().
// =============================================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { spawn as cpSpawn } from 'child_process'
import pty, { type IPty } from 'node-pty'
import { ptyRegistry } from '../services/ptyRegistry'
import { streamParserService } from '../services/StreamParserService'
import { getShellSpawnConfig, listAvailableShells } from '../services/shells'
import { resolveExecutable, resolveLoginShellPATH } from '../platform'
import { getCurrentProjectPath } from '../services/projectState'
import { broadcast } from '../services/windowBroadcast'
import { kleronMcpService } from '../services/KleronMcpService'

const nodeRequire = createRequire(__filename)

function isReadableDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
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

  // Agent/command terminals run exactly where told — an explicit-but-missing cwd is
  // honored as-is rather than silently relocated. An EMPTY cwd, though, means "no
  // project" (project-less welcome chat), so fall through to the home-dir fallback.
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

  if (process.platform !== 'win32') {
    const loginPATH = resolveLoginShellPATH()
    env.PATH =
      loginPATH || env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  }

  return env
}

function resolveNodePtyPackageRoot(): string | null {
  try {
    const resolved = path.resolve(path.dirname(nodeRequire.resolve('node-pty')), '..')
    return resolved.replace(
      `${path.sep}app.asar${path.sep}`,
      `${path.sep}app.asar.unpacked${path.sep}`
    )
  } catch {
    return null
  }
}

function resolveNodePtyNativeDir(packageRoot: string): string | null {
  const relativeCandidates = [
    'build/Release',
    'build/Debug',
    path.join('prebuilds', `${process.platform}-${process.arch}`),
    path.join('lib', 'build', 'Release'),
    path.join('lib', 'build', 'Debug'),
    path.join('lib', 'prebuilds', `${process.platform}-${process.arch}`)
  ]

  return (
    relativeCandidates
      .map((relativePath) => path.join(packageRoot, relativePath))
      .find((candidate) => fs.existsSync(path.join(candidate, 'pty.node'))) ?? null
  )
}

function ensureNodePtySpawnHelper(): string | null {
  if (process.platform !== 'darwin') return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'Unable to resolve node-pty package root.'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `Unable to locate node-pty native pty.node under ${packageRoot}.`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  if (!fs.existsSync(helperPath)) {
    const prebuildHelper = path.join(
      packageRoot,
      'prebuilds',
      `${process.platform}-${process.arch}`,
      'spawn-helper'
    )
    if (fs.existsSync(prebuildHelper)) {
      try {
        fs.mkdirSync(nativeDir, { recursive: true })
        fs.copyFileSync(prebuildHelper, helperPath)
      } catch (err) {
        return `Unable to copy node-pty spawn-helper from ${prebuildHelper} to ${helperPath}: ${
          err instanceof Error ? err.message : String(err)
        }`
      }
    }
  }

  if (!fs.existsSync(helperPath)) {
    return `node-pty spawn-helper is missing at ${helperPath}.`
  }

  try {
    fs.chmodSync(helperPath, 0o755)
  } catch (err) {
    return `Unable to mark node-pty spawn-helper executable at ${helperPath}: ${
      err instanceof Error ? err.message : String(err)
    }`
  }

  return null
}

function getNodePtySpawnHelperStatus(): string | null {
  if (process.platform !== 'darwin') return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'node-pty helper: package root unresolved'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `node-pty helper: native dir unresolved under ${packageRoot}`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  try {
    const stat = fs.statSync(helperPath)
    return `node-pty helper: ${helperPath} mode=${(stat.mode & 0o777).toString(8)}`
  } catch (err) {
    return `node-pty helper: ${helperPath} unavailable (${
      err instanceof Error ? err.message : String(err)
    })`
  }
}

function spawnPtyWithFallback(
  shellPath: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string>; command?: string }
): IPty {
  const helperWarning = ensureNodePtySpawnHelper()
  if (helperWarning) {
    throw new Error(helperWarning)
  }

  const targetShell = resolveExecutable(shellPath) ?? shellPath

  try {
    return pty.spawn(targetShell, args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 30,
      cwd: opts.cwd,
      env: opts.env
    })
  } catch (err) {
    if (opts.command || process.platform === 'win32' || args.length === 0) {
      throw err
    }

    console.warn(
      `[terminal:spawn] Retrying interactive PTY without shell args after failure: ${
        err instanceof Error ? err.message : String(err)
      }`
    )

    return pty.spawn(targetShell, [], {
      name: 'xterm-256color',
      cols: 80,
      rows: 30,
      cwd: opts.cwd,
      env: opts.env
    })
  }
}

// -----------------------------------------------------------------------
// Terminal output batching
// -----------------------------------------------------------------------
// Batch terminal data per-terminal before forwarding to the renderer.
// High-frequency output (e.g. a dev server) would otherwise flood the IPC
// channel and starve DOM event processing, making Enter/submit unresponsive.
const _pendingTerminalData = new Map<string, string>()
let _terminalFlushScheduled = false

function _flushTerminalData(): void {
  _terminalFlushScheduled = false
  if (_pendingTerminalData.size === 0) return
  for (const [id, data] of _pendingTerminalData) {
    broadcast('terminal:data', { id, data })
  }
  _pendingTerminalData.clear()
}

function _sendTerminalData(id: string, data: string): void {
  const existing = _pendingTerminalData.get(id)
  _pendingTerminalData.set(id, existing ? existing + data : data)
  if (!_terminalFlushScheduled) {
    _terminalFlushScheduled = true
    setImmediate(_flushTerminalData)
  }
}

// -----------------------------------------------------------------------
// Public terminal operations (called by ipc/terminalHandlers.ts)
// -----------------------------------------------------------------------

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

export function spawnTerminal(opts: TerminalSpawnOptions): string {
  const shellConfig = getShellSpawnConfig(opts.shell, opts.command)
  const shell = resolveExecutable(shellConfig.shell.path) ?? shellConfig.shell.path
  const spawnArgs = shellConfig.args
  const { cwd, warning: cwdWarning } = resolveTerminalCwd(opts.cwd, !opts.agentId && !opts.command)
  const env = buildTerminalEnv(shell, opts.env)

  // Headless agent mode: bypass PTY entirely to avoid ConPTY character
  // duplication on Windows. Use child_process.spawn for clean stdout.
  if (opts.headless && opts.agentId) {
    console.log(
      `[terminal:spawn] Headless mode — using child_process for agentId="${opts.agentId}" tabId="${opts.id}"`
    )
    streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)

    const hasStdin = !!opts.stdinData
    const proc = cpSpawn(shell, spawnArgs, {
      cwd,
      env,
      stdio: [hasStdin ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })

    // Pipe prompt data to stdin — avoids shell escaping issues with
    // multi-turn conversation history containing markdown and code
    if (hasStdin && proc.stdin) {
      proc.stdin.write(opts.stdinData!, 'utf-8', () => {
        proc.stdin!.end()
      })
    }

    // Store a minimal interface compatible with ptyRegistry for kill/input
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

    proc.stdout?.on('data', (chunk: Buffer) => {
      const data = chunk.toString('utf-8')
      _sendTerminalData(opts.id, data)
      streamParserService.feed(opts.id, data)
    })

    proc.stderr?.on('data', (chunk: Buffer) => {
      const data = chunk.toString('utf-8')
      _sendTerminalData(opts.id, data)
      streamParserService.feedStderr(opts.id, data)
    })

    proc.on('exit', (code) => {
      ptyRegistry.delete(opts.id)
      streamParserService.detach(opts.id, code ?? 0)
      kleronMcpService.revokeByTerminal(opts.id)
      broadcast('terminal:exit', { id: opts.id, exitCode: code ?? 0 })
    })

    return opts.id
  }

  // Interactive / confirm-mode: use PTY for terminal emulation
  let term: IPty
  try {
    term = spawnPtyWithFallback(shell, spawnArgs, {
      cwd,
      env,
      command: opts.command
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const helperStatus = getNodePtySpawnHelperStatus()
    const detailedMessage = helperStatus ? `${message}\n${helperStatus}` : message
    console.error(
      `[terminal:spawn] Failed for tabId="${opts.id}" shell="${shell}" cwd="${cwd}": ${detailedMessage}`
    )
    _sendTerminalData(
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
    _sendTerminalData(opts.id, cwdWarning)
  }

  // Attach stream parser for confirm-mode agent terminals (best-effort)
  if (opts.agentId) {
    console.log(
      `[terminal:spawn] PTY mode — attaching StreamParser for agentId="${opts.agentId}" tabId="${opts.id}"`
    )
    streamParserService.attach(opts.id, opts.agentId, opts.agentBrand)
  }

  term.onData((data) => {
    _sendTerminalData(opts.id, data)

    // Detect Claude remote-control session URL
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
    // Without this a shell that dies on launch leaves a blank pane: nothing
    // printed, no error thrown. Say how it ended, and when it ended at once,
    // add the spawn-helper state — the usual culprit on macOS, where the kernel
    // kills a helper it will not run before the shell ever starts.
    const how = signal ? `signal ${signal}` : `code ${exitCode}`
    const immediate = Date.now() - spawnedAt < 2000 && (signal || exitCode !== 0)
    const helperStatus = immediate ? getNodePtySpawnHelperStatus() : null
    if (immediate) {
      console.error(
        `[terminal:spawn] tabId="${opts.id}" shell="${shell}" exited on launch (${how})` +
          (helperStatus ? `; ${helperStatus}` : '')
      )
    }
    // Plain shells only: agent tabs' output feeds stdout parsers.
    if (!opts.agentId) {
      _sendTerminalData(
        opts.id,
        [
          `\r\n\x1b[2m[process exited with ${how}]\x1b[0m`,
          ...(immediate ? [`Shell: ${shell} ${spawnArgs.join(' ')}`] : []),
          ...(helperStatus ? [helperStatus] : [])
        ].join('\r\n') + '\r\n'
      )
    }
    _flushTerminalData()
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
    } catch {
      // Resize can throw if process already exited — safe to ignore
    }
  }
}

export function interruptTerminal(payload: { id: string }): void {
  const term = ptyRegistry.get(payload.id)
  if (!term || !term.pid) return
  try {
    process.kill(term.pid, 'SIGINT')
  } catch {
    // Process may have already exited
  }
}

export function killTerminal(payload: { id: string }): void {
  const term = ptyRegistry.get(payload.id)
  if (term) {
    term.kill()
    ptyRegistry.delete(payload.id)
  }
}
