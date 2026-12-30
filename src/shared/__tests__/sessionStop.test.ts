import { describe, expect, it } from 'vitest'
import { SESSION_STOP_RULES } from '../sessionStop'

describe('SESSION_STOP_RULES', () => {
  it('cancels delegates only for a stop a person or the owning job asked for', () => {
    const by = (action: string): string[] =>
      Object.entries(SESSION_STOP_RULES)
        .filter(([, rule]) => rule.delegates === action)
        .map(([reason]) => reason)
        .sort()
    expect(by('setting')).toEqual(['cleared', 'retry', 'rewound', 'user-stop'])
    expect(by('cancel')).toEqual(['app-quit', 'deleted', 'job-ended', 'space-closed'])
    expect(by('keep')).toEqual([
      'error-reap',
      'fafo-change',
      'idle',
      'model-switch',
      'push-queued',
      'superseded',
      'worktree-lost'
    ])
  })

  it('says why on every reason that can cancel', () => {
    for (const rule of Object.values(SESSION_STOP_RULES)) {
      if (rule.delegates !== 'keep') expect(rule.because).toBeTruthy()
    }
  })
})
