import { isWindows } from '@shared/platform'
import { spawn, type ChildProcess } from 'child_process'

/**
 * Signal a child's whole process tree. On POSIX the child must have been
 * spawned with `detached: true`, so it leads its own process group and the
 * signal reaches whatever its shell forked too. On Windows, taskkill /T walks
 * the tree (and always kills hard, so `signal` is ignored there).
 */
export function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    // No pid to walk a tree from (spawn still in flight, or a stand-in
    // child): signal the child itself rather than nothing at all.
    try {
      child.kill(signal)
    } catch {
      // already gone
    }
    return
  }
  try {
    if (isWindows()) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      }).on('error', () => {
        // taskkill missing: fall back to signalling the child itself.
        try {
          child.kill(signal)
        } catch {
          // already gone
        }
      })
    } else {
      try {
        process.kill(-child.pid, signal)
      } catch {
        // Not a group leader (spawned without `detached`): signal the
        // child itself rather than nothing at all.
        child.kill(signal)
      }
    }
  } catch {
    // ESRCH: the group already exited
  }
}
