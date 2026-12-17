import { isMac } from '@shared/platform'
import { systemPreferences } from 'electron'
import { EventEmitter } from 'node:events'
import { parseSystemAccent } from '@shared/theme/systemAccent'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import { handleIpc } from '../ipc/typedIpc'

const changes = new EventEmitter()
let accent: string | null = null
let watching = false
let macSubscription: number | null = null
let warned = false

/** The OS accent as `#rrggbb` while `theme.systemAccent` is on; otherwise null. */
export function getSystemAccent(): string | null {
  return accent
}

export function onSystemAccentChanged(callback: () => void): () => void {
  changes.on('changed', callback)
  return () => {
    changes.off('changed', callback)
  }
}

function readAccent(): string | null {
  try {
    return parseSystemAccent(systemPreferences.getAccentColor())
  } catch (error) {
    // surfaced: a null accent shows "no accent reported" in Appearance settings
    if (!warned) console.warn('[theme] could not read the system accent color', error)
    warned = true
    return null
  }
}

function publish(next: string | null): void {
  // macOS posts the notification for highlight changes too, and Windows can
  // fire twice per change; only a different color repaints.
  if (next === accent) return
  accent = next
  changes.emit('changed')
  broadcast('theme:systemAccentChanged', accent)
}

const refresh = (): void => publish(readAccent())

function startWatching(): void {
  if (watching) return
  watching = true
  // Windows and Linux emit `accent-color-changed`; macOS only posts a
  // distributed notification, so it is read again from there.
  if (isMac()) {
    macSubscription = systemPreferences.subscribeNotification(
      'AppleColorPreferencesChangedNotification',
      refresh
    )
  } else {
    systemPreferences.on('accent-color-changed', refresh)
  }
}

export function stopSystemAccentSync(): void {
  if (!watching) return
  watching = false
  if (macSubscription !== null) systemPreferences.unsubscribeNotification(macSubscription)
  macSubscription = null
  systemPreferences.off('accent-color-changed', refresh)
}

function syncSetting(): void {
  if (settingsService.get('theme.systemAccent')) {
    startWatching()
    refresh()
  } else {
    stopSystemAccentSync()
    publish(null)
  }
}

export function installSystemAccentSync(): void {
  settingsService.on('changed', syncSetting)
  syncSetting()
  handleIpc('theme:systemAccent', () => accent)
}
