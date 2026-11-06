// familiar/notifier.ts — where a Familiar notice goes (spec-familiar D21, §5.8).
// Electron-bound. While a Kleron window is focused, approvals and blocked runs
// toast in the renderer. While none is, the tray badge counts them and the
// notifications service raises an OS notification (spec-notifications N4);
// `report` notices only count. A `report` marked `toast` ("brief ready") also
// toasts while focused, and is the `familiar` type's OS notification while not.
// Showing or focusing the window clears the count. A notice with a `push` event
// also carries push content (push.ts) for the layer's ntfy channel, which
// applies its own `when`. One with a `connector` event goes to the chat app's
// hub whatever the window shows, since it's for when you're away.

import type { BrowserWindow } from 'electron'
import { FAMILIAR_IPC, type FamiliarNotice } from '../../shared/familiar/types'
import type { NotificationType } from '../../shared/notifications'
import { appUnfocused, notify } from '../services/notifications'
import { broadcast } from '../services/windowBroadcast'
import { deliverConnector, type ConnectorHub } from './connectors/hub'
import { PUSH_EVENT_TYPES, pushContent } from './push'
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
      if (notice.connector) deliverConnector(notice, opts.connector())
      watchWindow()
      const away = appUnfocused()
      if (away) setTrayBadge(++unseen)
      else toast(notice)
      const os = osType(notice)
      const push = pushContent(notice)
      // An away event's type wins, so a failed run (a report) pushes as attention.
      const type = notice.push ? PUSH_EVENT_TYPES[notice.push] : os
      if (!type) return
      notify(
        {
          type,
          title: notice.title,
          body: notice.body,
          target: { kind: 'familiar' },
          ...(push && { push })
        },
        {
          os: os !== null,
          // No OS notification: queue the in-app toast instead. Toast timers
          // pause while the window is unfocused, so it waits for the user
          // alongside the tray badge. Focused, the toast already showed.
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
