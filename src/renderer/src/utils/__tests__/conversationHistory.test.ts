import { describe, it, expect } from 'vitest'
import {
  agentContentForHistory,
  historyBeforeCurrentTurn,
  NO_OUTPUT_PLACEHOLDER,
  TOOL_CALLS_ONLY_PLACEHOLDER
} from '../conversationHistory'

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

describe('agentContentForHistory', () => {
  it("never replays Kleron's no-output placeholder as the agent's own words", () => {
    // Replayed verbatim, the model "saw" itself saying nothing when the reply
    // was really lost by the client.
    expect(agentContentForHistory(NO_OUTPUT_PLACEHOLDER)).toBe(
      '[output lost by client: Kleron did not capture this reply]'
    )
  })

  it('marks a tools-only turn as such', () => {
    expect(agentContentForHistory(TOOL_CALLS_ONLY_PLACEHOLDER)).toBe(
      '[tool calls only, no text reply]'
    )
  })

  it('passes real replies through unchanged', () => {
    expect(agentContentForHistory('Nothing is stuck.')).toBe('Nothing is stuck.')
  })
})
