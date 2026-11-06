// familiar/uptime.ts — keeps Kleron up while Familiar is on (spec-familiar D10,
// §5.9): close to tray, a hidden start at login, Familiar's tray items, the
// login item, and the quit prompt. Electron-bound; index.ts installs it once,
// after settings load and before the window is created.

import {
  app,
  dialog,
  type MenuItemConstructorOptions,
  type MessageBoxOptions
} from 'electron'
import { errorMessage } from '../../shared/errorStrategy'
import { FAMILIAR_IPC, type FamiliarLoginItem } from '../../shared/familiar/types'
import { describeSlot } from '../../shared/familiar/wallClock'
import { getStartAtLogin, setStartAtLogin, startedAtLogin } from '../platform'
import { settingsService } from '../services/SettingsService'
import { showOsNotification } from '../services/notifications/os'
import { onBroadcast } from '../services/windowBroadcast'
import { guardedQuit, setQuitPrompt } from '../window/closeGuard'
import {
  getMainWindow,
  installWindowLifecycle,
  refreshTray,
  showAndRun
} from '../window/WindowManager'
import type { FamiliarHost } from './FamiliarHost'
import { getFamiliarHost, parkRunsOnQuit } from './familiarHostMain'

const DEV_LOGIN_NOTE =
  "Dev builds don't register a login item, so it can't point at a dev Electron. Launch with --hidden to try a login start."

const familiarName = (): string => settingsService.get('familiar.name') || 'Familiar'

/** Closing the window hides it, and closing every window doesn't quit. */
export function familiarKeepsAppRunning(): boolean {
  return settingsService.get('familiar.enabled') && settingsService.get('familiar.closeToTray')
}

/** A login start, or a launch with --hidden, comes up without a window while Familiar is on. */
export function shouldStartHidden(): boolean {
  return settingsService.get('familiar.enabled') && startedAtLogin()
}

// ── Login item ───────────────────────────────────────────────────────────────

let appliedLogin: boolean | null = null
let loginError: string | null = null

const wantLoginItem = (): boolean =>
  settingsService.get('familiar.enabled') && settingsService.get('familiar.startAtLogin')

/** Make the OS login item match the settings. Turning Familiar off removes it. */
function syncLoginItem(): void {
  const want = wantLoginItem()
  if (want === appliedLogin) return
  appliedLogin = want
  // Dev and packaged builds share settings; only the packaged app owns the login item.
  if (!app.isPackaged) {
    loginError = want ? DEV_LOGIN_NOTE : null
    return
  }
  try {
    const current = getStartAtLogin()
    // A stale entry still launches a replaced AppImage, so rewrite it to this one.
    const state = current.enabled === want && !current.stale ? current : setStartAtLogin(want)
    loginError =
      state.enabled === want
        ? null
        : want
          ? "The OS didn't keep Kleron's login item."
          : "Kleron's login item is still registered."
  } catch (err) {
    loginError = errorMessage(err)
    console.warn('[familiar] login item change failed:', err)
  }
}

/** The login item as the OS has it, for Settings. */
export function familiarLoginItem(): FamiliarLoginItem {
  if (!app.isPackaged) return { enabled: false, hint: null, error: loginError }
  try {
    const state = getStartAtLogin()
    return { enabled: state.enabled, hint: state.hint ?? null, error: loginError }
  } catch (err) {
    return { enabled: false, hint: null, error: errorMessage(err) }
  }
}

// ── Tray ─────────────────────────────────────────────────────────────────────

/**
 * A tray click has no window to toast in, so failures raise an OS notification,
 * or a parentless error box when the OS won't show one (unsigned macOS builds).
 * A failed action always reports (spec-notifications N6), so this skips the
 * gate and the type switches.
 */
function trayAction(what: string, run: (host: FamiliarHost) => unknown): void {
  try {
    const host = getFamiliarHost()
    if (!host) throw new Error('Familiar is off.')
    run(host)
  } catch (err) {
    console.error(`[familiar] tray: couldn't ${what}:`, err)
    const title = `Couldn't ${what}`
    const body = errorMessage(err)
    showOsNotification({ title, body }, () => dialog.showErrorBox(title, body))
  }
}

