import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

const INIT = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's1' }
const RESULT = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 }
const RESULT_INTERRUPTED = {
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  terminal_reason: 'aborted_streaming',
  total_cost_usd: 0.01
}
const textDelta = (id: string, text: string): object => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  parent_tool_use_id: null,
  api_message_id: id
})
const assistant = (id: string, text: string): object => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text }] }
})

describe('AgentParser - interrupted turn with streamed replies', () => {
  it('drops the deltas and the whole block that follow the interrupt, then streams the next turn', () => {
    const events: StreamEvent[] = []
    const parser = new AgentParser(
      'stream:conv1',
      'Claude',
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'stream-session',
      undefined,
      'claude',
      () => true
    )
    const feed = (...lines: object[]): void =>
      parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')

    feed(INIT, textDelta('m1', 'before '))
    parser.markTurnInterrupted()
    parser.supersedeInterruptedTurn()
    feed(textDelta('m1', 'after'), assistant('m1', 'before after'), RESULT_INTERRUPTED)
    feed(INIT, textDelta('m2', 'next'), assistant('m2', 'next'), RESULT)

    const text = events
      .filter((e) => e.type === 'agent:reasoning')
      .map((e) => e.content ?? '')
      .join('|')
    expect(text).toBe('before|next')
    expect(events.filter((e) => e.type === 'turn:end')).toHaveLength(1)
  })
})
