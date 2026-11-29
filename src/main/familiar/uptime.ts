// familiar/uptime.ts — keeps Kleron up while Familiar is on (spec-familiar D10,
// §5.9): close to tray, a hidden start at login, the squad's tray items, the
// login item, and the quit prompt. Electron-bound; index.ts installs it once,
// after settings load and before the window is created.

import { app, dialog, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron'
import { errorMessage } from '../../shared/errorStrategy'
import { SQUAD_CHANGED_CHANNEL, type Familiar } from '../../shared/familiar/squad'
import type { SquadFamiliarStatus } from '../../shared/familiar/squadThread'
import type { FamiliarLoginItem } from '../../shared/familiar/types'
import { describeSlot, systemTimeZone } from '../../shared/familiar/wallClock'
import { NOTIFICATIONS_IPC, type NotificationTarget } from '../../shared/notifications'
import { getStartAtLogin, setStartAtLogin, startedAtLogin } from '../platform'
import { settingsService } from '../services/SettingsService'
import { showOsNotification } from '../services/notifications/os'
import { onBroadcast } from '../services/windowBroadcast'
import { guardedQuit, setQuitPrompt } from '../window/closeGuard'
import {
  getMainWindow,
  installWindowLifecycle,
  refreshTray,
  setTrayBadge,
  showAndSend
} from '../window/WindowManager'
import type { FamiliarHost } from './FamiliarHost'
import { getFamiliarHost, parkRunsOnQuit } from './familiarHostMain'
import type { SquadHost } from './squad/SquadHost'
import { getSquadHost, getSquadRoster } from './squad/squadMain'
import { nextSchedule } from './squad/squadStatus'

const DEV_LOGIN_NOTE =
  "Dev builds don't register a login item, so it can't point at a dev Electron. Launch with --hidden to try a login start."

const familiarName = (): string => 'Familiar'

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
    // surfaced: returned to Settings as `error`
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
function trayAction(what: string, run: (host: SquadHost) => unknown): void {
  try {
    const host = getSquadHost()
    if (!host) throw new Error('The squad is off.')
    run(host)
    refreshTray()
  } catch (err) {
    console.error(`[squad] tray: couldn't ${what}:`, err)
    const title = `Couldn't ${what}`
    const body = errorMessage(err)
    showOsNotification({ title, body }, () => dialog.showErrorBox(title, body))
  }
}

/** Bring the window up on the Hub's squad item, as a notification click does. */
const openInHub = (target: NotificationTarget): void =>
  showAndSend(NOTIFICATIONS_IPC.activate, target)

/** Menu labels show `&` as a mnemonic on Windows and Linux; long titles get cut. */
function menuText(text: string, max = 48): string {
  const one = text.replace(/\s+/g, ' ').trim()
  const cut = one.length > max ? `${one.slice(0, max - 1)}…` : one
  return cut.replace(/&/g, '&&')
}

function stateText(s: SquadFamiliarStatus): string {
  switch (s.state) {
    case 'working':
      return s.job ? `working on ${s.job.title}` : 'working'
    case 'needs-you':
      return s.asks.length === 1 ? 'needs you' : `needs you (${s.asks.length})`
    case 'waiting':
      return s.waitReason ? `waiting: ${s.waitReason}` : 'waiting'
    case 'paused':
      return 'paused'
    default:
      return 'idle'
  }
}

/** One switched-on Familiar: what it's doing, and its thread, asks and pause. */
function familiarItem(f: Familiar, s: SquadFamiliarStatus | undefined): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    {
      label: `Open ${menuText(f.name)}'s thread`,
      click: () => openInHub({ kind: 'familiar', familiar: f.id, open: 'thread' })
    }
  ]
  if (s?.asks.length) {
    submenu.push({
      label: `Needs you (${s.asks.length})`,
      click: () => openInHub({ kind: 'familiar', familiar: f.id, open: 'needs-you' })
    })
  }
  if (s && s.tally.nextUp > 0) {
    submenu.push({ label: `${s.tally.nextUp} up next`, enabled: false })
  }
  submenu.push(
    { type: 'separator' },
    s?.paused
      ? {
          label: `Resume ${menuText(f.name)}`,
          click: () => trayAction(`resume ${f.name}`, (h) => h.resume(f.id))
        }
      : {
          label: `Pause ${menuText(f.name)}`,
          click: () => trayAction(`pause ${f.name}`, (h) => h.pause(f.id))
        }
  )
  const doing = s ? stateText(s) : 'idle'
  return { label: menuText(`${f.name}: ${doing}`, 56), submenu }
}

/** The squad's tray items while it runs (spec-familiar-squad §7), else null. */
function trayItems(): MenuItemConstructorOptions[] | null {
  const host = getSquadHost()
  const roster = getSquadRoster()
  if (!host || !roster) return null
  const familiars = roster.squad.familiars.filter((f) => f.on)
  const list = host.statuses(familiars)
  const statuses = new Map(list.map((s) => [s.familiar, s]))
  const squadPaused = list[0]?.squadPaused ?? false
  const asks = host.askViews(familiars).length
  const items: MenuItemConstructorOptions[] = []

  if (asks > 0) {
    items.push({
      label: asks === 1 ? '1 thing needs you' : `${asks} things need you`,
      click: () => openInHub({ kind: 'familiar', open: 'needs-you' })
    })
  }
  const next = nextSchedule(familiars, systemTimeZone(), Date.now())
  if (next) {
    const name = familiars.find((f) => f.id === next.familiar)?.name ?? next.familiar
    items.push({ label: `Next: ${menuText(name)}, ${describeSlot(next.at)}`, enabled: false })
  }
  if (items.length) items.push({ type: 'separator' })

  if (familiars.length) {
    items.push(...familiars.map((f) => familiarItem(f, statuses.get(f.id))))
  } else {
    items.push({ label: 'No Familiars switched on', enabled: false })
  }
  items.push(
    { type: 'separator' },
    { label: 'Open the Hub', click: () => openInHub({ kind: 'familiar' }) },
    squadPaused
      ? {
          label: 'Resume the squad',
          click: () => trayAction('resume the squad', (h) => h.resume())
        }
      : {
          label: 'Pause the squad',
          enabled: familiars.length > 0,
          click: () => trayAction('pause the squad', (h) => h.pause())
        }
  )
  return items
}

/** The waiting count on the tray and app badge: the squad's open asks (Needs you). */
function syncBadge(): void {
  const host = getSquadHost()
  const roster = getSquadRoster()
  const familiars = roster?.squad.familiars ?? []
  setTrayBadge(host ? host.askViews(familiars).length : 0)
}

// Jobs report progress often; one rebuild per burst is plenty.
let trayTimer: ReturnType<typeof setTimeout> | null = null
function refreshTraySoon(): void {
  if (trayTimer) return
  trayTimer = setTimeout(() => {
    trayTimer = null
    syncBadge()
  }, 250)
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
  onBroadcast((channel) => {
    if (channel === SQUAD_CHANGED_CHANNEL) refreshTraySoon()
  })
  settingsService.onChange(() => {
    syncLoginItem()
    // Switching Familiar on or off starts or stops the squad.
    refreshTraySoon()
  })
  // At startup only an item that should exist is checked: reading it on Windows
  // runs schtasks, which every boot with Familiar off would pay for. Turning
  // Familiar off while Kleron runs still removes it. On Linux this check also
  // points a stale autostart entry at the AppImage that's running now.
  if (wantLoginItem()) syncLoginItem()
  else appliedLogin = false
}
