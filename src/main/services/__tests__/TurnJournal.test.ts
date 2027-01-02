import { describe, it, expect, beforeEach, vi } from 'vitest'

const diag = vi.hoisted(() => ({
  records: [] as Array<{ level: string; tag: string; data?: Record<string, unknown> }>
}))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: { level: string; tag: string; data?: Record<string, unknown> }) => {
    diag.records.push(r)
    return true
  }
}))

import { TurnJournal } from '../TurnJournal'
import type { StreamEvent } from '@shared/streamEvents'

describe('TurnJournal', () => {
  let journal: TurnJournal

  beforeEach(() => {
    journal = new TurnJournal()
  })

  function makeEvent(
    type: string,
    agentId = 'stream:conv-1',
    data: Record<string, unknown> = {}
  ): StreamEvent {
    return {
      type,
      agentId,
      timestamp: Date.now(),
      ...data
    } as StreamEvent
  }

  it('leaves out moves in the delegate queue, but keeps the job starting', () => {
    const task = (status: string): Record<string, unknown> => ({
      backgroundTask: { id: 'j', status }
    })
    journal.record([
      makeEvent('turn:start'),
      makeEvent('agent:task-started', undefined, task('queued')),
      makeEvent('agent:task-updated', undefined, task('queued')),
      makeEvent('agent:task-updated', undefined, task('running'))
    ])
    expect(journal.activeTurn('stream:conv-1')).toHaveLength(3)
  })

  it('opens an active turn on turn:start', () => {
    const start = makeEvent('turn:start', 'stream:conv-1', { agentLabel: 'Claude' })
    journal.record([start])

    const active = journal.activeTurn('stream:conv-1')
    expect(active).toEqual([start])
  })

  it('returns null when no turn is active or recorded', () => {
    expect(journal.activeTurn('stream:conv-none')).toBeNull()
  })

  it('ignores events that arrive before turn:start', () => {
    const text = makeEvent('agent:text', 'stream:conv-1', { content: 'hello' })
    journal.record([text])

    expect(journal.activeTurn('stream:conv-1')).toBeNull()
  })

  it('coalesces streamed text deltas so a long reply keeps its head', () => {
    const start = makeEvent('turn:start', 'stream:conv-1')
    const delta = (content: string): StreamEvent =>
      makeEvent('agent:reasoning', 'stream:conv-1', { message: '', content })
    const tool = makeEvent('agent:tool-use', 'stream:conv-1', { message: 'Read a.ts' })
    const whole = makeEvent('agent:reasoning', 'stream:conv-1', {
      message: 'Done',
      content: 'Done'
    })
    journal.record([start, ...Array.from({ length: 1500 }, (_, i) => delta(`${i % 10}`))])
    journal.record([tool, delta('a'), delta('b'), whole])

    const active = journal.activeTurn('stream:conv-1')!
    expect(active.map((e) => e.type)).toEqual([
      'turn:start',
      'agent:reasoning',
      'agent:tool-use',
      'agent:reasoning',
      'agent:reasoning'
    ])
    expect(active[1].content).toHaveLength(1500)
    expect(active[1].content!.startsWith('0123456789')).toBe(true)
    expect(active[3].content).toBe('ab')
    expect(active[4]).toBe(whole)
  })

  it('keeps a taken-back segment apart from the text around it', () => {
    const text = (content: string, segmentId: string, replaceSegment?: true): StreamEvent =>
      makeEvent('agent:thinking', undefined, { message: '', content, segmentId, replaceSegment })
    journal.record([
      makeEvent('turn:start'),
      text('first ', '1:1'),
      text('try', '1:1'),
      text('', '1:1', true),
      text('second ', '1:2'),
      text('try', '1:2')
    ])
    expect(
      journal.activeTurn('stream:conv-1')?.map((e) => [e.content, e.segmentId, e.replaceSegment])
    ).toEqual([
      [undefined, undefined, undefined],
      ['first try', '1:1', undefined],
      ['', '1:1', true],
      ['second try', '1:2', undefined]
    ])
  })

  it('appends content events to the active turn', () => {
    const start = makeEvent('turn:start', 'stream:conv-1', { agentLabel: 'Claude' })
    const thinking = makeEvent('agent:thinking', 'stream:conv-1', { content: 'hmm' })
    const tool = makeEvent('agent:tool-use', 'stream:conv-1', { tool: 'view_file' })
    journal.record([start, thinking, tool])

    const active = journal.activeTurn('stream:conv-1')
    expect(active).toEqual([start, thinking, tool])
  })

  it('skips non-replayable event types', () => {
    const start = makeEvent('turn:start', 'stream:conv-1')
    const raw = makeEvent('agent:raw', 'stream:conv-1', { raw: 'data' })
    const usage = makeEvent('agent:usage', 'stream:conv-1')
    const perm = makeEvent('agent:permission-request', 'stream:conv-1')
    const cost = makeEvent('agent:cost-update', 'stream:conv-1')
    const text = makeEvent('agent:text', 'stream:conv-1', { content: 'ok' })

    journal.record([start, raw, usage, perm, cost, text])

    const active = journal.activeTurn('stream:conv-1')
    expect(active).toEqual([start, text])
  })

  it.each(['turn:end', 'turn:waiting', 'agent:complete', 'agent:error'])(
    'closes the turn on terminal event %s',
    (termType) => {
      const start = makeEvent('turn:start', 'stream:conv-1')
      const text = makeEvent('agent:text', 'stream:conv-1', { content: 'final' })
      const term = makeEvent(termType, 'stream:conv-1')

      journal.record([start, text, term])

      expect(journal.activeTurn('stream:conv-1')).toBeNull()
    }
  )

  it('resets entry when a new turn:start arrives on the same terminal', () => {
    const start1 = makeEvent('turn:start', 'stream:conv-1', { turn: 1 })
    const text1 = makeEvent('agent:text', 'stream:conv-1', { content: 'first turn' })
    journal.record([start1, text1])

    const start2 = makeEvent('turn:start', 'stream:conv-1', { turn: 2 })
    const text2 = makeEvent('agent:text', 'stream:conv-1', { content: 'second turn' })
    journal.record([start2, text2])

    const active = journal.activeTurn('stream:conv-1')
    expect(active).toEqual([start2, text2])
  })

  it('preserves index 0 (turn:start) when exceeding MAX_EVENTS cap', () => {
    const start = makeEvent('turn:start', 'stream:conv-1', { agentLabel: 'Claude' })
    journal.record([start])

    const batch: StreamEvent[] = []
    for (let i = 1; i <= 1005; i++) {
      batch.push(makeEvent('agent:text', 'stream:conv-1', { seq: i }))
    }
    journal.record(batch)

    const active = journal.activeTurn('stream:conv-1')
    expect(active).not.toBeNull()
    expect(active?.length).toBe(1000)
    expect(active?.[0]).toEqual(start)

    expect((active?.[1] as unknown as { seq: number }).seq).toBe(7)

    expect((active?.[999] as unknown as { seq: number }).seq).toBe(1005)
  })

  it('forgets the terminal when forget() is called', () => {
    const start = makeEvent('turn:start', 'stream:conv-1')
    journal.record([start])
    expect(journal.activeTurn('stream:conv-1')).not.toBeNull()

    journal.forget('stream:conv-1')
    expect(journal.activeTurn('stream:conv-1')).toBeNull()
  })

  it('says when a running turn has lost events to the cap', () => {
    const id = 'stream:conv-long'
    journal.record([makeEvent('turn:start', id)])
    for (let i = 0; i < 999; i++) journal.record([makeEvent('agent:tool-use', id)])
    expect(journal.isTruncated(id)).toBe(false)
    journal.record([makeEvent('agent:tool-use', id)])
    expect(journal.isTruncated(id)).toBe(true)
    expect(journal.activeTurn(id)?.[0].type).toBe('turn:start')
    journal.record([makeEvent('turn:start', id)])
    expect(journal.isTruncated(id)).toBe(false)
  })

  it('counts the events lost to the cap by their own type', () => {
    vi.useFakeTimers()
    const id = 'stream:conv-overflow'
    journal.record([makeEvent('turn:start', id)])
    const lost = ['agent:tool-use', 'agent:tool-use', 'agent:compaction', 'agent:tool-use']
    for (const type of lost) journal.record([makeEvent(type, id)])
    for (let i = lost.length; i < 999; i++) journal.record([makeEvent('agent:tool-result', id)])
    diag.records.length = 0
    for (let i = 0; i < 3; i++) journal.record([makeEvent('agent:file-edit', id)])
    vi.advanceTimersByTime(61_000)
    journal.record([makeEvent('agent:file-edit', id)])
    vi.useRealTimers()

    expect(diag.records.map((r) => [r.data?.type, r.data?.repeats])).toEqual([
      ['agent:tool-use', undefined],
      ['agent:compaction', undefined],
      ['agent:tool-use', 1]
    ])
  })

  it('records pre-turn drops once per cause at debug level', () => {
    diag.records.length = 0
    journal.record([makeEvent('agent:text', 'stream:record-test-drop')])
    journal.record([makeEvent('agent:text', 'stream:record-test-drop')])
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'debug',
        tag: 'turn:journal',
        data: expect.objectContaining({ agentId: 'stream:record-test-drop', type: 'agent:text' })
      })
    ])
  })
})
