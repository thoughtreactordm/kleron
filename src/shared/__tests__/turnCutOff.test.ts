import { describe, expect, it } from 'vitest'
import { SESSION_STOP_RULES, type SessionStopReason } from '../sessionStop'
import { continuePrompt, cutOffText, leavesCutOffMarker } from '../turnCutOff'

const NONE = { done: 0, failed: 0, running: 0, queued: 0, lost: 0 }

describe('a cut-off turn', () => {
  it('gives a real reason for every stop that leaves a marker', () => {
    const reasons = (Object.keys(SESSION_STOP_RULES) as SessionStopReason[]).filter(
      leavesCutOffMarker
    )
    expect(reasons.sort()).toEqual([
      'app-quit',
      'cleared',
      'error-reap',
      'fafo-change',
      'idle',
      'model-switch',
      'superseded',
      'worktree-lost'
    ])
    for (const reason of reasons) expect(SESSION_STOP_RULES[reason].because).toBeTruthy()
    expect(cutOffText('worktree-lost')).toBe(
      "This turn was cut off because the chat's worktree could not be found."
    )
  })

  it('tells the agent who did it and what its delegates did', () => {
    expect(continuePrompt('model-switch', NONE)).toBe(
      'Your last turn was cut off because the user switched models. ' +
        'Check what was finished before repeating any step, then carry on.'
    )
    expect(continuePrompt('app-quit', { ...NONE, done: 14, lost: 2 })).toContain('14 done, 2 lost.')
    expect(continuePrompt('app-quit', { ...NONE, done: 14, running: 1, queued: 3 })).toContain(
      'because Kleron closed. Check what was finished before repeating any step, then carry on. ' +
        'Delegates: 14 done, 1 running, 3 queued.'
    )
  })
})
