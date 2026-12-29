// Why a chat's agent session was stopped, and what that does to its delegates.

/** `setting` follows "When a Chat Is Stopped" (`agents.delegator.onStop`). */
export type SessionStopDelegates = 'setting' | 'keep' | 'cancel'

interface SessionStopRule {
  delegates: SessionStopDelegates
  /** Ends "Cancelled because …" on a delegate, and "This turn was cut off because …" in the chat. */
  because?: string
}

const RULES = {
  'user-stop': { delegates: 'setting', because: 'you stopped the chat' },
  'push-queued': { delegates: 'keep' },
  cleared: { delegates: 'setting', because: 'you cleared the chat' },
  retry: { delegates: 'setting', because: 'you retried the turn that started it' },
  rewound: { delegates: 'setting', because: 'you rewound the chat' },
  deleted: { delegates: 'cancel', because: 'its chat was deleted' },
  'space-closed': { delegates: 'cancel', because: 'its space was closed' },
  'app-quit': { delegates: 'cancel', because: 'Kleron closed' },
  'job-ended': { delegates: 'cancel', because: 'the job that started it ended' },
  'model-switch': { delegates: 'keep', because: 'you switched models' },
  'fafo-change': { delegates: 'keep', because: 'you changed where this chat runs' },
  'worktree-lost': { delegates: 'keep', because: "the chat's worktree could not be found" },
  'error-reap': { delegates: 'keep', because: 'the agent hit an error' },
  idle: { delegates: 'keep', because: 'the agent had no output for too long' },
  superseded: { delegates: 'keep', because: 'a newer session replaced it' }
} as const satisfies Record<string, SessionStopRule>

export type SessionStopReason = keyof typeof RULES

export const SESSION_STOP_RULES: Record<SessionStopReason, SessionStopRule> = RULES
