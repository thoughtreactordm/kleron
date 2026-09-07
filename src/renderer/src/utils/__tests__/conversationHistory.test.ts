import { describe, it, expect } from 'vitest'
import { historyBeforeCurrentTurn } from '../conversationHistory'

type M = { role: string; content: string }

describe('historyBeforeCurrentTurn', () => {
  it('a fresh conversation (only the current user turn) has NO prior history', () => {
    const msgs: M[] = [{ role: 'user', content: 'is this a new session?' }]
    expect(historyBeforeCurrentTurn(msgs)).toEqual([])
  })

  it('drops the current user turn AND a trailing empty agent placeholder', () => {
    const msgs: M[] = [
      { role: 'user', content: 'hi' },
      { role: 'agent', content: '' } // streaming placeholder appended before send
    ]
    expect(historyBeforeCurrentTurn(msgs)).toEqual([])
  })

  it('keeps genuine prior turns and excludes only the current one', () => {
    const msgs: M[] = [
      { role: 'user', content: 'u1' },
      { role: 'agent', content: 'a1' },
      { role: 'user', content: 'u2' },
      { role: 'agent', content: 'a2' },
      { role: 'user', content: 'current' },
      { role: 'agent', content: '' }
    ]
    expect(historyBeforeCurrentTurn(msgs)).toEqual([
      { role: 'user', content: 'u1' },
      { role: 'agent', content: 'a1' },
      { role: 'user', content: 'u2' },
      { role: 'agent', content: 'a2' }
    ])
  })

  it('returns a copy (no mutation) and leaves input untouched with no user message', () => {
    const msgs: M[] = [{ role: 'agent', content: 'orphan' }]
    const out = historyBeforeCurrentTurn(msgs)
    expect(out).toEqual(msgs)
    expect(out).not.toBe(msgs)
  })
})
