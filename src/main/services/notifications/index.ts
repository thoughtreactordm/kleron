// notifications/index.ts — the app-wide notifications service (spec-notifications
// §3.1, N1). Every background event that needs you comes through `notify()`,
// from main directly or from the renderer over `notifications:notify`. It reads
// settings per call, so an edit applies at once, and owns the focus gate (N4).
// ntfy joins as a second channel in WS34-4.

import { BrowserWindow } from 'electron'
import {
  NOTIFICATIONS_IPC,
  type NotificationTarget,
  type NotificationType,
  type NotifyRequest
} from '../../../shared/notifications'
import type { SettingsSchema } from '../../../shared/settings/types'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { showAndSend, showMainWindow } from '../../window/WindowManager'
import { showOsNotification } from './os'

const OS_TYPE_KEYS: Record<NotificationType, keyof SettingsSchema> = {
  attention: 'notifications.os.attention',
  turnComplete: 'notifications.os.turnComplete',
  turnError: 'notifications.os.turnError',
  familiar: 'notifications.os.familiar',
  wellbeing: 'notifications.os.wellbeing'
}

/**
 * No Kleron window has focus, so you're looking elsewhere. Unlike "hidden",
 * this holds for a window on another workspace (Hyprland reports it visible).
 */
export function appUnfocused(): boolean {
  return BrowserWindow.getFocusedWindow() === null
}

/** Whether the OS channel takes an event of this type right now. */
export function osWants(type: NotificationType): boolean {
  if (!settingsService.get('notifications.os.enabled')) return false
  if (!settingsService.get(OS_TYPE_KEYS[type])) return false
  return settingsService.get('notifications.os.when') === 'always' || appUnfocused()
}

const targetKey = (target: NotificationTarget | undefined): string | undefined =>
  !target
    ? undefined
    : target.kind === 'conversation'
      ? `conversation:${target.conversationId}`
      : target.kind

/** A click brings the window up and, with a target, tells the renderer what to open. */
function activate(target: NotificationTarget | undefined): void {
  if (target) showAndSend(NOTIFICATIONS_IPC.activate, target)
  else showMainWindow()
}

export interface NotifyOptions {
  /** Main-side callers with a richer toast replace the `fallbackToast` broadcast (N9). */
  fallback?: () => void
}

/**
 * Settings → Notifications and the palette's Send Test Notification: one OS
 * notification, past the gate and the switches, so you can see the OS shows it.
 */
export function sendTestNotification(): void {
  showOsNotification(
    {
      title: 'Kleron notifications work',
      body: 'This is how Kleron reaches you when you look away.'
    },
    () =>
      broadcast(NOTIFICATIONS_IPC.toast, {
        title: "The OS didn't show a desktop notification",
        description: 'Kleron falls back to in-app toasts like this one.',
        color: 'warning',
        icon: 'i-lucide-bell-off'
      }),
    { key: 'test', onClick: () => showMainWindow() }
  )
}

/**
 * Hand an event to the channels that take it. Returns true when the OS channel
 * took it (it may still fall back to a toast if the OS refuses).
 */
export function notify(req: NotifyRequest, opts: NotifyOptions = {}): boolean {
  if (!osWants(req.type)) return false
  const fallback =
    opts.fallback ??
    ((): void => {
      if (req.fallbackToast === false) return
      broadcast(
        NOTIFICATIONS_IPC.toast,
        req.fallbackToast ?? { title: req.title, description: req.body }
      )
    })
  showOsNotification({ title: req.title, body: req.body }, fallback, {
    key: targetKey(req.target),
    onClick: () => activate(req.target)
  })
  return true
}
