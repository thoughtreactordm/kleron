import { readFileSync } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildRouteRow,
  finishedJobData,
  getBudgetState,
  localMidnight,
  resolveRunCost,
  RouteLogStore,
  type RouteLogDb,
  type RouteLogRow
} from '../routeLog'
import type { DelegateJobRecord } from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'
import type { RouteDecision } from '../../../../shared/delegate/route'

// better-sqlite3 is built for Electron's ABI, so the store runs on node:sqlite
// here — same prepare/run/get/all surface, same migration SQL.
function openStore(): RouteLogStore {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../sql/001_delegate_routes.sql'), 'utf8'))
  return new RouteLogStore(db as unknown as RouteLogDb)
}

const at = (y: number, mo: number, d: number, h: number, mi: number): number =>
  new Date(y, mo - 1, d, h, mi).getTime()

let seq = 0
function row(overrides: Partial<RouteLogRow> = {}): RouteLogRow {
  return {
    id: `r${++seq}`,
    createdAt: at(2026, 9, 23, 12, 0),
    projectId: 'p1',
    convId: 'c1',
    jobId: `dlg-${seq}`,
    source: 'heuristic',
    decisionTransport: null,
    decisionMs: null,
    decisionCostUsd: null,
    taskClass: 'codegen',
    complexity: 3,
    flags: ['write'],
    confidence: 0.8,
    baseTier: 'standard',
    finalTier: 'standard',
    model: 'openrouter:x/y',
    hops: [{ model: 'openrouter:x/y', tier: 'standard' }],
    outcome: 'success',
    costUsd: 0.1,
    costUnknown: false,
    durationMs: 42,
    promptHead: 'do a thing',
    ...overrides
  }
}

const result = (over: Partial<DelegateRunResult> = {}): DelegateRunResult => ({
  success: true,
  text: 'ok',
  model: 'm',
  durationMs: 10,
  ...over
})

function record(over: Partial<DelegateJobRecord> = {}): DelegateJobRecord {
  return {
    jobId: 'dlg-1',
    conversationId: 'c1',
    promptHead: 'summarise x',
    finishedAt: 1000,
    params: { conversationId: 'c1', emit: () => {}, model: 'ollama:m', prompt: 'summarise x' },
    model: 'ollama:m',
    runs: [{ model: 'ollama:m', result: result() }],
    result: result(),
    cancelled: false,
    ...over
  }
}

const env = { id: 'id-1', projectId: 'p1', pricing: () => undefined }

describe('RouteLogStore', () => {
  let store: RouteLogStore
  beforeEach(() => {
    store = openStore()
  })

  it('round-trips a row, newest first', () => {
    const older = row({ createdAt: 1 })
    const newer = row({ createdAt: 2, costUnknown: true, flags: [], hops: [] })
    store.insert(older)
    store.insert(newer)
    expect(store.list()).toEqual([newer, older])
  })

  it('sums run + decision spend, by conversation and since a time', () => {
    store.insert(row({ convId: 'c1', costUsd: 0.1, decisionCostUsd: 0.01, createdAt: 10 }))
    store.insert(row({ convId: 'c1', costUsd: 0.2, createdAt: 20 }))
    store.insert(row({ convId: 'c2', costUsd: 0.4, createdAt: 30 }))
    expect(store.spend({})).toBeCloseTo(0.71)
    expect(store.spend({ convId: 'c1' })).toBeCloseTo(0.31)
    expect(store.spend({ since: 20 })).toBeCloseTo(0.6)
    expect(store.spend({ since: 20, convId: 'c1' })).toBeCloseTo(0.2)
    expect(store.spend({ convId: 'none' })).toBe(0)
  })

  it('prunes rows older than the cutoff', () => {
    store.insert(row({ createdAt: 5 }))
    store.insert(row({ createdAt: 15 }))
    expect(store.prune(10)).toBe(1)
    expect(store.list().map((r) => r.createdAt)).toEqual([15])
  })
})

describe('resolveRunCost', () => {
  const pricing = { promptPerM: 1, completionPerM: 4 }

  it("prefers the runner's own cost", () => {
    expect(
      resolveRunCost(
        { model: 'openrouter:x', result: result({ costUsd: 0.5, inputTokens: 1e6 }) },
        pricing
      )
    ).toEqual({ costUsd: 0.5, unknown: false })
  })

  it('falls back to catalog pricing × tokens', () => {
    const cost = resolveRunCost(
      { model: 'vercel-gateway:x', result: result({ inputTokens: 1e6, outputTokens: 5e5 }) },
      pricing
    )
    expect(cost).toEqual({ costUsd: 3, unknown: false })
  })

  it('treats Ollama as free', () => {
    expect(resolveRunCost({ model: 'ollama:m', result: result() }, undefined)).toEqual({
      costUsd: 0,
      unknown: false
    })
  })

  it('flags everything else as unknown, counted as $0', () => {
    expect(
      resolveRunCost({ model: 'codex:gpt', result: result({ costUnknown: true }) }, undefined)
    ).toEqual({ costUsd: 0, unknown: true })
    // Tokens without pricing are still unknown.
    expect(
      resolveRunCost({ model: 'openrouter:x', result: result({ inputTokens: 10 }) }, undefined)
    ).toEqual({ costUsd: 0, unknown: true })
  })
})