function trayItems(badge: number): MenuItemConstructorOptions[] | null {
  const host = getFamiliarHost()
  if (!host) return null
  const name = familiarName()
  const active = host.store.listAccesses({ status: 'active' }).length
  const paused = host.store.listAccesses({ status: 'paused' }).length
  const items: MenuItemConstructorOptions[] = [
    {
      label: badge > 0 ? `Open inbox (${badge})` : 'Open inbox',
      click: () => showAndRun('familiar:open-inbox')
    },
    ...nextRunItem(host),
    active > 0 || paused === 0
      ? {
          label: `Pause ${name}`,
          enabled: active > 0,
          click: () => trayAction(`pause ${name}`, (h) => h.pauseAccesses())
        }
      : {
          label: `Resume ${name}`,
          click: () => trayAction(`resume ${name}`, (h) => h.resumeAccesses())
        }
  ]
  if (host.engine.isDraining) {
    const left = host.engine.activeRuns
    items.push({
      label:
        left === 1
          ? 'Quitting after the current run finishes'
          : `Quitting after ${left} runs finish`,
      enabled: false
    })
  }
  return items
}

/** The tray's "Next run" line (§13 Q4); absent with nothing scheduled. */
function nextRunItem(host: FamiliarHost): MenuItemConstructorOptions[] {
  const next = host.scheduler.nextScheduled()
  return next
    ? [{ label: `Next run: ${next.label}, ${describeSlot(next.at)}`, enabled: false }]
    : []
}

// ── Quit prompt (Krew D21–D22) ───────────────────────────────────────────────

let asking: Promise<boolean> | null = null

const activeRuns = (): number => getFamiliarHost()?.engine.activeRuns ?? 0

/** Resolves true to go on quitting. */
function quitPrompt(): Promise<boolean> {
  const host = getFamiliarHost()
  if (!host || host.engine.activeRuns === 0) {
    parkRunsOnQuit(false)
    return Promise.resolve(true)
  }
  // A second Quit while the dialog is up waits on the same answer.
  asking ??= ask(host).finally(() => {
    asking = null
  })
  return asking
}

async function ask(host: FamiliarHost): Promise<boolean> {
  const count = host.engine.activeRuns
  const runs = count === 1 ? 'a run' : `${count} runs`
  const options: MessageBoxOptions = {
    type: 'question',
    title: 'Quit Kleron',
    message: `${familiarName()} has ${runs} in progress`,
    detail:
      'Pause and quit parks them; resume them from the inbox later. Finish current runs lets them end and starts nothing new, then quits.',
    buttons: ['Stay', 'Pause and quit', 'Finish current runs, then quit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
  // Works with the window hidden in the tray: a parentless dialog needs no window.
  const win = getMainWindow()
  const { response } =
    win && !win.isDestroyed() && win.isVisible()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options)

  if (response === 1) {
    host.engine.setDraining(false)
    parkRunsOnQuit(true)
    return true
  }
  parkRunsOnQuit(false)
  if (response === 2) {
    finishThenQuit(host)
    return false
  }
  // Stay. This also calls off an earlier "finish current runs, then quit".
  host.engine.setDraining(false)
  refreshTray()
  return false
}

function finishThenQuit(host: FamiliarHost): void {
  if (host.engine.isDraining) return
  host.engine.setDraining(true)
  refreshTray()
  void host.engine.idle().then(() => {
    // Called off (Stay), or Familiar was turned off meanwhile.
    if (getFamiliarHost() !== host || !host.engine.isDraining) return
    guardedQuit(getMainWindow())
  })
}

// ── Install ──────────────────────────────────────────────────────────────────

let installed = false

/** Call once, after settings load and before the window is created. */
export function installFamiliarUptime(): void {
  if (installed) return
  installed = true
  installWindowLifecycle({
    hideOnClose: familiarKeepsAppRunning,
    askBeforeQuit: () => activeRuns() > 0,
    trayItems
  })
  setQuitPrompt(quitPrompt)
  onBroadcast((channel, args) => {
    if (channel !== FAMILIAR_IPC.changed) return
    const topic = (args[0] as { topic?: string } | undefined)?.topic
    if (topic === 'status' || topic === 'accesses') refreshTray()
  })
  settingsService.onChange(() => {
    syncLoginItem()
    refreshTray()
  })
  // At startup only an item that should exist is checked: reading it on Windows
  // runs schtasks, which every boot with Familiar off would pay for. Turning
  // Familiar off while Kleron runs still removes it. On Linux this check also
  // points a stale autostart entry at the AppImage that's running now.
  if (wantLoginItem()) syncLoginItem()
  else appliedLogin = false
}
