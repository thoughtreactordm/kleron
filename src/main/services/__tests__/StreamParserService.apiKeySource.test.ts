import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

function parse(lines: object[]): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  parser.feed(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return events
}

// WS31-25: an API-billed Familiar run checks where the CLI's credentials came from.
describe('AgentParser - init apiKeySource', () => {
  const init = { type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's1' }

  it('carries the init apiKeySource on agent:started and turn:start', () => {
    const events = parse([{ ...init, apiKeySource: 'ANTHROPIC_API_KEY' }])
    const started = events.filter((e) => e.type === 'agent:started' || e.type === 'turn:start')
    expect(started.map((e) => e.type)).toEqual(['agent:started', 'turn:start'])
    for (const e of started) expect(e.apiKeySource).toBe('ANTHROPIC_API_KEY')
  })

  it('leaves it off when the init does not report one', () => {
    const events = parse([init])
    expect(events.find((e) => e.type === 'agent:started')).not.toHaveProperty('apiKeySource')
  })
})
