import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'

let _cachedLoginPATH: string | null = null

function isExecutableFile(filePath: string): boolean {
  try {
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK)
    }
    return fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Discovers the configured login shell path for POSIX environments.
 * Returns null on Windows.
 */
export function getLoginShellPath(): string | null {
  if (process.platform === 'win32') return null

  const envShell = process.env.SHELL
  if (envShell && path.isAbsolute(envShell) && isExecutableFile(envShell)) return envShell

  const userInfo = os.userInfo() as os.UserInfo<string> & { shell?: string }
  if (userInfo.shell && path.isAbsolute(userInfo.shell) && isExecutableFile(userInfo.shell)) {
    return userInfo.shell
  }

  if (process.platform === 'darwin') {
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

/**
 * Probes the user's interactive login shell on POSIX (macOS, Linux)
 * to resolve PATH as configured in .zshrc, .bashrc, .profile, etc.
 * Returns null on Windows or if resolution fails. Cached after first successful run.
 */
export function resolveLoginShellPATH(): string | null {
  if (process.platform === 'win32') return null
  if (_cachedLoginPATH !== null) return _cachedLoginPATH

  const shellPath = getLoginShellPath()
  if (!shellPath) return null

  try {
    const raw = execFileSync(shellPath, ['-ilc', 'echo -n "__PATH__:$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env }
    })
    const marker = raw.indexOf('__PATH__:')
    if (marker !== -1) {
      _cachedLoginPATH = raw.slice(marker + 9).trim()
      return _cachedLoginPATH
    }
  } catch {
    // Shell timed out or errored — fall back to process.env.PATH
  }
  return null
}

/**
 * Resets the cached login shell PATH (useful for testing or env refreshes).
 */
export function clearLoginShellPATHCache(): void {
  _cachedLoginPATH = null
}
