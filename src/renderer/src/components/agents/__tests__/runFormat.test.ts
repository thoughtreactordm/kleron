import { describe, it, expect } from 'vitest'
import type { AgentRun, ConversationRunGroup } from '@shared/agents/run'
import type { RunPricing } from '@shared/agents/runCost'
import {
  formatCost,
  formatCostCompact,
  formatDuration,
  formatTokens,
  tokenSummary,
  totalTokens,
  durationMs,
  runGroupEnd,
  runTotals,
  runCost,
  runCostDetail,
  formatCredits,
  formatEstimate,
  workSummary,
  historyDayOf,
  pageHistoryByDay,
  HISTORY_PAGE_SIZE,
  liveMs,
  runTime,
  toolSummary,
  churnSummary,
  runGroupMatches
} from '../runFormat'

describe('formatCost', () => {
  it('renders sub-dollar costs at 4dp so they do not collapse to $0.00', () => {
    expect(formatCost(0.0123)).toBe('$0.0123')
    expect(formatCost(0.0001)).toBe('$0.0001')
  })

  it('renders dollar-and-up costs at 2dp', () => {
    expect(formatCost(1)).toBe('$1.00')
    expect(formatCost(12.5)).toBe('$12.50')
  })

  it('renders zero / invalid as $0.00', () => {
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(-5)).toBe('$0.00')
    expect(formatCost(NaN)).toBe('$0.00')
    expect(formatCost(Infinity)).toBe('$0.00')
  })
})

describe('formatCostCompact', () => {
  it('renders sub-cent costs as <$0.01', () => {
    expect(formatCostCompact(0.0001)).toBe('<$0.01')
    expect(formatCostCompact(0.0099)).toBe('<$0.01')
  })

  it('renders a cent and up at 2dp', () => {
    expect(formatCostCompact(0.01)).toBe('$0.01')
    expect(formatCostCompact(0.384)).toBe('$0.38')
    expect(formatCostCompact(12.5)).toBe('$12.50')
  })

  it('renders zero / invalid as $0.00', () => {
    expect(formatCostCompact(0)).toBe('$0.00')
    expect(formatCostCompact(-5)).toBe('$0.00')
    expect(formatCostCompact(NaN)).toBe('$0.00')
  })
})

describe('formatTokens', () => {
  it('shows small counts whole', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(812)).toBe('812')
    expect(formatTokens(999)).toBe('999')
  })

  it('keeps one decimal below ten of a unit and drops it above', () => {
    expect(formatTokens(9_400)).toBe('9.4k')
    expect(formatTokens(1_000)).toBe('1k')
    expect(formatTokens(182_345)).toBe('182k')
    expect(formatTokens(1_234_567)).toBe('1.2M')
    expect(formatTokens(3_400_000_000)).toBe('3.4B')
  })

  it('carries rounding into the next unit', () => {
    expect(formatTokens(999.6)).toBe('1k')
    expect(formatTokens(9_960)).toBe('10k')
    expect(formatTokens(999_600)).toBe('1M')
  })

  it('treats negative and non-finite input as zero', () => {
    expect(formatTokens(-5)).toBe('0')
    expect(formatTokens(Number.NaN)).toBe('0')
  })
})

describe('totalTokens', () => {
  it('sums input and output, ignoring cache', () => {
    expect(totalTokens({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 5000 })).toBe(120)
  })

  it('is undefined when neither input nor output was reported', () => {
    expect(totalTokens({})).toBeUndefined()
    expect(totalTokens({ cacheReadTokens: 5 })).toBeUndefined()
  })
})

