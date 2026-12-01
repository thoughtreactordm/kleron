import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

const INIT = { type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's1' }
const RESULT = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 }
const RESULT_INTERRUPTED = {
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  terminal_reason: 'aborted_streaming',
  total_cost_usd: 0.01
}
const text = (t: string): object => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text: t }] }
})

function setup(): {
  parser: InstanceType<typeof AgentParser>
  events: StreamEvent[]
  feed: (...lines: object[]) => void
} {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  const feed = (...lines: object[]): void =>
    parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return { parser, events, feed }
}

describe('AgentParser - interrupted turn', () => {
  it('drops the marked turn content through its result, passes its closer, then the next turn', () => {
    const { parser, events, feed } = setup()
    feed(INIT, text('before'))
    parser.markTurnInterrupted()
    feed(text('after'), RESULT_INTERRUPTED)
    expect(parser.hasOpenTurn()).toBe(false)
    feed(INIT, text('next'), RESULT)

    expect(
      events
        .filter((e) => e.type !== 'agent:usage')
        .map((e) => (e.type === 'agent:reasoning' ? `text:${e.content}` : e.type))
    ).toEqual([
      'agent:started',
      'turn:start',
      'text:before',
      // The interrupted turn's result still reports its cost and closes it.
      'agent:cost-update',
      'turn:end',
      'agent:handoff',
      'turn:start',
      'text:next',
      'agent:cost-update',
      'turn:end',
      'agent:handoff'
    ])
  })

  it('drops the closer too once a newer message supersedes the marked turn', () => {
    const { parser, events, feed } = setup()
    feed(INIT, text('before'))
    parser.markTurnInterrupted()
    parser.supersedeInterruptedTurn()
    feed(text('after'), RESULT_INTERRUPTED, INIT, text('next'), RESULT)

    expect(
      events
        .filter((e) => e.type.startsWith('turn:') || e.type === 'agent:reasoning')
        .map((e) => (e.type === 'agent:reasoning' ? `text:${e.content}` : e.type))
    ).toEqual(['turn:start', 'text:before', 'turn:start', 'text:next', 'turn:end'])
  })

  it('ignores a supersede with no marked turn', () => {
    const { parser, events, feed } = setup()
    feed(INIT, text('before'), RESULT)
    parser.supersedeInterruptedTurn()
    feed(INIT, text('reply'), RESULT)

    expect(events.filter((e) => e.type === 'turn:start')).toHaveLength(2)
  })

  it('clears the mark at process exit so a crash is still reported', () => {
    const { parser, events, feed } = setup()
    feed(INIT)
    parser.markTurnInterrupted()
    parser.feedStderr('fatal: something broke\n')
    parser.finalize(1)

    const error = events.find((e) => e.type === 'agent:error')
    expect(error?.message).toContain('something broke')
  })
})
