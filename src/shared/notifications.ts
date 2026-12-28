// Every background event that needs you goes through main's `notify()`, which decides per channel
// whether to show it.

import type { FamiliarId } from './familiar/squad'

/** The fixed event list; each has its own switch per channel. */
export const NOTIFICATION_TYPES = [
  'attention',
  'turnComplete',
  'turnError',
  'familiar',
  'wellbeing'
] as const

export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

export type NotificationTarget =
  | { kind: 'conversation'; conversationId: string }
  /**
   * The Hub's matching squad item: Needs you for an ask, or the Familiar's thread, where its
   * finished jobs land.
   */
  | { kind: 'familiar'; familiar?: FamiliarId; open?: 'needs-you' | 'thread' }

export interface NotifyRequest {
  type: NotificationType
  /** OS notification title/body; local only. */
  title: string
  body?: string
  /** ntfy content, built to keep out chat titles, prompts, output or file names. */
  push?: { title: string; message: string; priority?: number; tags?: string[] }
  /** What a click opens. Omitted → just focus the main window. */
  target?: NotificationTarget
  /**
   * Toast to broadcast when the OS refuses. Omitted → the title and body; `false` → none, because
   * the caller already toasted.
   */
  fallbackToast?: NotificationToast | false
}

/** An in-app toast main asks the renderer to show. */
export interface NotificationToast {
  title: string
  description?: string
  color?: string
  icon?: string
}

export const NOTIFICATIONS_IPC = {
  notify: 'notifications:notify',
  activate: 'notifications:activate',
  test: 'notifications:test',
  ntfyTest: 'notifications:ntfyTest',
  toast: 'notifications:toast'
} as const
