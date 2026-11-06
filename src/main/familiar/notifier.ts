// familiar/notifier.ts — where a Familiar notice goes (spec-familiar D21, §5.8).
// Electron-bound. While a Kleron window is focused, approvals and blocked runs
// toast in the renderer. While none is, the tray badge counts them and the
// notifications service raises an OS notification (spec-notifications N4);
// `report` notices only count. A `report` marked `toast` ("brief ready") also
// toasts while focused, and is the `familiar` type's OS notification while not.
// Showing or focusing the window clears the count. A notice with a `push` event
// also goes to the push relay (push.ts) whatever the window shows, since it's
// for when you're away. One with a `connector` event goes to the chat app's hub
// the same way.

import type { BrowserWindow } from 'electron'
import { FAMILIAR_IPC, type FamiliarNotice } from '../../shared/familiar/types'
import type { NotificationType } from '../../shared/notifications'
import { appUnfocused, notify } from '../services/notifications'
import { broadcast } from '../services/windowBroadcast'
import { deliverConnector, type ConnectorHub } from './connectors/hub'
import { deliverPush, type PushConfig } from './push'
import { getMainWindow, setTrayBadge } from '../window/WindowManager'

export interface FamiliarNotifier {
  alert(notice: FamiliarNotice): void
  dispose(): void
}

/** The notifications type a notice raises while you're away, or null when it only counts. */
function osType(notice: FamiliarNotice): NotificationType | null {
  if (notice.kind !== 'report') return 'attention'
  return notice.toast ? 'familiar' : null
}

export function createFamiliarNotifier(opts: {
  /** Read when a push notice is raised, so a saved topic applies at once. */
  push: () => PushConfig
  /** The running host's chat app hub, or null while Familiar is off. */
  connector: () => ConnectorHub | null
}): FamiliarNotifier {
  let unseen = 0
  const watched = new WeakSet<BrowserWindow>()

  const clear = (): void => {
    if (!unseen) return
    unseen = 0
    setTrayBadge(0)
  }

  /** Starts clearing the badge when the main window shows or takes focus. */
  const watchWindow = (): void => {
    const win = getMainWindow()
    if (!win || win.isDestroyed() || watched.has(win)) return
    watched.add(win)
    win.on('show', clear)
    win.on('focus', clear)
  }

  const toast = (notice: FamiliarNotice): void => {
    if (notice.kind !== 'report' || notice.toast) broadcast(FAMILIAR_IPC.notice, notice)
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
      watchWindow()
      const away = appUnfocused()
      if (away) setTrayBadge(++unseen)
      else toast(notice)
      const type = osType(notice)
      if (!type) return
      // No OS notification: queue the in-app toast instead. Toast timers pause
      // while the window is unfocused, so it waits for the user alongside the
      // tray badge. Focused, the toast already showed.
      notify(
        { type, title: notice.title, body: notice.body, target: { kind: 'familiar' } },
        {
          fallback: () => {
            if (away) toast(notice)
          }
        }
      )
    },
    dispose() {
      clear()
    }
  }
}
