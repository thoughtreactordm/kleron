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

/** Whether `cwd` is inside a Kleron isolation or Familiar worktree. */
export function isIsolationWorktree(cwd: string | undefined): boolean {
  return !!cwd && /[\\/]\.claude[\\/]worktrees[\\/]/.test(cwd)
}

/**
 * Resolve a working directory for an agent process, falling back to the user's
 * home directory when the requested cwd is empty or not a readable directory.
 *
 * The project-less welcome chat passes an empty cwd (no project is open); this
 * lands the agent in the home directory rather than the Electron process dir.
 */
export function resolveAgentCwd(requestedCwd: string | undefined): string {
  if (requestedCwd && isReadableDirectory(requestedCwd)) return requestedCwd
  const home = os.homedir()
  if (isReadableDirectory(home)) return home
  return process.cwd()
}
