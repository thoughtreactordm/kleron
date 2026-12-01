import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

interface Harness {
  events: StreamEvent[]
  decisions: string[][]
  parser: InstanceType<typeof AgentParser>
  feed: (...frames: object[]) => void
}

function harness(streamReplies?: () => boolean): Harness {
  const events: StreamEvent[] = []
  const decisions: string[][] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    (handoff: { decisions: string[] }) => decisions.push(handoff.decisions),
    'stream-session',
    undefined,
    'claude',
    streamReplies
  )
  return {
    events,
    decisions,
    parser,
    feed: (...frames) => parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  }
}

const MSG = 'msg_1'
const init = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's1' }
const result = { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 }

const streamEvent = (event: object, id = MSG, parent: string | null = null): object => ({
  type: 'stream_event',
  event,
  parent_tool_use_id: parent,
  api_message_id: id
})
const start = (
  index: number,
  type: 'text' | 'thinking' | 'tool_use',
  id?: string,
  parent: string | null = null
): object =>
  streamEvent({ type: 'content_block_start', index, content_block: { type, text: '' } }, id, parent)
const stop = (index: number, id?: string): object =>
  streamEvent({ type: 'content_block_stop', index }, id)
const textDelta = (
  index: number,
  text: string,
  id?: string,
  parent: string | null = null
): object =>
  streamEvent(
    { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
    id,
    parent
  )
const thinkingDelta = (index: number, thinking: string, id?: string): object =>
  streamEvent(
    { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking } },
    id
  )
const assistant = (block: object, id = MSG): object => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, model: 'claude-sonnet-5-5', role: 'assistant', content: [block] }
})

const ofType = (events: StreamEvent[], type: string): StreamEvent[] =>
  events.filter((e) => e.type === type)
const joined = (events: StreamEvent[], type: string): string =>
  ofType(events, type)
    .map((e) => e.content ?? '')
    .join('')

