// What every session stop does in main: log it with its reason, and settle the
// chat's delegates by that reason. Ending a session alone never cancels them.

import { recordDiagnostic } from '../diagnostics/record'
import { delegateJobService } from './delegate'
import { settingsService } from './SettingsService'
import { SESSION_STOP_RULES, type SessionStopReason } from '@shared/sessionStop'
import { DELEGATE_STOP_POLICIES, type DelegateStopPolicy } from '@shared/settings/types'

/** The stored Stop policy; an unreadable or unknown value falls back to cancelling all. */
function delegateStopPolicy(): DelegateStopPolicy {
  try {
    const v = settingsService.get('agents.delegator.onStop')
    return DELEGATE_STOP_POLICIES.includes(v) ? v : 'cancel-all'
  } catch {
    // settings key unreadable: use the documented default policy
    return 'cancel-all'
  }
}

/** Which of the chat's delegates a stop for `reason` cancels. An unknown reason cancels none. */
function cancelScope(reason: SessionStopReason): 'all' | 'queued' | null {
  const rule = SESSION_STOP_RULES[reason]?.delegates ?? 'keep'
  if (rule === 'keep') return null
  if (rule === 'cancel') return 'all'
  const policy = delegateStopPolicy()
  if (policy === 'keep') return null
  return policy === 'cancel-queued' ? 'queued' : 'all'
}

/** Cancel what `reason` says to cancel. Works with or without a live session. */
export function stopDelegatesFor(conversationId: string, reason: SessionStopReason): void {
  const scope = cancelScope(reason)
  if (!scope) return
  const because = SESSION_STOP_RULES[reason].because
  const { cancelled } = delegateJobService.cancelAll(
    conversationId,
    scope,
    because && `Cancelled because ${because}.`
  )
  // Nobody can come back for these results.
  if (SESSION_STOP_RULES[reason].delegates === 'cancel') {
    delegateJobService.clearConversation(conversationId)
  }
  if (cancelled.length === 0) return
  recordDiagnostic({
    level: 'info',
    tag: 'session:stop',
    msg: 'delegates cancelled',
    data: { conversationId, reason, scope, count: cancelled.length }
  })
}

/** Each brand calls this once per stopped session, before it tears anything down. */
export function recordSessionStop(stop: {
  conversationId: string
  reason: SessionStopReason
  lifetimeMs: number
  turnRunning: boolean
}): void {
  const jobs = delegateJobService.status(stop.conversationId)
  const statuses = Array.isArray(jobs) ? jobs.map((j) => j.status) : []
  const running = statuses.filter((s) => s === 'running').length
  const queued = statuses.filter((s) => s === 'queued').length
  recordDiagnostic({
    level: stop.turnRunning || running + queued > 0 ? 'warn' : 'info',
    tag: 'session:stop',
    msg: 'session stopped',
    data: {
      ...stop,
      delegatesRunning: running,
      delegatesQueued: queued,
      cancels: cancelScope(stop.reason) ?? 'none'
    }
  })
}
