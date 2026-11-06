// familiar/push.ts — what a Familiar notice says on the phone (spec-familiar-p3
// P9, §4.5). The relay itself is a channel of the notifications layer
// (services/notifications/ntfy.ts); this maps a notice to the push content it
// hands to `notify()`. Its title and a count line of what waits on you, a
// priority and tags. Never its body, payload, diff or file names (spec-familiar §9).

import type { FamiliarNotice, FamiliarPushEvent } from '../../shared/familiar/types'
import type { NotificationType, NotifyRequest } from '../../shared/notifications'

const TAGS: Record<FamiliarPushEvent, string> = {
  approval: 'raised_hand',
  parked: 'warning',
  finished: 'white_check_mark',
  brief: 'newspaper'
}

/** The notifications type each away event goes out as (WS34-4). */
export const PUSH_EVENT_TYPES: Record<FamiliarPushEvent, NotificationType> = {
  approval: 'attention',
  parked: 'attention',
  finished: 'familiar',
  brief: 'familiar'
}

/** "2 approvals and 1 parked run wait on you." */
export function waitingLine(waiting: FamiliarNotice['waiting']): string {
  const parts = [
    plural(waiting?.approvals ?? 0, 'approval'),
    plural(waiting?.parked ?? 0, 'parked run')
  ].filter(Boolean)
  if (!parts.length) return 'Nothing waits on you.'
  const total = (waiting?.approvals ?? 0) + (waiting?.parked ?? 0)
  return `${parts.join(' and ')} ${total === 1 ? 'waits' : 'wait'} on you.`
}

function plural(n: number, noun: string): string {
  return n ? `${n} ${noun}${n === 1 ? '' : 's'}` : ''
}

/** The push content for a notice, or null when it isn't an away event. */
export function pushContent(notice: FamiliarNotice): NotifyRequest['push'] | null {
  const event = notice.push
  if (!event) return null
  return {
    title: notice.title,
    message: waitingLine(notice.waiting),
    priority: event === 'approval' ? 4 : 3,
    tags: [TAGS[event]]
  }
}