describe('tokenSummary', () => {
  it('is undefined for a brand that reports no tokens', () => {
    expect(tokenSummary({})).toBeUndefined()
  })

  it('labels in / out compactly and details exact counts with cache hit rate', () => {
    const summary = tokenSummary({
      inputTokens: 20_000,
      outputTokens: 9_400,
      cacheReadTokens: 180_000,
      cacheCreateTokens: 1_500
    })!
    expect(summary.label).toBe('20k / 9.4k')
    expect(summary.detail).toBe(
      '20,000 in · 9,400 out · 180,000 cache read · 1,500 cache write · 90% cache hit rate'
    )
  })

  it('treats Ollama inputTokens as cache-inclusive when computing cache hit rate', () => {
    const summary = tokenSummary({
      usageSource: 'ollama',
      inputTokens: 445,
      outputTokens: 12,
      cacheReadTokens: 423
    })!
    expect(summary.detail).toContain('95% cache hit rate')
  })

  it('leaves cache out of the detail when the brand reports none', () => {
    expect(tokenSummary({ inputTokens: 500, outputTokens: 40 })!.detail).toBe('500 in · 40 out')
  })

  it('does not double-count cached reads for Codex where inputTokens includes them', () => {
    const summary = tokenSummary({
      usageSource: 'codex',
      inputTokens: 200_000,
      outputTokens: 5_000,
      cacheReadTokens: 180_000
    })!
    expect(summary.label).toBe('200k / 5k')
    expect(summary.detail).toBe('200,000 in · 5,000 out · 180,000 cache read · 90% cache hit rate')
  })

  it('computes honest cache hit rate across mixed-brand runs in a conversation group', () => {
    const summary = tokenSummary({
      inputTokens: 220_000,
      outputTokens: 10_000,
      cacheReadTokens: 360_000,
      runs: [
        {
          usageSource: 'claude',
          inputTokens: 20_000,
          outputTokens: 5_000,
          cacheReadTokens: 180_000
        },
        {
          usageSource: 'codex',
          inputTokens: 200_000,
          outputTokens: 5_000,
          cacheReadTokens: 180_000
        }
      ]
    })!
    expect(summary.detail).toBe('220,000 in · 10,000 out · 360,000 cache read · 90% cache hit rate')
  })
})

describe('formatDuration', () => {
  const base = '2026-06-01T00:00:00.000Z'

  function plus(seconds: number): string {
    return new Date(Date.parse(base) + seconds * 1000).toISOString()
  }

  it('formats seconds-only spans', () => {
    expect(formatDuration(base, plus(45))).toBe('45s')
    expect(formatDuration(base, plus(0))).toBe('0s')
  })

  it('formats minute+second spans', () => {
    expect(formatDuration(base, plus(133))).toBe('2m 13s')
  })

  it('formats hour+minute spans, dropping seconds', () => {
    expect(formatDuration(base, plus(3600 + 4 * 60 + 30))).toBe('1h 4m')
  })

  it('clamps negative spans to 0s', () => {
    expect(formatDuration(plus(10), base)).toBe('0s')
  })

  it('returns a dash for missing or invalid timestamps', () => {
    expect(formatDuration(undefined, base)).toBe('—')
    expect(formatDuration(base, undefined)).toBe('—')
    expect(formatDuration('not-a-date', base)).toBe('—')
  })
})

// Local-time fixtures, so the day boundaries hold in any test timezone.
const local = (day: number, h = 12, m = 0): string => new Date(2026, 9, day, h, m).toISOString()
// 00:05 on Monday 12 Oct 2026, local time.
const justAfterMidnight = new Date(2026, 9, 12, 0, 5).getTime()

describe('historyDayOf', () => {
  it('splits today from yesterday at local midnight', () => {
    expect(historyDayOf(local(12, 0, 1), justAfterMidnight)).toBe('today')
    expect(historyDayOf(local(11, 23, 59), justAfterMidnight)).toBe('yesterday')
    expect(historyDayOf(local(11, 0, 0), justAfterMidnight)).toBe('yesterday')
  })

  it('moves a run from today to yesterday once midnight passes', () => {
    const before = new Date(2026, 9, 11, 23, 59).getTime()
    expect(historyDayOf(local(11, 9), before)).toBe('today')
    expect(historyDayOf(local(11, 9), justAfterMidnight)).toBe('yesterday')
  })

  it('treats the five days before yesterday as this week, then older', () => {
    expect(historyDayOf(local(10, 23, 59), justAfterMidnight)).toBe('week')
    expect(historyDayOf(local(6, 0, 0), justAfterMidnight)).toBe('week')
    expect(historyDayOf(local(5, 23, 59), justAfterMidnight)).toBe('older')
  })

  it('puts missing or invalid timestamps in older, future ones in today', () => {
    expect(historyDayOf(undefined, justAfterMidnight)).toBe('older')
    expect(historyDayOf('not a date', justAfterMidnight)).toBe('older')
    expect(historyDayOf(local(13), justAfterMidnight)).toBe('today')
  })
})

