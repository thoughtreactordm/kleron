import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser } = await import('../ClaudeStreamParser')

type Line = Record<string, unknown>
const INIT = { type: 'system', subtype: 'init', model: 'claude-opus', session_id: 's' }
const NOTIFICATION = {
  type: 'system',
  subtype: 'task_notification',
  task_id: 't1',
  status: 'stopped'
}
const ZERO = { input_tokens: 0, output_tokens: 0 }
const EMPTY = { type: 'result', subtype: 'success', is_error: false, usage: ZERO }
const ANSWERED = { ...EMPTY, usage: { input_tokens: 9, output_tokens: 5 } }
const says = (block: Line): Line => ({
  type: 'assistant',
  message: { id: 'm1', model: 'claude-opus', content: [block] }
})
const TEXT = says({ type: 'text', text: 'hello' })
const started = (id: string): Line => ({
  type: 'system',
  subtype: 'task_started',
  task_id: id,
  description: id
})

function session(): {
  parser: InstanceType<typeof ClaudeStreamParser>
  feed: (...lines: Line[]) => void
  ends: () => [string, true | undefined][]
  events: StreamEvent[]
} {
  const events: StreamEvent[] = []
  const parser = new ClaudeStreamParser(
    'stream:c1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  return {
    parser,
    events,
    feed: (...lines) => parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n'),
    ends: () =>
      events
        .filter((e) => e.type === 'turn:end' || e.type === 'turn:waiting')
        .map((e) => [e.type, e.answeredNothing])
  }
}

describe('ClaudeStreamParser - a turn the CLI ran for a task notification', () => {
  it('flags the empty turn, and not the one that answers the message', () => {
    const { parser, feed, ends } = session()
    feed(NOTIFICATION)
    parser.messageSent('go on')
    feed(INIT, EMPTY)
    expect(parser.isAwaitingReply()).toBe(true)
    feed(INIT, TEXT, ANSWERED)
    expect(parser.isAwaitingReply()).toBe(false)
    expect(ends()).toEqual([
      ['turn:end', true],
      ['turn:end', undefined]
    ])
  })

  it('flags it with nobody waiting, also when more tasks are running', () => {
    const { feed, ends } = session()
    feed(started('t2'), NOTIFICATION, INIT, EMPTY)
    expect(ends()).toEqual([['turn:waiting', true]])
  })

  it('counts a notification that arrived while the turn before was running', () => {
    const { feed, ends } = session()
    feed(INIT, TEXT, NOTIFICATION, ANSWERED, INIT, EMPTY)
    expect(ends()).toEqual([
      ['turn:end', undefined],
      ['turn:end', true]
    ])
  })

  it.each([
    ['text', TEXT],
    ['a thought', says({ type: 'thinking', thinking: 'hm' })],
    ['a tool call', says({ type: 'tool_use', id: 'c1', name: 'Bash', input: {} })],
    [
      'an API error',
      { ...says({ type: 'text', text: 'API Error: 529' }), isApiErrorMessage: true, error: 'x' }
    ],
    ['a compaction', { type: 'system', subtype: 'compact_boundary', compact_metadata: {} }]
  ])('never flags a notification turn with %s', (_what, line) => {
    const { feed, ends } = session()
    feed(NOTIFICATION, INIT, line, EMPTY)
    expect(ends()).toEqual([['turn:end', undefined]])
  })

  it.each([
    ['used output tokens', ANSWERED],
    ['failed', { ...EMPTY, is_error: true, result: 'Overloaded' }],
    ['ran a local command', { ...EMPTY, local_command: 'clear' }]
  ])('never flags a notification turn that %s', (_what, result) => {
    const { feed, ends } = session()
    feed(NOTIFICATION, INIT, result)
    expect(ends()).toEqual([['turn:end', undefined]])
  })

  it('never flags an empty reply to a message, nor a slash command with no output', () => {
    const { parser, feed, ends } = session()
    parser.messageSent('hello')
    feed(INIT, EMPTY)
    expect(parser.isAwaitingReply()).toBe(false)

    feed(NOTIFICATION)
    parser.messageSent('/clear')
    feed(INIT, EMPTY)
    expect(parser.isAwaitingReply()).toBe(false)
    expect(ends()).toEqual([
      ['turn:end', undefined],
      ['turn:end', undefined]
    ])
  })

  it('never flags a turn the user stopped', () => {
    const { parser, feed, ends } = session()
    feed(NOTIFICATION)
    parser.messageSent('go on')
    parser.markTurnInterrupted()
    feed(INIT, EMPTY)
    expect(parser.isAwaitingReply()).toBe(false)
    expect(ends()).toEqual([['turn:end', undefined]])
  })

  it('takes the word of a result that says what started its turn', () => {
    const { feed, ends } = session()
    feed(INIT, { ...EMPTY, origin: { kind: 'task-notification' } })
    feed(NOTIFICATION, INIT, { ...EMPTY, origin: { kind: 'human' } })
    expect(ends()).toEqual([
      ['turn:end', true],
      ['turn:end', undefined]
    ])
  })
})

describe('ClaudeStreamParser - a background task that ends without a word', () => {
  const live = (...ids: string[]): Line => ({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: ids.map((task_id) => ({ task_id, task_type: 'local_agent', description: task_id }))
  })
  const done = (events: StreamEvent[]): [string | undefined, string | undefined][] =>
    events
      .filter((e) => e.type === 'agent:task-done')
      .map((e) => [e.backgroundTask?.id, e.backgroundTask?.status])

  it('is abandoned once the CLI stops listing it, and no longer parks the turn', () => {
    const { feed, events, ends } = session()
    feed(INIT, started('a'), started('b'), live('a', 'b'), live('a'))
    expect(done(events)).toEqual([['b', 'abandoned']])
    feed({ ...NOTIFICATION, task_id: 'a', status: 'completed' }, live(), ANSWERED)
    expect(done(events)).toEqual([
      ['b', 'abandoned'],
      ['a', 'done']
    ])
    expect(ends()).toEqual([['turn:end', undefined]])
  })

  it('leaves a paused task, and one the CLI never listed', () => {
    const { feed, events } = session()
    feed(INIT, started('paused'), started('foreground'), live('paused'))
    feed({
      type: 'system',
      subtype: 'task_updated',
      task_id: 'paused',
      patch: { status: 'paused' }
    })
    feed(live())
    expect(done(events)).toEqual([])
  })
})
