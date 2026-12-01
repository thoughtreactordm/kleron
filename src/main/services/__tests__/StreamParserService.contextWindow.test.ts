import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')
const { parentContextWindow } = await import('../streamParser/contextWindow')

function createParser(configuredModel: string): {
  events: StreamEvent[]
  feed: (...frames: unknown[]) => void
} {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    `stream:${configuredModel}`,
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session',
    configuredModel
  )
  const feed = (...frames: unknown[]): void =>
    parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return { events, feed }
}

function lastContextLimit(events: StreamEvent[]): number | undefined {
  return events.filter((e) => e.type === 'agent:usage' && e.contextLimit).at(-1)?.contextLimit
}

const init = (model: string): unknown => ({
  type: 'system',
  subtype: 'init',
  model,
  session_id: 'session-1'
})

const result = (modelUsage: Record<string, unknown>): unknown => ({
  type: 'result',
  subtype: 'success',
  total_cost_usd: 0.01,
  usage: { input_tokens: 10, output_tokens: 5 },
  modelUsage
})

describe('parentContextWindow', () => {
  it("picks the session model's window, not a subagent's larger one", () => {
    const usage = {
      'claude-opus-4-6': { contextWindow: 200_000 },
      'claude-sonnet-5': { contextWindow: 1_000_000 }
    }
    expect(parentContextWindow(usage, 'claude-opus-4-6')).toBe(200_000)
  })

  it('matches by canonicalModel and ignores a [1m] suffix', () => {
    const usage = {
      'claude-haiku-4-5-20251001': { contextWindow: 200_000, canonicalModel: 'claude-haiku-4-5' },
      'claude-opus-4-6[1m]': { contextWindow: 1_000_000 }
    }
    expect(parentContextWindow(usage, 'claude-haiku-4-5')).toBe(200_000)
    expect(parentContextWindow(usage, 'claude-opus-4-6')).toBe(1_000_000)
  })

  it('falls back to the only entry, then the largest, when nothing matches', () => {
    expect(parentContextWindow({ a: { contextWindow: 300_000 } }, 'other')).toBe(300_000)
    expect(
      parentContextWindow({ a: { contextWindow: 100 }, b: { contextWindow: 900 } }, 'other')
    ).toBe(900)
    expect(parentContextWindow({ a: {} }, 'a')).toBeUndefined()
  })
})

describe('AgentParser context limit', () => {
  it('treats Sonnet 5 as a native 1M model from turn 1', () => {
    const { events, feed } = createParser('claude-sonnet-5')
    feed(init('claude-sonnet-5'))
    expect(lastContextLimit(events)).toBe(1_000_000)
  })

  it('seeds a later session from the window learned under the configured id', () => {
    const first = createParser('haiku')
    first.feed(
      init('claude-haiku-4-5-20251001'),
      {
        type: 'assistant',
        message: {
          id: 'msg-1',
          model: 'claude-haiku-4-5-20251001',
          content: [{ type: 'text', text: 'hi' }],
          usage: { input_tokens: 100, output_tokens: 1 }
        }
      },
      result({
        'claude-haiku-4-5-20251001': { contextWindow: 150_000, canonicalModel: 'claude-haiku-4-5' }
      })
    )
    expect(lastContextLimit(first.events)).toBe(150_000)

    const second = createParser('haiku')
    second.feed(init('claude-haiku-4-5-20251001'))
    expect(lastContextLimit(second.events)).toBe(150_000)
  })
})
