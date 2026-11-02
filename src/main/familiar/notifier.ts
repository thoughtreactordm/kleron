// familiar/notifier.ts — where a Familiar notice goes (spec-familiar D21, §5.8).
// Electron-bound. While the window is visible, approvals and blocked runs toast
// in the renderer. While it's hidden, they raise an OS notification and the
// tray badge counts them; `report` notices only count. A `report` marked
// `toast` ("brief ready") also toasts while the window is visible. Showing the
// window clears the count. `familiar.desktopNotifications` turns off the
// hidden-window half. A notice with a `push` event also goes to the push
// relay (push.ts) whatever the window shows, since it's for when you're away.
// One with a `connector` event goes to the chat app's hub the same way.

import { BrowserWindow, Notification } from 'electron'
import { FAMILIAR_IPC, type FamiliarNotice } from '../../shared/familiar/types'
import { broadcast } from '../services/windowBroadcast'
import { deliverConnector, type ConnectorHub } from './connectors/hub'
import { deliverPush, type PushConfig } from './push'
import { getMainWindow, setTrayBadge, showMainWindow } from '../window/WindowManager'

export interface FamiliarNotifier {
  alert(notice: FamiliarNotice): void
  dispose(): void
}

export function createFamiliarNotifier(opts: {
  enabled: () => boolean
  /** Read when a push notice is raised, so a saved topic applies at once. */
  push: () => PushConfig
  /** The running host's chat app hub, or null while Familiar is off. */
  connector: () => ConnectorHub | null
}): FamiliarNotifier {
  let unseen = 0
  const watched = new WeakSet<BrowserWindow>()
  // Held until closed: a collected Notification drops its click handler.
  const shown = new Set<Notification>()

  const clear = (): void => {
    if (!unseen) return
    unseen = 0
    setTrayBadge(0)
  }

  /** The main window when it's on screen; also starts clearing the badge when it shows. */
  const visibleWindow = (): BrowserWindow | null => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return null
    if (!watched.has(win)) {
      watched.add(win)
      win.on('show', clear)
      win.on('focus', clear)
    }
    return win.isVisible() && !win.isMinimized() ? win : null
  }

  return {
    alert(notice) {
      if (notice.push) {
        try {
          void deliverPush(notice, opts.push())
        } catch (err) {
          console.warn('[familiar] push settings unreadable:', err)
        }
      }
      if (notice.connector) deliverConnector(notice, opts.connector())
      if (visibleWindow()) {
        if (notice.kind !== 'report' || notice.toast) broadcast(FAMILIAR_IPC.notice, notice)
        return
      }
      if (!opts.enabled()) return
      setTrayBadge(++unseen)
      if (notice.kind === 'report' || !Notification.isSupported()) return
      const n = new Notification({ title: notice.title, body: notice.body })
      shown.add(n)
      n.on('close', () => shown.delete(n))
      n.on('click', () => {
        shown.delete(n)
        showMainWindow()
      })
      n.show()
    },
    dispose() {
      clear()
      shown.clear()
    }
  }
}
