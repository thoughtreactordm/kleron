import { isMac, isWindows } from '@shared/platform'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { isExecutableFile } from './executable'
import type { RunBilling } from '../../shared/familiar/helpers'

let _cachedLoginPATH: string | null = null

/**
 * Discovers the configured login shell path for POSIX environments.
 * Returns null on Windows.
 */
export function getLoginShellPath(): string | null {
  if (isWindows()) return null

  const envShell = process.env.SHELL
  if (envShell && path.isAbsolute(envShell) && isExecutableFile(envShell)) return envShell

  const userInfo = os.userInfo() as os.UserInfo<string> & { shell?: string }
  if (userInfo.shell && path.isAbsolute(userInfo.shell) && isExecutableFile(userInfo.shell)) {
    return userInfo.shell
  }

  if (isMac()) {
    try {
      const raw = execFileSync('dscl', ['.', '-read', `/Users/${userInfo.username}`, 'UserShell'], {
        encoding: 'utf8'
      })
      const match = raw.match(/UserShell:\s*(\S+)/)
      if (match?.[1] && isExecutableFile(match[1])) return match[1]
    } catch {
      // Fall through
    }
  }

  return null
}

function extractMarkedPATH(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const marker = raw.indexOf('__PATH__:')
  return marker === -1 ? null : raw.slice(marker + 9).trim() || null
}

/**
 * Where agent CLIs usually land when the login-shell probe cannot tell us:
 * Homebrew, npm/bun/volta globals, Claude's local installer, and every nvm
 * Node version (newest first). Only directories that exist are returned.
 */
function wellKnownBinDirs(): string[] {
  const home = os.homedir()
  const dirs = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/home/linuxbrew/.linuxbrew/bin',
    path.join(home, '.linuxbrew', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.cargo', 'bin')
  ]
  try {
    const nvmRoot = path.join(home, '.nvm', 'versions', 'node')
    const versions = fs
      .readdirSync(nvmRoot)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    dirs.push(...versions.map((v) => path.join(nvmRoot, v, 'bin')))
  } catch {
    // No nvm install.
  }
  return dirs.filter((dir) => {
    try {
      return fs.statSync(dir).isDirectory()
    } catch {
      // directory does not exist on this machine: drop it from the candidates
      return false
    }
  })
}

function fallbackPATH(): string {
  const current = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  const extra = wellKnownBinDirs().filter((dir) => !current.includes(dir))
  return [...current, ...extra].join(path.delimiter)
}

/**
 * Probes the user's interactive login shell on POSIX (macOS, Linux)
 * to resolve PATH as configured in .zshrc, .bashrc, .profile, etc.
 *
 * A Finder/Dock-launched app has no controlling terminal and a minimal PATH,
 * and rc files that behave under Terminal.app can exit non-zero or stall
 * there. So a failed probe still yields a usable PATH: the marker is read
 * from a failing shell's stdout when present, else the inherited PATH is
 * extended with well-known install dirs. The result is cached either way —
 * every caller runs this synchronously, and re-probing on each call would
 * stall the main process for the full timeout every time.
 *
 * Returns null only on Windows or when no login shell can be found.
 */
export function resolveLoginShellPATH(): string | null {
  if (isWindows()) return null
  if (_cachedLoginPATH !== null) return _cachedLoginPATH

  const shellPath = getLoginShellPath()
  if (!shellPath) return null

  let reason = 'probe output had no PATH marker'
  try {
    const raw = execFileSync(shellPath, ['-ilc', 'echo -n "__PATH__:$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
      // Never let an interactive rc file wait on input.
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env }
    })
    _cachedLoginPATH = extractMarkedPATH(raw)
  } catch (err) {
    // surfaced: the message becomes `reason` in the fallback warning below
    _cachedLoginPATH = extractMarkedPATH((err as { stdout?: unknown }).stdout)
    reason = err instanceof Error ? err.message : String(err)
  }

  if (_cachedLoginPATH === null) {
    _cachedLoginPATH = fallbackPATH()
    console.warn(
      `[platform] login shell PATH probe via ${shellPath} failed (${reason}); ` +
        `using inherited PATH plus well-known install dirs: ${_cachedLoginPATH}`
    )
  }
  return _cachedLoginPATH
}

/**
 * Resets the cached login shell PATH (useful for testing or env refreshes).
 */
export function clearLoginShellPATHCache(): void {
  _cachedLoginPATH = null
}

/**
 * Environment for a spawned agent CLI: the app's own env with a colour
 * terminal declared and PATH swapped for the login shell's, so CLIs installed
 * via Homebrew/npm/nvm resolve when the app was launched from the Dock.
 */
export function buildAgentSpawnEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = env.COLORTERM || 'truecolor'
  if (!isWindows()) {
    const loginPATH = resolveLoginShellPATH()
    env.PATH =
      loginPATH || env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
  }
  return env
}

/**
 * A Claude session's spawn env for its billing (WS31-25). An `api` session
 * gets the Anthropic API key, minus any `ANTHROPIC_AUTH_TOKEN` that would
 * outrank it, and throws when no key is set. Anything else, every chat
 * included, gets `base` untouched and never reads the key.
 */
export function claudeSessionEnv(
  base: Record<string, string>,
  billing: RunBilling | undefined,
  readApiKey: () => string
): Record<string, string> {
  if (billing !== 'api') return base
  const apiKey = readApiKey().trim()
  if (!apiKey) {
    throw new Error(
      'This run bills Claude to API credits, and no key is set. ' +
        'Add an Anthropic API key in Settings → Providers → Claude.'
    )
  }
  const { ANTHROPIC_AUTH_TOKEN: _token, ...env } = base
  void _token
  return { ...env, ANTHROPIC_API_KEY: apiKey }
}