describe('pageHistoryByDay', () => {
  // Newest first: 3 today, 2 yesterday, none this week, 20 older.
  const items = [
    ...[3, 2, 1].map((h) => ({ updatedAt: local(12, 0, h) })),
    ...[20, 10].map((h) => ({ updatedAt: local(11, h) })),
    ...Array.from({ length: 20 }, (_, i) => ({ updatedAt: local(1, 20 - i) }))
  ]

  it('shows the newest page and counts the rest as hidden', () => {
    const { days, hidden } = pageHistoryByDay(items, HISTORY_PAGE_SIZE, justAfterMidnight)
    expect(days.reduce((n, d) => n + d.items.length, 0)).toBe(10)
    expect(hidden).toBe(15)
  })

  it('labels the day groups in order and skips empty ones', () => {
    const { days } = pageHistoryByDay(items, HISTORY_PAGE_SIZE, justAfterMidnight)
    expect(days.map((d) => [d.label, d.items.length])).toEqual([
      ['Today', 3],
      ['Yesterday', 2],
      ['Older', 5]
    ])
  })

  it('reveals one more page per step until nothing is hidden', () => {
    expect(pageHistoryByDay(items, 20, justAfterMidnight).hidden).toBe(5)
    const all = pageHistoryByDay(items, 30, justAfterMidnight)
    expect(all.hidden).toBe(0)
    expect(all.days.at(-1)?.items).toHaveLength(20)
  })

  it('returns nothing for an empty history', () => {
    expect(pageHistoryByDay([], HISTORY_PAGE_SIZE, justAfterMidnight)).toEqual({
      days: [],
      hidden: 0
    })
  })
})

describe('durationMs', () => {
  it('returns the span, clamped at zero, or undefined when it cannot be computed', () => {
    expect(durationMs(local(12, 9, 0), local(12, 9, 2))).toBe(120_000)
    expect(durationMs(local(12, 9, 2), local(12, 9, 0))).toBe(0)
    expect(durationMs(undefined, local(12))).toBeUndefined()
    expect(durationMs('not a date', local(12))).toBeUndefined()
  })
})

describe('runGroupEnd', () => {
  const now = new Date(2026, 9, 12, 10).getTime()

  it('runs a live conversation to now', () => {
    expect(runGroupEnd({ status: 'running', updatedAt: local(12, 9) }, now)).toBe(
      new Date(now).toISOString()
    )
    expect(runGroupEnd({ status: 'idle', updatedAt: local(12, 9) }, now)).toBe(
      new Date(now).toISOString()
    )
  })

  it('ends a finished conversation at its last activity', () => {
    expect(runGroupEnd({ status: 'done', updatedAt: local(12, 9) }, now)).toBe(local(12, 9))
    expect(runGroupEnd({ status: 'error', updatedAt: undefined }, now)).toBeUndefined()
  })
})