describe('Claude token streaming (stream-session)', () => {
  it('streams thinking then text once, before the whole assistant lines', () => {
    const h = harness()
    h.feed(init, start(0, 'thinking'), thinkingDelta(0, 'Let me '), thinkingDelta(0, 'think.'))
    // First delta is out before any whole-block line has been fed.
    expect(ofType(h.events, 'agent:thinking').length).toBeGreaterThan(0)
    h.feed(
      assistant({ type: 'thinking', thinking: 'Let me think.', signature: 'sig' }),
      stop(0),
      start(1, 'text'),
      textDelta(1, ' Hello'),
      textDelta(1, ' there, '),
      textDelta(1, 'world.\n')
    )
    expect(ofType(h.events, 'agent:reasoning').length).toBeGreaterThan(1)
    h.feed(assistant({ type: 'text', text: '\n\nHello there, world.\n' }), stop(1), result)

    expect(joined(h.events, 'agent:thinking')).toBe('Let me think.')
    expect(joined(h.events, 'agent:reasoning')).toBe('Hello there, world.')
    expect(ofType(h.events, 'agent:reasoning').every((e) => e.message === '')).toBe(true)
  })

  it('keeps the tool call coming from the whole line, once', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'thinking'),
      thinkingDelta(0, 'Plan.'),
      assistant({ type: 'thinking', thinking: 'Plan.', signature: 's' }),
      stop(0),
      start(1, 'text'),
      textDelta(1, 'Reading it.'),
      assistant({ type: 'text', text: 'Reading it.' }),
      stop(1),
      start(2, 'tool_use'),
      streamEvent({
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'input_json_delta', partial_json: '{"file_path":"a' }
      }),
      streamEvent({
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'signature_delta', signature: 'x' }
      }),
      assistant({ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'a.ts' } }),
      stop(2),
      result
    )
    const tools = ofType(h.events, 'agent:tool-use')
    expect(tools).toHaveLength(1)
    expect(tools[0].toolName).toBe('Read')
    expect(ofType(h.events, 'agent:reasoning')[0].message).toBe('')
    expect(joined(h.events, 'agent:reasoning')).toBe('Reading it.')
    expect(joined(h.events, 'agent:thinking')).toBe('Plan.')
  })

  it('does not duplicate when the whole line arrives after content_block_stop', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text'),
      textDelta(0, 'Same '),
      textDelta(0, 'text.'),
      stop(0),
      assistant({ type: 'text', text: 'Same text.' }),
      result
    )
    expect(joined(h.events, 'agent:reasoning')).toBe('Same text.')
    expect(ofType(h.events, 'agent:reasoning')).toHaveLength(2)
  })

  it('emits a second text block whole when only the first was streamed', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text'),
      textDelta(0, 'First.'),
      assistant({ type: 'text', text: 'First.' }),
      stop(0),
      // No content_block_start or deltas for the second block.
      assistant({ type: 'text', text: '  Second, whole.  ' }),
      result
    )
    const texts = ofType(h.events, 'agent:reasoning').map((e) => e.content)
    expect(texts).toEqual(['First.', 'Second, whole.'])
    expect(ofType(h.events, 'agent:reasoning')[0].message).toBe('')
  })

  it('emits a first text block whole when only the second was streamed', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text'),
      start(1, 'text'),
      textDelta(1, 'Streamed.'),
      assistant({ type: 'text', text: 'Whole.' }),
      assistant({ type: 'text', text: 'Streamed.' }),
      result
    )
    expect(ofType(h.events, 'agent:reasoning').map((e) => e.content)).toEqual([
      'Streamed.',
      'Whole.'
    ])
  })

  it('without stream events emits the whole-block events as before', () => {
    const h = harness()
    h.feed(
      init,
      assistant({ type: 'thinking', thinking: 'Hmm.', signature: 's' }),
      assistant({ type: 'text', text: '  Hello.  \n' }),
      result
    )
    const reasoning = ofType(h.events, 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].message).toBe('Hello.')
    expect(reasoning[0].content).toBe('Hello.')
    const thinking = ofType(h.events, 'agent:thinking')
    expect(thinking).toHaveLength(1)
    expect(thinking[0].message).toBe('Thinking: Hmm.')
  })

  it('drops leading whitespace and emits nothing for a whitespace-only block', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text'),
      textDelta(0, '\n\n'),
      textDelta(0, '  '),
      assistant({ type: 'text', text: '\n\n  ' }),
      stop(0),
      start(1, 'text'),
      textDelta(1, '\n'),
      textDelta(1, ' Hi'),
      textDelta(1, ' \n there'),
      assistant({ type: 'text', text: '\n Hi \n there' }),
      stop(1),
      result
    )
    const texts = ofType(h.events, 'agent:reasoning').map((e) => e.content)
    expect(texts).toEqual(['Hi', ' \n there'])
  })

  it('ignores a delta with no block index', () => {
    const h = harness()
    h.feed(
      init,
      streamEvent({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'lost' } }),
      result
    )
    expect(ofType(h.events, 'agent:reasoning')).toHaveLength(0)
    expect(ofType(h.events, 'agent:warning')).toHaveLength(0)
  })

  it('still warns for an API-error line whose message id was streamed', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text'),
      textDelta(0, 'Partial.'),
      { ...(assistant({ type: 'text', text: 'Boom.' }) as object), error: 'api_error' },
      result
    )
    expect(ofType(h.events, 'agent:warning').map((e) => e.message)).toEqual(['Boom.'])
  })

  it('previews long streamed blocks exactly as the whole-block branch does', () => {
    const longText = 'word '.repeat(200).trim()
    const longThinking = 'idea '.repeat(100).trim()
    const chunks = (t: string): string[] => t.match(/.{1,7}/g)!
    const h = harness()
    h.feed(init, start(0, 'thinking'), ...chunks(longThinking).map((c) => thinkingDelta(0, c)))
    h.feed(start(1, 'text'), ...chunks(longText).map((c) => textDelta(1, c)))
    const ring = (h.parser as unknown as { ringBuffer: StreamEvent[] }).ringBuffer
    const whole = harness()
    whole.feed(
      init,
      assistant({ type: 'thinking', thinking: longThinking }),
      assistant({ type: 'text', text: longText })
    )
    for (const type of ['agent:thinking', 'agent:reasoning']) {
      const streamed = ring.filter((e) => e.type === type)
      expect(streamed).toHaveLength(1)
      const expected = ofType(whole.events, type)[0]
      expect(streamed[0].message).toBe(expected.message)
      expect(streamed[0].content).toBe(expected.content)
    }
    expect(ring.find((e) => e.type === 'agent:reasoning')!.message).toBe(longText.slice(0, 300))
  })

  it('ignores stream events from a subagent', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text', MSG, 'toolu_parent'),
      textDelta(0, 'from a subagent', MSG, 'toolu_parent'),
      result
    )
    expect(ofType(h.events, 'agent:reasoning')).toHaveLength(0)
  })

  it('keeps one ring-buffer event per block, shaped like the whole-block event', () => {
    const h = harness()
    const text = 'I decided to use the cache.'
    h.feed(init, start(0, 'text'), textDelta(0, 'I decided '), textDelta(0, 'to use '))
    const ring = (): StreamEvent[] =>
      (h.parser as unknown as { ringBuffer: StreamEvent[] }).ringBuffer.filter(
        (e) => e.type === 'agent:reasoning'
      )
    // Mid-stream: one coalesced event holding the text so far.
    expect(ring()).toHaveLength(1)
    expect(ring()[0].content).toBe('I decided to use')

    h.feed(textDelta(0, 'the cache.\n'), assistant({ type: 'text', text: `${text}\n` }), stop(0))
    expect(ring()).toHaveLength(1)
    expect(ring()[0].content).toBe(text)
    expect(ring()[0].message).toBe(text)

    h.feed(result)
    // Handoff extraction reads that event, exactly as it does the whole-block one.
    const whole = harness()
    whole.feed(init, assistant({ type: 'text', text }), result)
    expect(h.decisions).toEqual(whole.decisions)
    expect(h.decisions[0]).toEqual([text])
  })

  it('hands off the head of a reply that was cut off mid-stream', () => {
    const h = harness()
    h.feed(init, start(0, 'text'), textDelta(0, 'I decided to '), textDelta(0, 'stop here'), result)
    expect(h.decisions[0]).toEqual(['I decided to stop here'])
  })

  it('counts streamed blocks per message id and resets on the next turn', () => {
    const h = harness()
    h.feed(
      init,
      start(0, 'text', 'msg_a'),
      textDelta(0, 'One.', 'msg_a'),
      assistant({ type: 'text', text: 'One.' }, 'msg_a'),
      result,
      init,
      // A different message with the same shape is not mistaken for the first.
      assistant({ type: 'text', text: 'Two, whole.' }, 'msg_b'),
      result
    )
    expect(ofType(h.events, 'agent:reasoning').map((e) => e.content)).toEqual([
      'One.',
      'Two, whole.'
    ])
  })
})

