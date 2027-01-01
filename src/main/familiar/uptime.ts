// Keeps Kleron up while Familiar is on: close to tray, hidden start at login, tray items and the
// login item.
// Install once, after settings load and before the window is created.
import { recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { app, dialog, type MenuItemConstructorOptions } from 'electron'
import { errorMessage } from '../../shared/errorStrategy'
import { SQUAD_CHANGED_CHANNEL, type Familiar } from '../../shared/familiar/squad'
import type { SquadFamiliarStatus } from '../../shared/familiar/squadThread'
import { FAMILIAR_IPC, type FamiliarLoginItem } from '../../shared/familiar/squad'
import { describeSlot, systemTimeZone } from '../../shared/familiar/wallClock'
import { NOTIFICATIONS_IPC, type NotificationTarget } from '../../shared/notifications'
import { getStartAtLogin, setStartAtLogin, startedAtLogin } from '../platform'
import { settingsService } from '../services/SettingsService'
import { showOsNotification } from '../services/notifications/os'
import { onBroadcast } from '../services/windowBroadcast'
import {
  installWindowLifecycle,
  refreshTray,
  setTrayBadge,
  showAndSend
} from '../window/WindowManager'
import type { SquadHost } from './squad/SquadHost'
import { getSquadHost, getSquadRoster } from './squad/squadMain'
import { nextSchedule } from './squad/squadStatus'
import { handleIpc } from '../ipc/typedIpc'

const DEV_LOGIN_NOTE =
  "Dev builds don't register a login item, so it can't point at a dev Electron. Launch with --hidden to try a login start."

export function familiarKeepsAppRunning(): boolean {
  return settingsService.get('familiar.enabled') && settingsService.get('familiar.closeToTray')
}

export function shouldStartHidden(): boolean {
  return settingsService.get('familiar.enabled') && startedAtLogin()
}

let appliedLogin: boolean | null = null
let loginError: string | null = null

const wantLoginItem = (): boolean =>
  settingsService.get('familiar.enabled') && settingsService.get('familiar.startAtLogin')

function syncLoginItem(): void {
  const want = wantLoginItem()
  if (want === appliedLogin) return
  appliedLogin = want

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
    recordDiagnostic({
      level: 'warn',
      tag: 'familiar',
      msg: 'login item change failed',
      data: { error: serializeError(err) }
    })
  }
}

export function familiarLoginItem(): FamiliarLoginItem {
  if (!app.isPackaged) return { enabled: false, hint: null, error: loginError }
  try {
    const state = getStartAtLogin()
    return { enabled: state.enabled, hint: state.hint ?? null, error: loginError }
  } catch (err) {
    return { enabled: false, hint: null, error: errorMessage(err) }
  }
}

/**
 * A tray click has no window to toast in, so failures raise an OS notification, or an error box
 * when the OS won't show one (unsigned macOS builds). It skips the notification gate: a failed
 * action always reports.
 */
function trayAction(what: string, run: (host: SquadHost) => unknown): void {
  try {
    const host = getSquadHost()
    if (!host) throw new Error('Familiars are off.')
    run(host)
    refreshTray()
  } catch (err) {
    recordDiagnostic({
      level: 'error',
      tag: 'squad',
      msg: "tray: couldn't {what}",
      data: { what: what, error: serializeError(err) }
    })
    const title = `Couldn't ${what}`
    const body = errorMessage(err)
    showOsNotification({ title, body }, () => dialog.showErrorBox(title, body))
  }
}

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

function familiarItem(
  f: Familiar,
  s: SquadFamiliarStatus | undefined,
  parkedCount: number
): MenuItemConstructorOptions {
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
  submenu.push({ type: 'separator' })
  if (s?.paused) {
    if (parkedCount > 0) {
      submenu.push(
        {
          label: `Resume ${menuText(f.name)} (run ${parkedCount} parked)`,
          click: () => trayAction(`resume ${f.name}`, (h) => h.resume(f.id))
        },
        {
          label: `Clear ${parkedCount} parked & resume`,
          click: () =>
            trayAction(`clear parked jobs and resume ${f.name}`, (h) => {
              h.clearParkedJobs({ familiar: f.id, reasons: ['pause'] })
              h.resume(f.id)
            })
        }
      )
    } else {
      submenu.push({
        label: `Resume ${menuText(f.name)}`,
        click: () => trayAction(`resume ${f.name}`, (h) => h.resume(f.id))
      })
    }
  } else {
    submenu.push({
      label: `Pause ${menuText(f.name)}`,
      click: () => trayAction(`pause ${f.name}`, (h) => h.pause(f.id))
    })
  }
  const doing = s ? stateText(s) : 'idle'
  return { label: menuText(`${f.name}: ${doing}`, 56), submenu }
}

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

  const pauseParked = host.listParkedJobs().filter((j) => j.parkedBy === 'pause')
  const parkedByFamiliar = new Map<string, number>()
  for (const job of pauseParked) {
    parkedByFamiliar.set(job.familiar, (parkedByFamiliar.get(job.familiar) ?? 0) + 1)
  }

  if (familiars.length) {
    items.push(
      ...familiars.map((f) => familiarItem(f, statuses.get(f.id), parkedByFamiliar.get(f.id) ?? 0))
    )
  } else {
    items.push({ label: 'No Familiars switched on', enabled: false })
  }
  items.push(
    { type: 'separator' },
    { label: 'Open the Hub', click: () => openInHub({ kind: 'familiar' }) }
  )
  if (squadPaused) {
    if (pauseParked.length > 0) {
      items.push(
        {
          label: `Resume Familiars (run ${pauseParked.length} parked)`,
          click: () => trayAction('resume Familiars', (h) => h.resume())
        },
        {
          label: `Clear ${pauseParked.length} parked & resume`,
          click: () =>
            trayAction('clear parked jobs and resume Familiars', (h) => {
              h.clearParkedJobs({ reasons: ['pause'] })
              h.resume()
            })
        }
      )
    } else {
      items.push({
        label: 'Resume Familiars',
        click: () => trayAction('resume Familiars', (h) => h.resume())
      })
    }
  } else {
    items.push({
      label: 'Pause Familiars',
      enabled: familiars.length > 0,
      click: () => trayAction('pause Familiars', (h) => h.pause())
    })
  }
  return items
}

function syncBadge(): void {
  const host = getSquadHost()
  const roster = getSquadRoster()
  const familiars = roster?.squad.familiars ?? []
  setTrayBadge(host ? host.askViews(familiars).length : 0)
}

let trayTimer: ReturnType<typeof setTimeout> | null = null
function refreshTraySoon(): void {
  if (trayTimer) return
  trayTimer = setTimeout(() => {
    trayTimer = null
    syncBadge()
  }, 250)
}

let installed = false

export function installFamiliarUptime(): void {
  if (installed) return
  installed = true
  installWindowLifecycle({
    hideOnClose: familiarKeepsAppRunning,
    trayItems
  })
  handleIpc(FAMILIAR_IPC.loginItem, () => familiarLoginItem())
  onBroadcast((channel) => {
    if (channel === SQUAD_CHANGED_CHANNEL) refreshTraySoon()
  })
  settingsService.onChange(() => {
    syncLoginItem()

    refreshTraySoon()
  })

  // At startup only an item that should exist is checked: reading it on Windows runs schtasks,
  // which every boot with Familiar off would pay for. On Linux this also repoints a stale
  // autostart entry at the running AppImage.
  if (wantLoginItem()) syncLoginItem()
  else appliedLogin = false
}