describe('runTotals', () => {
  const groups = [
    { updatedAt: local(12, 0, 2), costUsd: 0.5 },
    { updatedAt: local(12, 0, 1), costUsd: 0.25 },
    { updatedAt: local(11, 15), costUsd: 1 },
    { updatedAt: local(6, 0, 0), costUsd: 2 },
    { updatedAt: local(5, 23, 59), costUsd: 4 },
    { updatedAt: undefined, costUsd: 8 }
  ]

  it('counts today by local day of last activity', () => {
    const totals = runTotals(groups, justAfterMidnight)
    expect(totals.conversationsToday).toBe(2)
    expect(totals.costToday).toBeCloseTo(0.75)
  })

  it('sums the rolling week History covers, leaving older and undated out', () => {
    expect(runTotals(groups, justAfterMidnight).costThisWeek).toBeCloseTo(3.75)
  })

  it('sums today’s input + output tokens, undefined when none reported', () => {
    expect(runTotals(groups, justAfterMidnight).tokensToday).toBeUndefined()
    const withTokens = [
      { updatedAt: local(12, 0, 2), costUsd: 0, inputTokens: 1_000, outputTokens: 200 },
      { updatedAt: local(12, 0, 1), costUsd: 0 },
      { updatedAt: local(11, 15), costUsd: 0, inputTokens: 9_999, outputTokens: 1 }
    ]
    expect(runTotals(withTokens, justAfterMidnight).tokensToday).toBe(1_200)
  })

  it('keeps estimates apart from reported cost', () => {
    const split = new Map([
      [groups[0], { reported: 0.5, estimated: 0.2 }],
      [groups[2], { reported: 1 }],
      [groups[3], { reported: 2, estimated: 0.05 }]
    ])
    const totals = runTotals(
      groups,
      justAfterMidnight,
      (g) => split.get(g) ?? { reported: g.costUsd }
    )
    expect(totals.costToday).toBeCloseTo(0.75)
    expect(totals.estimatedToday).toBeCloseTo(0.2)
    expect(totals.costThisWeek).toBeCloseTo(3.75)
    expect(totals.estimatedThisWeek).toBeCloseTo(0.25)
    expect(runTotals(groups, justAfterMidnight).estimatedToday).toBeUndefined()
  })

  it('is all zeros for no conversations', () => {
    expect(runTotals([], justAfterMidnight)).toEqual({
      conversationsToday: 0,
      costToday: 0,
      costThisWeek: 0
    })
  })
})

describe('workSummary', () => {
  const none = { subagents: 0, running: 0, failed: 0, abandoned: 0 }

  it('says only how many when everything finished cleanly', () => {
    expect(workSummary({ ...none, subagents: 3 })).toEqual([{ text: '3 subagents' }])
    expect(workSummary({ ...none, subagents: 1 })).toEqual([{ text: '1 subagent' }])
  })

  it('adds running, failed and interrupted parts only when they apply', () => {
    expect(workSummary({ subagents: 5, running: 1, failed: 2, abandoned: 1 })).toEqual([
      { text: '5 subagents' },
      { text: '1 running', tone: 'running' },
      { text: '2 failed', tone: 'failed' },
      { text: '1 interrupted', tone: 'muted' }
    ])
  })

  it('reports running background tasks with no subagents, and nothing at all as empty', () => {
    expect(workSummary({ ...none, running: 2 })).toEqual([{ text: '2 running', tone: 'running' }])
    expect(workSummary(none)).toEqual([])
  })
})

describe('runCost', () => {
  const base: AgentRun = {
    conversationId: 'c1',
    terminalId: 'stream:c1',
    agentLabel: 'Agent',
    model: '',
    title: 'T',
    status: 'done',
    branch: '(main)',
    costUsd: 0,
    turnCount: 1,
    filesChanged: 0
  }
  const run = (over: Partial<AgentRun>): AgentRun => ({ ...base, ...over })
  const GPT: RunPricing = {
    catalogId: 'openai/gpt-5.4',
    pricing: { promptPerM: 2, completionPerM: 10, cacheReadPerM: 0.2 }
  }

  it('splits reported USD, estimates and credits, each run counted once', () => {
    const runs = [
      run({ model: 'claude-opus-5-5', usageSource: 'claude', costUsd: 1.2, inputTokens: 5 }),
      run({
        model: 'gpt-5.4',
        usageSource: 'codex',
        inputTokens: 1_000_000,
        outputTokens: 100_000
      }),
      run({
        model: 'claude-sonnet-4.5',
        usageSource: 'kiro',
        creditsUsed: 1.234,
        creditUnit: 'credits'
      }),
      run({ model: 'composer-2', usageSource: 'cursor', inputTokens: 10, outputTokens: 10 })
    ]
    const priceOf = (r: AgentRun): RunPricing | null | undefined =>
      r.model === 'gpt-5.4' ? GPT : r.model === 'composer-2' ? null : undefined
    const cost = runCost({ runs }, priceOf)
    expect(cost.reported).toBeCloseTo(1.2)
    expect(cost.estimated).toBeCloseTo(3)
    expect(cost.credits).toEqual([{ amount: 1.234, unit: 'credits' }])
    expect(cost.unpriced).toEqual(['composer-2'])
    expect(formatCredits(cost.credits[0])).toBe('1.23 credits')
    expect(formatEstimate(cost.estimated!)).toBe('~$3.00 est.')
    expect(runCostDetail(cost)).toBe(
      [
        'Estimated from API catalog prices:',
        'openai/gpt-5.4: $2.00 in · $10.00 out · $0.20 cache read per 1M',
        'No catalog price for composer-2, so not estimated'
      ].join('\n')
    )
  })

  it('leaves the estimate undefined while prices load or when nothing is priceable', () => {
    const cost = runCost(
      { runs: [run({ model: 'gpt-5.4', usageSource: 'codex', inputTokens: 10 })] },
      () => undefined
    )
    expect(cost).toEqual({ reported: 0, rates: [], unpriced: [], credits: [] })
    expect(runCostDetail(cost)).toBeUndefined()
  })
})

