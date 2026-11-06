// notifications/os.ts — the OS channel (spec-notifications §3.1). Electron-bound.

import { Notification, type NotificationConstructorOptions } from 'electron'
import { appIconPath } from '../../window/WindowManager'

// Held until closed: a collected Notification drops its click handler.
const shown = new Set<Notification>()
// The live notification per target, so a newer one for it replaces the last.
const live = new Map<string, Notification>()

export interface OsNotificationOptions {
  /** One live notification per key: raising another closes the previous one. */
  key?: string
  onClick?: () => void
}

/**
 * Raise an OS notification, or run `fallback` when the OS won't show one.
 * Since Electron 44, unsigned macOS builds (ours) emit `failed` instead of
 * showing, and Windows can too. The failure is logged; the console tee puts it
 * in diagnostics.jsonl.
 */
export function showOsNotification(
  options: NotificationConstructorOptions,
  fallback: () => void,
  { key, onClick }: OsNotificationOptions = {}
): void {
  if (!Notification.isSupported()) {
    fallback()
    return
  }
  if (key) live.get(key)?.close()
  const n = new Notification({ icon: appIconPath, ...options })
  const release = (): void => {
    shown.delete(n)
    if (key && live.get(key) === n) live.delete(key)
  }
  shown.add(n)
  if (key) live.set(key, n)
  // `failed` fires async, so `shown` already holds the notification by then.
  n.on('failed', (_event, error) => {
    console.warn(`[notifications] OS notification "${options.title}" failed:`, error)
    release()
    fallback()
  })
  n.on('close', release)
  n.on('click', () => {
    release()
    onClick?.()
  })
  n.show()
}
