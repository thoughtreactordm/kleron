/**
 * Blocks idle system sleep only: display sleep and user-requested sleep (lid close, Sleep menu,
 * power button) stay allowed. Linux runs an inhibitor command, because Electron's
 * prevent-app-suspension makes no D-Bus call there.
 */
import { spawn, type ChildProcess } from './process'

export interface KeepAwakeDeps {
  platform: NodeJS.Platform
  /** macOS/Windows: wraps powerSaveBlocker.start('prevent-app-suspension'); returns blocker id. */
  startBlocker(): number
  stopBlocker(id: number): void
  /** Linux: spawns the inhibitor child (see below). */
  spawnInhibitor(why: string): ChildProcess
  warn(message: string): void
}

export interface KeepAwake {
  /** Returns an idempotent release function. Holds are ref-counted: the OS hold is taken on the first hold and dropped when the last one is released. */
  holdAwake(reason: string): () => void
  heldReasons(): string[]
}

/**
 * The OS hold is taken on the first overlapping hold and dropped with the last. A failed Linux
 * inhibitor warns once; later holds retry it, so a long-lived hold like Familiar's plugged-in one
 * is not left unprotected.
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
      warnOnce(`sleep inhibitor failed to start (${errorText(err)})`)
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
      drop(`sleep inhibitor failed (${err.message})`)
    })
    inhibitor.on('exit', () => {
      drop('sleep inhibitor exited while idle sleep was still blocked')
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
 * Blocks automatic suspend and leaves Sleep by hand alone, so never logind's `sleep`. GNOME ignores
 * a logind `idle` block and only asks its own session.
 */
export function linuxInhibitor(
  why: string,
  desktop: string | undefined
): [command: string, args: string[]] {
  return desktop?.toLowerCase().split(':').includes('gnome')
    ? [
        'gnome-session-inhibit',
        ['--inhibit', 'suspend', '--app-id', 'Kleron', '--reason', why, 'cat']
      ]
    : ['systemd-inhibit', ['--what=idle', '--who=Kleron', `--why=${why}`, '--mode=block', 'cat']]
}

function spawnInhibitor(why: string): ChildProcess {
  const [command, args] = linuxInhibitor(why, process.env.XDG_CURRENT_DESKTOP)
  // `cat` ends when this pipe closes, so neither a release nor a crash leaves anything running.
  return spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'] })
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
    spawnInhibitor,
    warn: (message) => console.warn(`[keepAwake] ${message}`)
  })
  return defaultInstance
}

export function holdAwake(reason: string): () => void {
  return sharedKeepAwake().holdAwake(reason)
}

export interface AwakeHolder {
  hold(reason: string): () => void
}

export interface KeepAwakeGateDeps extends AwakeHolder {
  enabled(): boolean
  onBattery(): boolean
}

export interface KeepAwakeGate extends AwakeHolder {
  /** Check the setting and the battery again. Running work is held or let go at once, not from its next turn. */
  refresh(): void
}

/** The user-facing policy over `holdAwake`: nothing is held while the setting is off or the machine is on battery. */
export function createKeepAwakeGate(deps: KeepAwakeGateDeps): KeepAwakeGate {
  const working = new Set<{ reason: string; release?: () => void }>()
  const wanted = (): boolean => {
    try {
      return deps.enabled() && !deps.onBattery()
    } catch {
      // the setting can't be read: let the machine sleep as it normally would
      return false
    }
  }
  const refresh = (): void => {
    const hold = wanted()
    for (const work of working) {
      if (hold) {
        work.release ??= deps.hold(work.reason)
      } else {
        work.release?.()
        work.release = undefined
      }
    }
  }
  return {
    refresh,
    hold(reason: string): () => void {
      const work: { reason: string; release?: () => void } = { reason }
      working.add(work)
      if (wanted()) work.release = deps.hold(reason)
      return () => {
        working.delete(work)
        work.release?.()
        work.release = undefined
      }
    }
  }
}

let batteryWarned = false

/** Battery state where Electron reports it (macOS/Windows); false anywhere else. */
export function isOnBattery(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { powerMonitor } = require('electron') as typeof import('electron')
    return powerMonitor.isOnBatteryPower()
  } catch (err) {
    if (!batteryWarned) {
      batteryWarned = true
      console.warn(
        `[keep-awake] battery state unavailable (${errorText(err)}); treating as mains power`
      )
    }
    return false
  }
}

/** Calls `cb` when the computer is plugged in or unplugged (macOS and Windows). */
export function onPowerSourceChange(cb: () => void): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { powerMonitor } = require('electron') as typeof import('electron')
    powerMonitor.on('on-ac', cb)
    powerMonitor.on('on-battery', cb)
  } catch (err) {
    console.warn(`[keep-awake] can't watch the power source (${errorText(err)})`)
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
