// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { CreateMessageInput } from '../../../shared/chatDb'

// A device may only send `role: 'user'` through `chat:addMessage`, so without
// main writing the row itself a phone's turn kept its question and lost the
// answer unless a desktop renderer happened to ingest the same stream (R1-10).

const record = vi.fn()
// The factory is hoisted above `record`, so it has to read it at call time.
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: unknown) => {
    record(r)
    return true
  }
}))

import { createTurnReplyWriter } from '../turnReplyWriter'

interface Written {
  projectKey: string
  conversationId: string
  input: CreateMessageInput
}

function harness(opts: { projectFor?: (id: string) => string | null; throws?: boolean } = {}): {
  writer: ReturnType<typeof createTurnReplyWriter>
  written: Written[]
} {
  const written: Written[] = []
  const writer = createTurnReplyWriter({
    router: { projectFor: opts.projectFor ?? (() => 'C:/proj') },
    write: ((projectKey: string, conversationId: string, input: CreateMessageInput) => {
      if (opts.throws) throw new Error('db is gone')
      written.push({ projectKey, conversationId, input })
      return { ...input, conversationId, parts: input.parts ?? [] }
    }) as never
  })
  return { writer, written }
}

const TERM = 'stream:conv-1'

function event(type: string, extra: Partial<StreamEvent> = {}): StreamEvent {
  return {
    type,
    agentId: TERM,
    timestamp: 1000,
    message: '',
    ...extra
  } as StreamEvent
}

function turn(...events: StreamEvent[]): StreamEvent[] {
  return [event('turn:start', { timestamp: 1000, agentLabel: 'Opus 5.5' }), ...events]
}

function text(content: string, extra: Partial<StreamEvent> = {}): StreamEvent {
  return event('agent:reasoning', { content, ...extra })
}

