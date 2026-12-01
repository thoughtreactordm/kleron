import { NOTIFICATION_TYPES, NOTIFICATIONS_IPC, type NotifyRequest } from '@shared/notifications'
import { notify, sendNtfyTest, sendTestNotification } from '../services/notifications'
import { handleIpc, onIpcMessage } from './typedIpc'

const isNotifyRequest = (req: unknown): req is NotifyRequest => {
  const r = req as Partial<NotifyRequest> | null
  return (
    !!r &&
    typeof r.title === 'string' &&
    (NOTIFICATION_TYPES as readonly unknown[]).includes(r.type)
  )
}

/** Renderer-raised events (chat turns, wellbeing): main decides whether they show. */
export function registerNotificationHandlers(): void {
  onIpcMessage(NOTIFICATIONS_IPC.notify, (_e, req: unknown) => {
    if (!isNotifyRequest(req)) {
      console.warn('[notifications] dropped a malformed notify request:', req)
      return
    }
    notify(req)
  })
  handleIpc(NOTIFICATIONS_IPC.test, () => sendTestNotification())
  handleIpc(NOTIFICATIONS_IPC.ntfyTest, () => sendNtfyTest())
}
