import { describe, it, expect } from 'vitest'
import { STOP_MARKER_LABEL, STOP_MARKER_TOKEN } from '@shared/chatStopMarker'
import {
  agentContentForHistory,
  displayTextOf,
  foldStopMarkers,
  historyBeforeCurrentTurn,
  NO_OUTPUT_PLACEHOLDER,
  stopMarkerKind,
  TOOL_CALLS_ONLY_PLACEHOLDER
} from '../conversationHistory'

type M = { role: string; content: string }

describe('foldStopMarkers', () => {
  const cancelled: M = { role: 'system', content: STOP_MARKER_TOKEN.cancelled }
  const stopped: M = { role: 'system', content: STOP_MARKER_TOKEN.stopped }

  it('a marker is its token, never its wording, and shows by label when it cannot fold', () => {
    expect(STOP_MARKER_TOKEN.cancelled).not.toBe(STOP_MARKER_LABEL.cancelled)
    // The wording someone could type is not a marker.
    expect(stopMarkerKind({ role: 'system', content: STOP_MARKER_LABEL.cancelled })).toBeNull()
    expect(displayTextOf(cancelled)).toBe('Cancelled')
    expect(displayTextOf(stopped)).toBe('Stopped by you')
    expect(displayTextOf({ role: 'system', content: 'Compacted' })).toBe('Compacted')
  })

  it('folds a marker onto the message it follows and drops its own row', () => {
    const msgs: M[] = [
      { role: 'user', content: 'u1' },
      cancelled,
      { role: 'user', content: 'u2' },
      { role: 'agent', content: 'partial' },
      stopped
    ]
    expect(foldStopMarkers(msgs)).toEqual([
      { msg: msgs[0], mark: 'cancelled' },
      { msg: msgs[2] },
      { msg: msgs[3], mark: 'stopped' }
    ])
  })

  it('keeps a marker that has nothing to attach to as a row of its own', () => {
    const msgs: M[] = [{ role: 'agent', content: 'a' }, cancelled]
    expect(foldStopMarkers(msgs)).toHaveLength(2)
  })

  it('leaves ordinary system messages alone', () => {
    expect(stopMarkerKind({ role: 'system', content: 'Compacted' })).toBeNull()
    expect(stopMarkerKind({ role: 'user', content: STOP_MARKER_TOKEN.cancelled })).toBeNull()
  })
})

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
