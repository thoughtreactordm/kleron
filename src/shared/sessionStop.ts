// Why a chat's agent session was stopped, and what that does to its delegates.

/** `setting` follows "When a Chat Is Stopped" (`agents.delegator.onStop`). */
export type SessionStopDelegates = 'setting' | 'keep' | 'cancel'

interface SessionStopRule {
  delegates: SessionStopDelegates
  /** Ends "Cancelled because …" on each delegate this stop cancels. */
  because?: string
}

const RULES = {
  'user-stop': { delegates: 'setting', because: 'you stopped the chat' },
  'push-queued': { delegates: 'keep' },
  cleared: { delegates: 'setting', because: 'you cleared the chat' },
  retry: { delegates: 'setting', because: 'you retried the turn that started it' },
  deleted: { delegates: 'cancel', because: 'its chat was deleted' },
  'space-closed': { delegates: 'cancel', because: 'its space was closed' },
  'app-quit': { delegates: 'cancel', because: 'Kleron closed' },
  'job-ended': { delegates: 'cancel', because: 'the job that started it ended' },
  'model-switch': { delegates: 'keep' },
  'fafo-change': { delegates: 'keep' },
  'worktree-lost': { delegates: 'keep' },
  'error-reap': { delegates: 'keep' },
  idle: { delegates: 'keep' },
  superseded: { delegates: 'keep' }
} as const satisfies Record<string, SessionStopRule>

export type SessionStopReason = keyof typeof RULES

export const SESSION_STOP_RULES: Record<SessionStopReason, SessionStopRule> = RULES