describe('run activity (WS9-27)', () => {
  const iso = (ms: number): string => new Date(ms).toISOString()

  it('adds the open stretch to closed time, and is undefined when untracked', () => {
    expect(liveMs(5_000, undefined, 99_000)).toBe(5_000)
    expect(liveMs(5_000, iso(10_000), 12_000)).toBe(7_000)
    expect(liveMs(undefined, iso(10_000), 10_000)).toBe(0)
    expect(liveMs(undefined, undefined, 12_000)).toBeUndefined()
  })

  it('stops a live busy stretch once the run is no longer active', () => {
    const base = {
      startedAt: iso(0),
      updatedAt: iso(20_000),
      busyMs: 4_000,
      busySince: iso(10_000),
      waitingMs: 1_000
    }
    expect(runTime({ ...base, status: 'running' }, 30_000)).toEqual({
      busy: 24_000,
      waiting: 1_000,
      wall: 30_000
    })
    expect(runTime({ ...base, status: 'error' }, 30_000)).toEqual({
      busy: 4_000,
      waiting: 1_000,
      wall: 20_000
    })
  })

  it('summarises tool calls with the error rate only when there are errors', () => {
    expect(toolSummary({})).toBeUndefined()
    expect(toolSummary({ toolCalls: 1, toolErrors: 0 })).toEqual({
      calls: 1,
      errors: 0,
      detail: '1 tool call'
    })
    expect(toolSummary({ toolCalls: 12, toolErrors: 2 })!.detail).toBe(
      '12 tool calls · 2 errors (17% error rate)'
    )
  })
})

describe('churnSummary', () => {
  const run = (filesChanged: number): AgentRun => ({ filesChanged }) as AgentRun

  it('prefers the worktree diff', () => {
    expect(
      churnSummary({ diffFiles: 9, linesAdded: 412, linesRemoved: 38, runs: [run(2)] })
    ).toMatchObject({ added: 412, removed: 38, files: 9, total: 450 })
  })

  it("falls back to the handoff's file count", () => {
    expect(churnSummary({ runs: [run(2), run(5)] })).toEqual({
      files: 5,
      total: 0,
      detail: "5 files changed, per the agent's handoff"
    })
  })

  it('is undefined with neither', () => {
    expect(churnSummary({ runs: [run(0)] })).toBeUndefined()
  })
})

describe('runGroupMatches', () => {
  const group = {
    title: 'Fix sash hover',
    agentLabel: 'Claude Code',
    branch: 'ws9/spaced-panels',
    models: ['opus-5.5']
  } as ConversationRunGroup

  it('matches everything on an empty or blank query', () => {
    expect(runGroupMatches('', group)).toBe(true)
    expect(runGroupMatches('   ', group)).toBe(true)
  })

  it('fuzzy-matches the title, agent, branch and models', () => {
    expect(runGroupMatches('sash', group)).toBe(true)
    expect(runGroupMatches('fsh', group)).toBe(true)
    expect(runGroupMatches('claude', group)).toBe(true)
    expect(runGroupMatches('ws9', group)).toBe(true)
    expect(runGroupMatches('opus', group)).toBe(true)
  })

  it('does not match by stringing letters across two fields', () => {
    // "rcl": the r ends the title ("hover"), "cl" starts the agent ("Claude").
    expect(runGroupMatches('rcl', group)).toBe(false)
    expect(runGroupMatches('gemini', group)).toBe(false)
  })
})
