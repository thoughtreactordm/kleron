/**
 * Blocks idle system sleep only. Display sleep stays allowed, and so does
 * anything the user asks for (lid close, the Sleep menu, the power button).
 * Linux uses a logind inhibitor: Electron's prevent-app-suspension makes no
 * D-Bus call there (spec-familiar §14.3).
 */
import { spawn, type ChildProcess } from 'child_process'

export interface KeepAwakeDeps {
  platform: NodeJS.Platform
  /** macOS/Windows: wraps powerSaveBlocker.start('prevent-app-suspension'); returns blocker id. */
  startBlocker(): number
  stopBlocker(id: number): void
  /** Linux: spawns the logind inhibitor child (see below). */
  spawnInhibitor(why: string): import('child_process').ChildProcess
  warn(message: string): void
}

export interface KeepAwake {
  /** Returns an idempotent release function. Holds are ref-counted: the OS hold is taken on the first hold and dropped when the last one is released. */
  holdAwake(reason: string): () => void
  /** Reasons currently held (for status/tests). */
  heldReasons(): string[]
}

/**
 * Idle-sleep hold. The OS assertion is taken on the first overlapping hold and
 * dropped when the last one is released. A failed Linux inhibitor is warned
 * about once for this instance; later holds still return a working release,
 * and any new hold while the OS hold is down tries again, so a long-lived hold
 * (Familiar's plugged-in one) is not left unprotected until it ends.
 */
export function createKeepAwake(deps: KeepAwakeDeps): KeepAwake {
  const holds: string[] = []
  let blockerId: number | null = null
  let child: ChildProcess | null = null
  let osHeld = false
  let warned = false

  const warnOnce = (message: string): void => {
    if (warned) return
    warned = true
    deps.warn(message)
  }

  const acquire = (why: string): void => {
    if (deps.platform === 'darwin' || deps.platform === 'win32') {
      blockerId = deps.startBlocker()
      osHeld = true
      return
    }
    if (deps.platform === 'linux') {
      startInhibitor(why)
      return
    }
    warnOnce(`idle sleep cannot be blocked on ${deps.platform}`)
  }

  const startInhibitor = (why: string): void => {
    let inhibitor: ChildProcess
    try {
      inhibitor = deps.spawnInhibitor(why)
    } catch (err) {
      // surfaced: reported once through warnOnce
      warnOnce(`logind inhibitor failed to start (${errorText(err)})`)
      return
    }
    child = inhibitor
    osHeld = true
    const drop = (detail: string): void => {
      // Ignore the exit that follows an intentional kill, and a second event
      // from a child we have already given up on.
      if (child !== inhibitor) return
      child = null
      osHeld = false
      warnOnce(detail)
    }
    inhibitor.on('error', (err: Error) => {
      drop(`logind inhibitor failed (${err.message})`)
    })
    inhibitor.on('exit', () => {
      drop('logind inhibitor exited while idle sleep was still blocked')
    })
  }

  const releaseOs = (): void => {
    if (deps.platform === 'darwin' || deps.platform === 'win32') {
      const id = blockerId
      const held = osHeld
      blockerId = null
      osHeld = false
      if (held && id !== null) deps.stopBlocker(id)
      return
    }
    if (deps.platform !== 'linux') return
    const inhibitor = child
    child = null
    osHeld = false
    if (!inhibitor) return
    try {
      inhibitor.kill()
    } catch {
      // The child has already exited.
    }
  }

  return {
    holdAwake(reason: string): () => void {
      let tracked = false
      try {
        holds.push(reason)
        tracked = true
        if (!osHeld) acquire(reason)
      } catch (err) {
        // surfaced: reported once through warnOnce
        warnOnce(`idle-sleep block failed (${errorText(err)})`)
      }
      let released = false
      return () => {
        if (released || !tracked) return
        released = true
        const index = holds.indexOf(reason)
        if (index !== -1) holds.splice(index, 1)
        if (holds.length > 0) return
        try {
          releaseOs()
        } catch (err) {
          // surfaced: reported once through warnOnce
          warnOnce(`releasing the idle-sleep block failed (${errorText(err)})`)
        }
      }
    },
    heldReasons(): string[] {
      return [...holds]
    }
  }
}

/**
 * `tail --pid` exits with Kleron, so a crash cannot leave the inhibitor behind.
 * `--what` is idle sleep only: lid-switch and explicit Sleep stay available.
 */
function spawnLogindInhibitor(why: string): ChildProcess {
  return spawn(
    'systemd-inhibit',
    [
      '--what=sleep:idle',
      '--who=Kleron',
      `--why=${why}`,
      '--mode=block',
      'tail',
      `--pid=${process.pid}`,
      '-f',
      '/dev/null'
    ],
    { stdio: 'ignore' }
  )
}

let defaultInstance: KeepAwake | null = null

function sharedKeepAwake(): KeepAwake {
  if (defaultInstance) return defaultInstance
  // Lazy require, not a top-level import. The platform barrel is imported by
  // electron-free unit tests (vitest has no electron stub). Electron's Node
  // entry is the binary path, so a named import fails those tests at load.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { powerSaveBlocker } = require('electron') as typeof import('electron')
  defaultInstance = createKeepAwake({
    platform: process.platform,
    startBlocker: () => powerSaveBlocker.start('prevent-app-suspension'),
    stopBlocker: (id) => {
      if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id)
    },
    spawnInhibitor: spawnLogindInhibitor,
    warn: (message) => console.warn(`[keepAwake] ${message}`)
  })
  return defaultInstance
}

/** Lazily-created default instance wired to Electron and child_process. */
export function holdAwake(reason: string): () => void {
  return sharedKeepAwake().holdAwake(reason)
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