describe('Claude token streaming switch (streamReplies)', () => {
  const thinkingLine = assistant({ type: 'thinking', thinking: 'Let me think.', signature: 's' })
  const textLine = assistant({ type: 'text', text: '\n\nHello there, world.\n' })
  const isDelta = (e: StreamEvent): boolean => e.message === ''
  const ring = (h: Harness): StreamEvent[] =>
    (h.parser as unknown as { ringBuffer: StreamEvent[] }).ringBuffer.filter(
      (e) => e.type === 'agent:reasoning' || e.type === 'agent:thinking'
    )
  // The stream events of a two-block message, between the whole-block lines.
  const thinkingStream = [
    start(0, 'thinking'),
    thinkingDelta(0, 'Let me '),
    thinkingDelta(0, 'think.')
  ]
  const textStream = [
    start(1, 'text'),
    textDelta(1, ' Hello'),
    textDelta(1, ' there, '),
    textDelta(1, 'world.\n')
  ]

  it('off for the whole message: no deltas, one whole-block event per block', () => {
    const on = { value: false }
    const h = harness(() => on.value)
    h.feed(init, ...thinkingStream, thinkingLine, stop(0), ...textStream, textLine, stop(1), result)

    const plain = harness()
    plain.feed(init, thinkingLine, textLine, result)

    const reasoning = ofType(h.events, 'agent:reasoning')
    const thinking = ofType(h.events, 'agent:thinking')
    expect(reasoning.some(isDelta) || thinking.some(isDelta)).toBe(false)
    expect(reasoning).toHaveLength(1)
    expect(thinking).toHaveLength(1)
    const strip = (events: StreamEvent[]): object[] =>
      events
        .filter((e) => e.type === 'agent:reasoning' || e.type === 'agent:thinking')
        .map((e) => ({ type: e.type, message: e.message, content: e.content }))
    expect(strip(h.events)).toEqual(strip(plain.events))
    expect(ring(h).map((e) => [e.type, e.message, e.content])).toEqual(
      ring(plain).map((e) => [e.type, e.message, e.content])
    )
    expect(h.decisions).toEqual(plain.decisions)
  })

  it('on to off between blocks: thinking streams, text arrives whole', () => {
    const state = { on: true }
    const h = harness(() => state.on)
    h.feed(init, ...thinkingStream, thinkingLine, stop(0))
    state.on = false
    h.feed(...textStream, textLine, stop(1), result)

    expect(joined(h.events, 'agent:thinking')).toBe('Let me think.')
    expect(ofType(h.events, 'agent:thinking').length).toBeGreaterThan(1)
    const reasoning = ofType(h.events, 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].message).toBe('Hello there, world.')
    expect(reasoning[0].content).toBe('Hello there, world.')
  })

  it('off to on between blocks: first block whole, second as deltas', () => {
    const state = { on: false }
    const h = harness(() => state.on)
    h.feed(init, ...thinkingStream, thinkingLine, stop(0))
    state.on = true
    h.feed(...textStream, textLine, stop(1), result)

    const thinking = ofType(h.events, 'agent:thinking')
    expect(thinking).toHaveLength(1)
    expect(thinking[0].message).toBe('Thinking: Let me think.')
    expect(joined(h.events, 'agent:reasoning')).toBe('Hello there, world.')
    expect(ofType(h.events, 'agent:reasoning').length).toBeGreaterThan(1)
    expect(ofType(h.events, 'agent:reasoning').every(isDelta)).toBe(true)
  })

  it('flipped off in the middle of a block: the block keeps streaming, text once', () => {
    const state = { on: true }
    const h = harness(() => state.on)
    h.feed(init, start(0, 'text'), textDelta(0, 'Hello '))
    state.on = false
    h.feed(textDelta(0, 'world.'), assistant({ type: 'text', text: 'Hello world.' }), stop(0))
    expect(ofType(h.events, 'agent:reasoning').every(isDelta)).toBe(true)
    expect(joined(h.events, 'agent:reasoning')).toBe('Hello world.')
    // The next block, seen with the switch off, comes whole.
    h.feed(assistant({ type: 'text', text: 'Next.' }), result)
    expect(ofType(h.events, 'agent:reasoning').map((e) => e.content)).toContain('Next.')
    expect(joined(h.events, 'agent:reasoning')).toBe('Hello world.Next.')
  })

  it('flipped on in the middle of a block: the block stays whole, text once', () => {
    const state = { on: false }
    const h = harness(() => state.on)
    h.feed(init, start(0, 'text'), textDelta(0, 'Hello '))
    state.on = true
    h.feed(
      textDelta(0, 'world.'),
      assistant({ type: 'text', text: 'Hello world.' }),
      stop(0),
      result
    )
    const reasoning = ofType(h.events, 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].content).toBe('Hello world.')
    expect(reasoning[0].message).toBe('Hello world.')
  })

  it('keeps later blocks aligned when an earlier one was not live', () => {
    const state = { on: false }
    const h = harness(() => state.on)
    h.feed(init, start(0, 'text'), textDelta(0, 'One.'))
    state.on = true
    h.feed(start(1, 'text'), textDelta(1, 'Two.'))
    h.feed(
      assistant({ type: 'text', text: 'One.' }),
      assistant({ type: 'text', text: 'Two.' }),
      result
    )
    expect(ofType(h.events, 'agent:reasoning').map((e) => [e.message, e.content])).toEqual([
      // The streamed delta goes out as it arrives; the whole block follows with the line.
      ['', 'Two.'],
      ['One.', 'One.']
    ])
  })
})