describe('turnReplyWriter', () => {
  beforeEach(() => record.mockClear())

  it("writes the turn's answer under the id derived from its turn:start", () => {
    const { writer, written } = harness()

    writer.onTurnComplete(turn(text('Hello '), text('world'), event('turn:end')))

    expect(written).toHaveLength(1)
    const { projectKey, conversationId, input } = written[0]
    expect(projectKey).toBe('C:/proj')
    expect(conversationId).toBe('conv-1')
    expect(input.id).toBe('reply-stream:conv-1-1000')
    expect(input.role).toBe('agent')
    expect(input.content).toBe('Hello world')
    expect(input.parts).toEqual([{ type: 'text', text: 'Hello world' }])
    expect(input.terminalId).toBe(TERM)
    expect(input.agentLabel).toBe('Opus 5.5')
    // No `before`, so the row lands at the end of the thread, which is where a
    // reply that has just finished belongs.
    expect(input.before).toBeUndefined()
    // A renderer may have written the richer bubble first; its row stands.
    expect(input.onConflict).toBe('ignore')
  })

  it('keeps thinking as its own part and out of the flat content', () => {
    const { writer, written } = harness()

    writer.onTurnComplete(
      turn(
        event('agent:thinking', { content: 'pondering' }),
        text('answer'),
        event('agent:complete')
      )
    )

    expect(written[0].input.parts).toEqual([
      { type: 'thinking', text: 'pondering' },
      { type: 'text', text: 'answer' }
    ])
    expect(written[0].input.content).toBe('answer')
  })

  it('lets a brand revise a segment it already sent', () => {
    const { writer, written } = harness()

    writer.onTurnComplete(
      turn(
        text('draft', { segmentId: 's1' }),
        text('final', { segmentId: 's1', replaceSegment: true }),
        event('turn:end')
      )
    )

    expect(written[0].input.content).toBe('final')
  })

  it('a permission pause is two rows, as it is two bubbles on the desk', () => {
    const { writer, written } = harness()

    // The prompt closes the turn, and `completeAgentMessage` closes the bubble
    // with it; the decision opens a fresh one below the echo.
    writer.onTurnComplete(turn(text('Before the prompt.'), event('turn:waiting')))
    writer.onTurnComplete([
      event('turn:start', { timestamp: 2000 }),
      text('After it.'),
      event('turn:end')
    ])

    expect(written.map((w) => [w.input.id, w.input.content])).toEqual([
      ['reply-stream:conv-1-1000', 'Before the prompt.'],
      ['reply-stream:conv-1-2000', 'After it.']
    ])
  })

  it('keeps where the reply ends in the session, so the desk can retry a phone turn', () => {
    const { writer, written } = harness()
    const sessionEntry = { sessionId: 's1', entryId: 'e9' }

    writer.onTurnComplete(turn(text('done'), event('turn:end', { sessionEntry })))

    expect(written[0].input.rewindPoint).toEqual({ end: sessionEntry })
  })

  it('writes nothing for a turn the agent ran by itself and had no answer in', () => {
    const { writer, written } = harness()

    writer.onTurnComplete(
      turn(
        event('agent:thinking', { content: 'nothing to add' }),
        event('turn:end', { answeredNothing: true })
      )
    )

    expect(written).toEqual([])
  })

  it('writes nothing for a turn that produced no text', () => {
    const { writer, written } = harness()

    // A `/compact` command bubble: the renderer removes it outright, so a row
    // from here would be one the desk never shows.
    writer.onTurnComplete(
      turn(
        event('agent:tool-use', { toolName: 'Read', callId: 't1' }),
        event('agent:tool-result', { callId: 't1', content: 'file' }),
        event('turn:end')
      )
    )

    expect(written).toEqual([])
  })

  it('leaves a turn alone when main cannot name its conversation', () => {
    const { writer, written } = harness()

    for (const agentId of ['term-oneshot', 'stream:__draft__', 'stream:exec-abc', 'stream:']) {
      writer.onTurnComplete([
        event('turn:start', { agentId }),
        event('agent:reasoning', { agentId, content: 'an answer' }),
        event('turn:end', { agentId })
      ])
    }

    expect(written).toEqual([])
  })

  it('drops the write when the conversation\u2019s space is no longer live', () => {
    const { writer, written } = harness({ projectFor: () => null })

    writer.onTurnComplete(turn(text('an answer'), event('turn:end')))

    expect(written).toEqual([])
    expect(record).not.toHaveBeenCalled()
  })

  it('reports a failed write rather than throwing into the broadcast tap', () => {
    const { writer } = harness({ throws: true })

    expect(() => writer.onTurnComplete(turn(text('an answer'), event('turn:end')))).not.toThrow()

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warn',
        tag: 'chat:reply-write-failed',
        data: expect.objectContaining({
          conversationId: 'conv-1',
          messageId: 'reply-stream:conv-1-1000',
          error: expect.objectContaining({ message: 'db is gone' })
        })
      })
    )
  })

  it('writes an out-of-turn background completion from the event itself', () => {
    const { writer, written } = harness()

    writer.onBackgroundCompletion(
      event('agent:background-complete', {
        timestamp: 5000,
        callId: 'run-7',
        content: 'the run finished'
      })
    )
    // Two runs can settle in the same millisecond, so the id is the call's.
    writer.onBackgroundCompletion(
      event('agent:background-complete', {
        timestamp: 5000,
        callId: 'run-8',
        content: 'the other one finished'
      })
    )

    expect(written.map((w) => w.input.id)).toEqual([
      'bg-stream:conv-1-run-7',
      'bg-stream:conv-1-run-8'
    ])
    expect(written[0].input).toMatchObject({
      role: 'agent',
      content: 'the run finished',
      parts: [{ type: 'text', text: 'the run finished' }]
    })
  })

  it('falls back to the timestamp when a background completion has no call id', () => {
    const { writer, written } = harness()

    writer.onBackgroundCompletion(
      event('agent:background-complete', { timestamp: 5000, content: 'the run finished' })
    )

    expect(written[0].input.id).toBe('bg-stream:conv-1-5000')
  })

  it('folds a background completion inside an open turn into no reply text', () => {
    const { writer, written } = harness()

    // It renders as its own bubble; the turn's reply must not swallow it.
    writer.onTurnComplete(
      turn(event('agent:background-complete', { content: 'the run finished' }), event('turn:end'))
    )

    expect(written).toEqual([])
  })
})