describe('buildRouteRow', () => {
  const route: RouteDecision = {
    model: 'ollama:m',
    tier: 'local',
    baseTier: 'cheap',
    source: 'jev',
    profile: {
      taskClass: 'read-digest',
      complexity: 2,
      needsWrite: false,
      needsVision: true,
      needsLongCtx: true,
      confidence: 0.7
    },
    reasons: [],
    escalationPath: ['openrouter:x'],
    decision: { transport: 'openrouter', durationMs: 300, costUsd: 0.002 }
  }

  it('records an explicit job with no route fields', () => {
    const r = buildRouteRow(record(), env)
    expect(r).toMatchObject({
      source: 'explicit',
      baseTier: null,
      finalTier: null,
      taskClass: null,
      flags: [],
      hops: [],
      outcome: 'success',
      costUsd: 0,
      costUnknown: false,
      promptHead: 'summarise x',
      createdAt: 1000
    })
  })

  it('records the default source', () => {
    const base = record()
    expect(
      buildRouteRow({ ...base, params: { ...base.params, source: 'default' } }, env).source
    ).toBe('default')
  })

  it('records a routed, escalated job and sums both runs', () => {
    const base = record()
    const r = buildRouteRow(
      {
        ...base,
        params: { ...base.params, route, source: 'router' },
        model: 'openrouter:x',
        route: {
          tier: 'cheap',
          model: 'openrouter:x',
          source: 'jev',
          confidence: 0.7,
          hops: [
            { model: 'ollama:m', tier: 'local', error: 'boom' },
            { model: 'openrouter:x', tier: 'cheap' }
          ]
        },
        runs: [
          { model: 'ollama:m', result: result({ success: false, error: 'boom' }) },
          { model: 'openrouter:x', result: result({ inputTokens: 2e6 }) }
        ]
      },
      {
        ...env,
        pricing: (m) => (m === 'openrouter:x' ? { promptPerM: 0.5, completionPerM: 2 } : undefined)
      }
    )
    expect(r).toMatchObject({
      source: 'jev',
      decisionTransport: 'openrouter',
      decisionMs: 300,
      decisionCostUsd: 0.002,
      taskClass: 'read-digest',
      complexity: 2,
      flags: ['vision', 'long-context'],
      confidence: 0.7,
      baseTier: 'cheap',
      finalTier: 'cheap',
      model: 'openrouter:x',
      costUsd: 1,
      costUnknown: false
    })
    expect(r.hops).toHaveLength(2)
  })

  it('maps terminal states to outcomes', () => {
    const failed = (error: string, cancelled = false): string =>
      buildRouteRow(record({ result: result({ success: false, error }), cancelled }), env).outcome
    expect(failed('Delegate timed out after 120s.')).toBe('timeout')
    expect(failed('Delegate was cancelled.', true)).toBe('cancelled')
    expect(failed('provider 500')).toBe('failed')
  })

  it('logs a job cancelled while queued with no runs at $0', () => {
    const r = buildRouteRow(
      record({ runs: [], result: result({ success: false, error: 'x' }), cancelled: true }),
      env
    )
    expect(r).toMatchObject({ outcome: 'cancelled', costUsd: 0, costUnknown: false })
  })
})

describe('getBudgetState', () => {
  let store: RouteLogStore
  beforeEach(() => {
    store = openStore()
  })

  it('is off at 0 and never queries', () => {
    const spy = {
      spend: (): number => {
        throw new Error('spend queried')
      }
    }
    expect(getBudgetState(spy, 'c1', { sessionBudgetUsd: 0, dailyBudgetUsd: 0 }, 0)).toEqual({})
  })

  it('rolls the daily budget over at local midnight', () => {
    store.insert(row({ createdAt: at(2026, 9, 22, 23, 58), costUsd: 5 }))
    const settings = { sessionBudgetUsd: 0, dailyBudgetUsd: 1 }

    const beforeMidnight = getBudgetState(store, 'c1', settings, at(2026, 9, 22, 23, 59))
    expect(beforeMidnight.overBudget).toBe('daily budget $1.00 reached ($5.00 spent today)')

    store.insert(row({ createdAt: at(2026, 9, 23, 0, 1), costUsd: 0.4 }))
    const afterMidnight = getBudgetState(store, 'c1', settings, at(2026, 9, 23, 0, 5))
    expect(afterMidnight.overBudget).toBeUndefined()
  })

  it('counts decision cost and reports the session budget per conversation', () => {
    store.insert(row({ convId: 'c1', costUsd: 0.45, decisionCostUsd: 0.05 }))
    store.insert(row({ convId: 'c2', costUsd: 3 }))
    const settings = { sessionBudgetUsd: 0.5, dailyBudgetUsd: 0 }
    expect(getBudgetState(store, 'c1', settings, Date.now()).overBudget).toBe(
      'session budget $0.50 reached ($0.50 spent)'
    )
    expect(getBudgetState(store, 'c3', settings, Date.now()).overBudget).toBeUndefined()
    // No conversation → no session budget.
    expect(getBudgetState(store, undefined, settings, Date.now()).overBudget).toBeUndefined()
  })

  it('localMidnight is the start of the local day', () => {
    expect(localMidnight(at(2026, 9, 23, 17, 30))).toBe(at(2026, 9, 23, 0, 0))
  })
})

describe('finishedJobData', () => {
  it('shows an escalation as a different model than the one asked for', () => {
    const data = finishedJobData(
      record({
        model: 'claude:sonnet',
        runs: [
          { model: 'ollama:m', result: result({ success: false, error: 'secret detail' }) },
          { model: 'claude:sonnet', result: result() }
        ]
      })
    )
    expect(data).toMatchObject({
      requested: 'ollama:m',
      ran: ['ollama:m', 'claude:sonnet'],
      outcome: 'success'
    })
    expect(JSON.stringify(data)).not.toMatch(/secret detail|summarise/)
  })
})
