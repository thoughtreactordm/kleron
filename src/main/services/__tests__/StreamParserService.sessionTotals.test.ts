import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AgentCostData, StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')
type AgentParserInstance = InstanceType<typeof AgentParser>

function createParser(): {
  events: StreamEvent[]
  costUpdates: AgentCostData[]
  parser: AgentParserInstance
} {
  const events: StreamEvent[] = []
  const costUpdates: AgentCostData[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    (c: AgentCostData) => costUpdates.push(c),
    () => {},
    'stream-session'
  )
  return { events, costUpdates, parser }
}

function loadFixtureLines(): string[] {
  const raw = readFileSync(join(__dirname, 'fixtures/claude-session-totals.ndjson'), 'utf-8')
  return raw.trim().split('\n').filter(Boolean)
}

describe('AgentParser - session totals and frame deduplication', () => {
  it('dedupes repeated assistant frames with the same message.id (F1)', () => {
    const fixture = loadFixtureLines()
    const { costUpdates, parser } = createParser()

    // Line 0: init, Line 1: rate_limit, Line 2: msg1 block 1 (thinking)
    parser.feed(fixture.slice(0, 3).join('\n') + '\n')
    const costAfterBlock1 = costUpdates[costUpdates.length - 1]
    expect(costAfterBlock1).toMatchObject({
      inputTokens: 10,
      cacheCreateTokens: 25654,
      cacheReadTokens: 0,
      outputTokens: 0
    })

    // Line 3: msg1 block 2 (tool_use) repeating the same message.id and usage
    parser.feed(fixture[3] + '\n')
    const costAfterBlock2 = costUpdates[costUpdates.length - 1]
    expect(costAfterBlock2).toMatchObject({
      inputTokens: 10,
      cacheCreateTokens: 25654,
      cacheReadTokens: 0,
      outputTokens: 0
    })

    // Line 4: msg2 block 1 (thinking), Line 5: msg2 block 2 (text)
    parser.feed(fixture.slice(4, 6).join('\n') + '\n')
    const costAfterMsg2 = costUpdates[costUpdates.length - 1]
    expect(costAfterMsg2).toMatchObject({
      inputTokens: 18,
      cacheCreateTokens: 27024,
      cacheReadTokens: 25654,
      outputTokens: 0
    })
  })

  it('preserves totals through the result frame for a well-formed turn (F1, F10)', () => {
    const fixture = loadFixtureLines()
    const { costUpdates, events, parser } = createParser()

    // Feed up through line 5 (just before the result frame)
    parser.feed(fixture.slice(0, 6).join('\n') + '\n')
    const preResultCost = costUpdates[costUpdates.length - 1]
    expect(preResultCost.inputTokens).toBe(18)
    expect(preResultCost.cacheCreateTokens).toBe(27024)
    expect(preResultCost.cacheReadTokens).toBe(25654)
    expect(preResultCost.outputTokens).toBe(0)

    // Feed line 6 (result frame)
    parser.feed(fixture[6] + '\n')
    const postResultCost = costUpdates[costUpdates.length - 1]
    expect(postResultCost.inputTokens).toBe(preResultCost.inputTokens)
    expect(postResultCost.cacheCreateTokens).toBe(preResultCost.cacheCreateTokens)
    expect(postResultCost.cacheReadTokens).toBe(preResultCost.cacheReadTokens)
    expect(postResultCost.outputTokens).toBe(259)
    expect(postResultCost.costUsd).toBeCloseTo(0.0799044, 6)

    const turnEnd = events.find((e) => e.type === 'turn:end')
    expect(turnEnd).toBeDefined()
    expect(turnEnd?.turnInputTokens).toBe(18)
    expect(turnEnd?.turnOutputTokens).toBe(259)
  })

  it('leaves totals equal to the sum of distinct messages if turn ends without result (F1)', () => {
    const fixture = loadFixtureLines()
    const { events, parser } = createParser()

    // Stream stops before result (lines 0 to 5)
    parser.feed(fixture.slice(0, 6).join('\n') + '\n')
    parser.finalize()

    const complete = events.find((e) => e.type === 'agent:complete')
    expect(complete).toBeDefined()
    expect(complete?.inputTokens).toBe(18)
    expect(complete?.cacheCreateTokens).toBe(27024)
    expect(complete?.cacheReadTokens).toBe(25654)
  })

  it('runs two turns and matches capture semantics: per-turn result.usage, cumulative cost (F11)', () => {
    const fixture = loadFixtureLines()
    const { costUpdates, events, parser } = createParser()

    // Feed all 11 lines of the fixture (2 full turns)
    parser.feed(fixture.join('\n') + '\n')

    const turnEnds = events.filter((e) => e.type === 'turn:end')
    expect(turnEnds).toHaveLength(2)

    // Turn 1 result
    expect(turnEnds[0]).toMatchObject({
      turnInputTokens: 18,
      turnOutputTokens: 259,
      turnCacheCreateTokens: 27024,
      turnCacheReadTokens: 25654,
      turnCostUsd: 0.0799044
    })

    // Turn 2 result carries per-turn usage and cumulative session totals
    expect(turnEnds[1]).toMatchObject({
      turnInputTokens: 10,
      turnOutputTokens: 52,
      turnCacheCreateTokens: 521,
      turnCacheReadTokens: 27024
    })
    expect(turnEnds[1].turnCostUsd).toBeCloseTo(0.0839188 - 0.0799044, 6)

    const finalCost = costUpdates[costUpdates.length - 1]
    expect(finalCost.inputTokens).toBe(28)
    expect(finalCost.outputTokens).toBe(311)
    expect(finalCost.cacheCreateTokens).toBe(27545)
    expect(finalCost.cacheReadTokens).toBe(52678)
    expect(finalCost.costUsd).toBeCloseTo(0.0839188, 6)

    // A persistent session sends `init` before every turn (WS9-24), so the
    // init count is the turn count. `result.num_turns` is per prompt, not this.
    const usage = events.filter((e) => e.type === 'agent:usage')
    expect(usage[usage.length - 1].turnCount).toBe(2)
  })

  it('resets session totals and emits explicit zero counters on new CLI process start (F5)', () => {
    const fixture = loadFixtureLines()
    const { parser: p1 } = createParser()
    p1.feed(fixture.slice(0, 7).join('\n') + '\n')

    // New process starts with a fresh parser
    const { events: p2Events, parser: p2 } = createParser()
    p2.feed(fixture[0] + '\n')

    const initialUsage = p2Events.find((e) => e.type === 'agent:usage')
    expect(initialUsage).toBeDefined()
    expect(initialUsage).toMatchObject({
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      cacheCreateTokens: 0,
      cacheReadTokens: 0,
      turnInputTokens: 0,
      turnOutputTokens: 0,
      turnCostUsd: 0
    })
  })

  it('clears cacheMissReason on the next turn init (F5)', () => {
    const { events, parser } = createParser()

    // Turn 1 with cache miss
    parser.feed(
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        model: 'claude-haiku-4-5-20251001'
      }) + '\n'
    )
    parser.feed(
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg_t1',
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 100,
            cache_read_input_tokens: 0,
            cache_miss_reason: 'tools_changed'
          }
        }
      }) + '\n'
    )

    const t1Usage = events.filter((e) => e.type === 'agent:usage')
    expect(t1Usage[t1Usage.length - 1].cacheMissReason).toBe('tools_changed')

    // Turn 2 with no cache miss
    parser.feed(
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        model: 'claude-haiku-4-5-20251001'
      }) + '\n'
    )
    parser.feed(
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg_t2',
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 100,
            cache_read_input_tokens: 0
          }
        }
      }) + '\n'
    )

    const allUsage = events.filter((e) => e.type === 'agent:usage')
    const t2Usage = allUsage[allUsage.length - 1]
    expect(t2Usage.cacheMissReason).toBeUndefined()
  })

  it('calculates context occupancy as of last request input without placeholder output tokens (F10)', () => {
    const { events, parser } = createParser()
    parser.feed(
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg_ctx',
          usage: {
            input_tokens: 10,
            cache_creation_input_tokens: 25654,
            cache_read_input_tokens: 0,
            output_tokens: 7
          }
        }
      }) + '\n'
    )

    const usage = events.find((e) => e.type === 'agent:usage')
    expect(usage?.contextUsedTokens).toBe(25664)
  })
})
