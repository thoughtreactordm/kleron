import { notifyError } from './notifyError'

/**
 * Settings → Notifications and the palette's Send Test Notification. Main
 * raises one OS notification past the gate; if the OS refuses, it falls back to
 * a toast on its own.
 */
export async function sendTestNotification(): Promise<void> {
  try {
    await window.api.notificationTest()
  } catch (err) {
    notifyError({ title: "Couldn't send a test notification", error: err })
  }
}
