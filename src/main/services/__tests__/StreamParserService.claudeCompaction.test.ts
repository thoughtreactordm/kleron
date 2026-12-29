import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser } = await import('../ClaudeStreamParser')

// The fixture is a real `/compact` run captured from Claude Code 2.1.352 (`claude -p "/compact …"
// --resume <id> --output-format stream-json --verbose`), trimmed of the command list and with the
// summary text shortened.

function parse(lines: string[]): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new ClaudeStreamParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  parser.feed(lines.join('\n') + '\n')
  return events.filter((e) => e.type === 'agent:compaction')
}

function fixtureLines(): string[] {
  const raw = readFileSync(join(__dirname, 'fixtures/claude-compaction.ndjson'), 'utf-8')
  return raw.trim().split('\n').filter(Boolean)
}

describe('ClaudeStreamParser - context compaction', () => {
  it('emits started, then completed with the trigger and token counts', () => {
    const events = parse(fixtureLines())
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({
      type: 'agent:compaction',
      agentId: 'stream:conv1',
      compactionPhase: 'started'
    })
    expect(events[0].compactionTrigger).toBeUndefined()
    expect(events[1]).toMatchObject({
      type: 'agent:compaction',
      compactionPhase: 'completed',
      compactionTrigger: 'manual',
      compactionPreTokens: 26329,
      compactionPostTokens: 8408
    })
  })

  it('reads an automatic compaction as trigger auto', () => {
    const boundary = fixtureLines().find((l) => l.includes('"compact_boundary"'))!
    const auto = boundary.replace('"trigger":"manual"', '"trigger":"auto"')
    expect(parse([auto])[0]).toMatchObject({
      compactionPhase: 'completed',
      compactionTrigger: 'auto'
    })
  })

  it('emits failed when the compacting status ends without success', () => {
    const [failed] = parse([
      JSON.stringify({ type: 'system', subtype: 'status', status: null, compact_result: 'failed' })
    ])
    expect(failed).toMatchObject({ compactionPhase: 'failed', compactionError: 'failed' })
  })

  it('reports the start once when the compacting status repeats', () => {
    const line = JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })
    const events = parse([line, line, line])
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ compactionPhase: 'started' })
  })

  it('reports again for a second compaction after the first completes', () => {
    const start = JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })
    const boundary = fixtureLines().find((l) => l.includes('"compact_boundary"'))!
    const events = parse([start, start, boundary, start])
    expect(events.map((e) => e.compactionPhase)).toEqual(['started', 'completed', 'started'])
  })

  it('reports again after a failed compaction', () => {
    const start = JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })
    const failed = JSON.stringify({
      type: 'system',
      subtype: 'status',
      status: null,
      compact_result: 'failed'
    })
    const events = parse([start, failed, start])
    expect(events.map((e) => e.compactionPhase)).toEqual(['started', 'failed', 'started'])
  })

  it('reports again when a new run begins after an unfinished compaction', () => {
    const start = JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })
    const init = JSON.stringify({ type: 'system', subtype: 'init', model: 'm', session_id: 's' })
    const events = parse([start, init, start])
    expect(events.map((e) => e.compactionPhase)).toEqual(['started', 'started'])
  })

  it('reports again after a success status that arrives without a boundary', () => {
    const start = JSON.stringify({ type: 'system', subtype: 'status', status: 'compacting' })
    const success = JSON.stringify({
      type: 'system',
      subtype: 'status',
      status: null,
      compact_result: 'success'
    })
    const events = parse([start, success, start])
    expect(events.map((e) => e.compactionPhase)).toEqual(['started', 'started'])
  })

  it('reports again after a compaction that stopped without a result', () => {
    const status = (status: string | null): string =>
      JSON.stringify({ type: 'system', subtype: 'status', status })
    const events = parse([status('compacting'), status(null), status('compacting')])
    expect(events.map((e) => e.compactionPhase)).toEqual(['started', 'started'])
  })

  it('ignores other status changes', () => {
    expect(
      parse([JSON.stringify({ type: 'system', subtype: 'status', status: 'requesting' })])
    ).toEqual([])
  })
})
