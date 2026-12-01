// notifications/index.ts — the app-wide notifications service (spec-notifications
// §3.1, N1). Every background event that needs you comes through `notify()`,
// from main directly or from the renderer over `notifications:notify`. It reads
// settings per call, so an edit applies at once, and owns the focus gate (N4)
// and the ntfy relay's away test (N3).

import { isLinux } from '@shared/platform'
import { BrowserWindow, powerMonitor } from 'electron'
import {
  NOTIFICATIONS_IPC,
  type NotificationTarget,
  type NotificationType,
  type NotifyRequest
} from '../../../shared/notifications'
import type { SettingsSchema } from '../../../shared/settings/types'
import { getSecretsService, secretsReady } from '../secretsHost'
import { settingsService } from '../SettingsService'
import { broadcast } from '../windowBroadcast'
import { showAndSend, showMainWindow } from '../../window/WindowManager'
import { sendPush, sendTestPush, type NtfyConfig } from './ntfy'
import { showOsNotification } from './os'

const OS_TYPE_KEYS: Record<NotificationType, keyof SettingsSchema> = {
  attention: 'notifications.os.attention',
  turnComplete: 'notifications.os.turnComplete',
  turnError: 'notifications.os.turnError',
  familiar: 'notifications.os.familiar',
  wellbeing: 'notifications.os.wellbeing'
}

const NTFY_TYPE_KEYS: Record<NotificationType, keyof SettingsSchema> = {
  attention: 'notifications.ntfy.attention',
  turnComplete: 'notifications.ntfy.turnComplete',
  turnError: 'notifications.ntfy.turnError',
  familiar: 'notifications.ntfy.familiar',
  wellbeing: 'notifications.ntfy.wellbeing'
}

/** Idle this long counts as away (spec-notifications §3.3). */
const AWAY_IDLE_SECONDS = 300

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

/**
 * Wayland compositors may not report idle time to Chromium, so "active" can't be
 * trusted there (spec-notifications §7). WS34-6 probes it on Hyprland.
 */
const idleUntrusted = (): boolean =>
  isLinux() && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY)

/**
 * The screen is locked or the system has been idle 5 minutes. Where idle time
 * can't be read, this falls back to "no Kleron window is focused".
 */
export function userAway(): boolean {
  const state = powerMonitor.getSystemIdleState(AWAY_IDLE_SECONDS)
  if (state === 'locked' || state === 'idle') return true
  if (state === 'unknown' || idleUntrusted()) return appUnfocused()
  return false
}

/** Whether the ntfy channel takes an event of this type right now. */
export function ntfyWants(type: NotificationType): boolean {
  if (!settingsService.get('notifications.ntfy.enabled')) return false
  if (!settingsService.get(NTFY_TYPE_KEYS[type])) return false
  switch (settingsService.get('notifications.ntfy.when')) {
    case 'always':
      return true
    case 'unfocused':
      return appUnfocused()
    default:
      return userAway()
  }
}

/** The relay's server, topic and token, read per push so a saved edit applies at once. */
export function readNtfyConfig(): NtfyConfig {
  const secrets = getSecretsService()
  return {
    server: secrets.get('notifications.ntfy.server'),
    topic: secrets.get('notifications.ntfy.topic'),
    token: secrets.get('notifications.ntfy.token')
  }
}

/** Publish in the background; a failure only logs, it never throws into the caller. */
function deliverNtfy(type: NotificationType, push: NonNullable<NotifyRequest['push']>): void {
  // The relay's token is a secret, which boot decrypts without waiting (WS48-2).
  void secretsReady().then(() => publishNtfy(type, push))
}

function publishNtfy(type: NotificationType, push: NonNullable<NotifyRequest['push']>): void {
  let config: NtfyConfig
  try {
    config = readNtfyConfig()
  } catch (err) {
    console.warn('[notifications] ntfy settings unreadable:', err)
    return
  }
  const topic = config.topic.trim()
  if (!topic) return
  sendPush(config, {
    topic,
    title: push.title,
    message: push.message,
    priority: push.priority ?? 3,
    tags: push.tags ?? []
  }).catch((err) => {
    // surfaced: logged here; a failed push never blocks the notification path
    console.warn(
      `[notifications] ntfy push "${type}" failed:`,
      err instanceof Error ? err.message : err
    )
  })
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
  /** False skips the OS channel for an event that only pushes (a Familiar report). */
  os?: boolean
}

/**
 * Settings → Notifications and the palette's Send Test Notification: one OS
 * notification, past the gate and the switches, so you can see the OS shows it,
 * plus one push when ntfy is on. Rejects with why the push failed.
 */
export async function sendTestNotification(): Promise<void> {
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
  if (!settingsService.get('notifications.ntfy.enabled')) return
  await secretsReady()
  await sendTestPush(readNtfyConfig())
}

/** Settings → Notifications → Phone → Send test: one push, even while ntfy is off. */
export async function sendNtfyTest(): Promise<void> {
  await secretsReady()
  return sendTestPush(readNtfyConfig())
}

/**
 * Hand an event to the channels that take it: ntfy when it carries `push`
 * content, and the OS. Returns true when the OS channel took it (it may still
 * fall back to a toast if the OS refuses).
 */
export function notify(req: NotifyRequest, opts: NotifyOptions = {}): boolean {
  if (req.push && ntfyWants(req.type)) deliverNtfy(req.type, req.push)
  if (opts.os === false || !osWants(req.type)) return false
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
