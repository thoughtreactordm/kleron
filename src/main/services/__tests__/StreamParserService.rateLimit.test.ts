import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

function run(frames: object[]): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return events
}

function rateLimit(rateLimitType: string, percentUsed: number, resetsAt: number): object {
  return {
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed',
      rateLimitType,
      resetsAt,
      percentUsed,
      isUsingOverage: false
    }
  }
}

describe('rate_limit_event → agent:usage', () => {
  it('keeps five-hour and seven-day windows apart instead of letting the weekly clobber the session', () => {
    const events = run([
      rateLimit('five_hour', 9, 1_790_040_000),
      rateLimit('seven_day', 73, 1_790_500_000)
    ])
    const usage = events.filter((e) => e.type === 'agent:usage')
    expect(usage).toHaveLength(2)
    expect(usage[0]).toMatchObject({ fiveHourPercentUsed: 9, fiveHourResetsAt: 1_790_040_000 })
    expect(usage[0].sevenDayPercentUsed).toBeUndefined()
    expect(usage[1]).toMatchObject({
      fiveHourPercentUsed: 9,
      fiveHourResetsAt: 1_790_040_000,
      sevenDayPercentUsed: 73,
      sevenDayResetsAt: 1_790_500_000
    })
  })

  it('treats an untyped event as the five-hour window (older CLI shape)', () => {
    const events = run([
      { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', percentUsed: 42 } }
    ])
    const usage = events.find((e) => e.type === 'agent:usage')
    expect(usage).toMatchObject({ fiveHourPercentUsed: 42, rateLimitStatus: 'allowed' })
  })

  it('reads unifiedWindows payload verbatim from real capture and populates both windows', () => {
    const events = run([
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: 1789630800,
          rateLimitType: 'five_hour',
          overageStatus: 'rejected',
          overageDisabledReason: 'org_level_disabled',
          isUsingOverage: false,
          unifiedWindows: {
            five_hour: { utilization: 0.78, resetsAt: 1789630800 },
            seven_day: { utilization: 0.68, resetsAt: 1789873200 }
          }
        }
      }
    ])
    const usage = events.find((e) => e.type === 'agent:usage')
    expect(usage).toMatchObject({
      fiveHourPercentUsed: 78,
      fiveHourResetsAt: 1789630800,
      sevenDayPercentUsed: 68,
      sevenDayResetsAt: 1789873200,
      rateLimitStatus: 'allowed',
      isUsingOverage: false
    })
  })

  it('updates five-hour and seven-day values when a subsequent event arrives', () => {
    const events = run([
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: 1789630800,
          rateLimitType: 'five_hour',
          overageStatus: 'rejected',
          overageDisabledReason: 'org_level_disabled',
          isUsingOverage: false,
          unifiedWindows: {
            five_hour: { utilization: 0.78, resetsAt: 1789630800 },
            seven_day: { utilization: 0.68, resetsAt: 1789873200 }
          }
        }
      },
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'allowed',
          resetsAt: 1789634400,
          rateLimitType: 'five_hour',
          isUsingOverage: false,
          unifiedWindows: {
            five_hour: { utilization: 0.82, resetsAt: 1789634400 },
            seven_day: { utilization: 0.71, resetsAt: 1789873200 }
          }
        }
      }
    ])
    const usage = events.filter((e) => e.type === 'agent:usage')
    expect(usage).toHaveLength(2)
    expect(usage[1]).toMatchObject({
      fiveHourPercentUsed: 82,
      fiveHourResetsAt: 1789634400,
      sevenDayPercentUsed: 71,
      sevenDayResetsAt: 1789873200
    })
  })

  it('carries window type on rate_limited status for weekly window', () => {
    const events = run([
      {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rate_limited',
          rateLimitType: 'seven_day',
          resetsAt: 1789873200
        }
      }
    ])
    const usage = events.find((e) => e.type === 'agent:usage')
    expect(usage).toMatchObject({
      rateLimitStatus: 'rate_limited:seven_day',
      sevenDayResetsAt: 1789873200
    })
  })
})
