import fs from 'fs'
import os from 'os'

export function isReadableDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    // missing or unreadable path: not a usable cwd, caller falls back
    return false
  }
}

export function isIsolationWorktree(cwd: string | undefined): boolean {
  return !!cwd && /[\\/]\.claude[\\/]worktrees[\\/]/.test(cwd)
}

/**
 * Falls back to the user's home directory when the requested cwd is empty or unreadable. The
 * project-less welcome chat passes an empty cwd, so it lands in home rather than the Electron
 * process dir.
 */
export function resolveAgentCwd(requestedCwd: string | undefined): string {
  if (requestedCwd && isReadableDirectory(requestedCwd)) return requestedCwd
  const home = os.homedir()
  if (isReadableDirectory(home)) return home
  return process.cwd()
}
