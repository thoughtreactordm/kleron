// =============================================================================
// Model subscriptions per window (WS3-15, WS3-18)
// =============================================================================
// A subscription keeps a type's SQLite poll or gitignored-source watcher alive
// (§7.4, §7.5). Each is tied to the window that asked, so a closed window's
// subscriptions are released even if it never unsubscribed. The inspector's
// `model:subscribe` and a widget's `kleron.model.subscribe` both land here;
// a widget's entries also carry its id, so stopping the widget drops only its own.
// =============================================================================

import type { WebContents } from 'electron'
import type { ProjectModelService } from './ProjectModelService'

interface Subscription {
  service: ProjectModelService
  typeId: string
  /** Set for a widget's subscription. */
  owner?: string
}

const subscriptions = new Map<number, Subscription[]>()

/** Record a subscription `sender` took out; released when `sender` is destroyed. */
export function trackModelSubscription(
  sender: WebContents,
  service: ProjectModelService,
  typeId: string,
  owner?: string
): void {
  let list = subscriptions.get(sender.id)
  if (!list) {
    list = []
    subscriptions.set(sender.id, list)
    const id = sender.id
    sender.once('destroyed', () => {
      for (const sub of subscriptions.get(id) ?? []) sub.service.unsubscribe(sub.typeId)
      subscriptions.delete(id)
    })
  }
  list.push({ service, typeId, owner })
}

/** Forget one matching subscription; true when there was one to release. */
export function untrackModelSubscription(
  sender: WebContents,
  service: ProjectModelService,
  typeId: string,
  owner?: string
): boolean {
  const list = subscriptions.get(sender.id)
  const index =
    list?.findIndex((s) => s.service === service && s.typeId === typeId && s.owner === owner) ?? -1
  if (index === -1) return false
  list!.splice(index, 1)
  return true
}
