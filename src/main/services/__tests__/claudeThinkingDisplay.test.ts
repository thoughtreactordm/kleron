import { describe, it, expect, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn() }))

import { STREAM_INPUT_FLAGS, resumeFlags } from '../claudeStreamFlags'
import { ClaudeStreamParser as AgentParser } from '../ClaudeStreamParser'

function parse(lines: object[]): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:test',
    'Claude',
    (e) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return events
}

function assistant(block: object): object {
  return { type: 'assistant', message: { id: 'msg_1', role: 'assistant', content: [block] } }
}

describe('Claude thinking display', () => {
  it('asks the CLI for summarized thinking on every stream session', () => {
    const i = STREAM_INPUT_FLAGS.indexOf('--thinking-display')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(STREAM_INPUT_FLAGS[i + 1]).toBe('summarized')
  })

  it('surfaces a summarized thinking block before the tool call', () => {
    const events = parse([
      assistant({ type: 'thinking', thinking: 'Checking the menus first.', signature: 'sig' }),
      assistant({ type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'a.ts' } })
    ])
    const kinds = events.map((e) => e.type).filter((t) => t !== 'agent:usage')
    expect(kinds.indexOf('agent:thinking')).toBeLessThan(kinds.indexOf('agent:tool-use'))
    expect(events.find((e) => e.type === 'agent:thinking')?.content).toBe(
      'Checking the menus first.'
    )
  })

  it('drops an omitted (empty, signature-only) thinking block', () => {
    const events = parse([assistant({ type: 'thinking', thinking: '', signature: 'sig' })])
    expect(events.some((e) => e.type === 'agent:thinking')).toBe(false)
  })
})

describe('resumeFlags', () => {
  it('resumes with the snapshot off so current steers apply', () => {
    expect(resumeFlags('sess-1')).toEqual(['--resume', 'sess-1', '--system-prompt-snapshot', 'off'])
  })

  it('adds --fork-session right after the resume pair when forking', () => {
    expect(resumeFlags('sess-1', true)).toEqual([
      '--resume',
      'sess-1',
      '--fork-session',
      '--system-prompt-snapshot',
      'off'
    ])
  })
})
