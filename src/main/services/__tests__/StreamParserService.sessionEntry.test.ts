import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser } = await import('../ClaudeStreamParser')

const INIT = { type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's1' }
const RESULT = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 }
const line = (type: 'assistant' | 'user', uuid: string, extra: object = {}): object => ({
  type,
  uuid,
  session_id: 's1',
  parent_tool_use_id: null,
  message: {
    role: type,
    content:
      type === 'user'
        ? [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]
        : [{ type: 'text', text: 'x' }]
  },
  ...extra
})

function entryAfter(...lines: object[]): StreamEvent['sessionEntry'] {
  const events: StreamEvent[] = []
  const parser = new ClaudeStreamParser(
    'stream:conv1',
    'Claude',
    (e) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return events.findLast((e) => e.type === 'turn:end')?.sessionEntry
}

describe('where a reply ends in the Claude session', () => {
  it('is the last main-thread line, a tool result included', () => {
    expect(entryAfter(INIT, line('assistant', 'a1'), line('assistant', 'a2'), RESULT)).toEqual({
      sessionId: 's1',
      entryId: 'a2'
    })
    expect(entryAfter(INIT, line('assistant', 'a1'), line('user', 'r1'), RESULT)?.entryId).toBe(
      'r1'
    )
  })

  it('leaves out lines from a subagent', () => {
    const child = line('assistant', 'c1', { parent_tool_use_id: 'tu1' })
    expect(entryAfter(INIT, line('assistant', 'a1'), child, RESULT)?.entryId).toBe('a1')
  })

  it('is unknown for a turn that added nothing, or that ended on a compaction', () => {
    const first = [INIT, line('assistant', 'a1'), RESULT]
    expect(entryAfter(...first, INIT, RESULT)).toBeUndefined()
    const boundary = { type: 'system', subtype: 'compact_boundary', session_id: 's1', uuid: 'b' }
    expect(entryAfter(INIT, line('assistant', 'a1'), boundary, RESULT)).toBeUndefined()
  })
})
