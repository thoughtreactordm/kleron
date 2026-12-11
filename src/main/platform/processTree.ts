import { isWindows } from '@shared/platform'
import { spawn, type ChildProcess } from 'child_process'

/**
 * Signal a child's whole process tree. On POSIX the child must have been
 * spawned with `detached: true`, so it leads its own process group and the
 * signal reaches whatever its shell forked too. On Windows, taskkill /T walks
 * the tree (and always kills hard, so `signal` is ignored there).
 */
export function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  try {
    if (isWindows()) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      }).on('error', () => {
        // taskkill missing or the tree already gone: nothing left to kill
      })
    } else {
      process.kill(-child.pid, signal)
    }
  } catch {
    // ESRCH: the group already exited
  }
}
