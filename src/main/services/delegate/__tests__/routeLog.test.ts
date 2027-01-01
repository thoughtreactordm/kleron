import { readdirSync, readFileSync } from 'fs'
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
import type { DelegateJobRecord, OwedCheck } from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'
import type { RouteDecision } from '../../../../shared/delegate/route'

// better-sqlite3 is built for Electron's ABI, so the store runs on node:sqlite
// here — same prepare/run/get/all surface, same migration SQL.
function openStore(): RouteLogStore {
  const db = new DatabaseSync(':memory:')
  // Apply every migration in order, as the app does.
  for (const file of readdirSync(join(__dirname, '../sql')).sort()) {
    db.exec(readFileSync(join(__dirname, '../sql', file), 'utf8'))
  }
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
    jobKind: null,
    firstPass: null,
    checked: null,
    checksPassed: null,
    calls: null,
    inputTokens: null,
    outputTokens: null,
    lengthCapped: null,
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

  it('keeps an owed check until its verdict is in', () => {
    const owed: OwedCheck = {
      jobId: 'dlg-x-1',
      conversationId: 'c1',
      label: 'Delegate',
      status: 'done',
      startedAt: 1,
      finishedAt: 2,
      cwd: '/repo',
      writes: [{ path: '/repo/a.ts', before: null, after: 'x' }],
      calls: 1
    }
    store.saveOwedCheck(owed)
    store.saveOwedCheck(owed)
    expect(store.owedChecks()).toEqual([owed])
    store.removeOwedCheck('dlg-x-1')
    expect(store.owedChecks()).toEqual([])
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

describe('migration 004 (checked and calls columns)', () => {
  it('leaves every existing row unchanged and adds the new columns as NULL', () => {
    const db = new DatabaseSync(':memory:')
    const sqlDir = join(__dirname, '../sql')
    for (const file of [
      '001_delegate_routes.sql',
      '002_delegate_steering.sql',
      '003_delegate_owed_checks.sql'
    ]) {
      db.exec(readFileSync(join(sqlDir, file), 'utf8'))
    }
    const store = new RouteLogStore(db as unknown as RouteLogDb)
    const seeded = [
      row({ jobKind: 'digest', firstPass: true }),
      row({ jobKind: 'review', firstPass: false }),
      row({ jobKind: 'patch', firstPass: false }),
      row({ jobKind: 'greenfield', firstPass: true }),
      row({ jobKind: null, firstPass: null })
    ]
    // Seed with the pre-004 column list, as the old code wrote these rows.
    const insertOld = db.prepare(
      `INSERT INTO delegate_routes (
         id, created_at, project_id, conv_id, job_id, source,
         decision_transport, decision_ms, decision_cost_usd,
         task_class, complexity, flags, confidence, base_tier, final_tier, model, hops,
         outcome, cost_usd, cost_unknown, duration_ms, prompt_head, job_kind, first_pass
       ) VALUES (
         @id, @created_at, @project_id, @conv_id, @job_id, @source,
         @decision_transport, @decision_ms, @decision_cost_usd,
         @task_class, @complexity, @flags, @confidence, @base_tier, @final_tier, @model, @hops,
         @outcome, @cost_usd, @cost_unknown, @duration_ms, @prompt_head, @job_kind, @first_pass
       )`
    )
    for (const r of seeded) {
      insertOld.run({
        id: r.id,
        created_at: r.createdAt,
        project_id: r.projectId,
        conv_id: r.convId,
        job_id: r.jobId,
        source: r.source,
        decision_transport: r.decisionTransport,
        decision_ms: r.decisionMs,
        decision_cost_usd: r.decisionCostUsd,
        task_class: r.taskClass,
        complexity: r.complexity,
        flags: JSON.stringify(r.flags),
        confidence: r.confidence,
        base_tier: r.baseTier,
        final_tier: r.finalTier,
        model: r.model,
        hops: JSON.stringify(r.hops),
        outcome: r.outcome,
        cost_usd: r.costUsd,
        cost_unknown: r.costUnknown ? 1 : 0,
        duration_ms: r.durationMs,
        prompt_head: r.promptHead,
        job_kind: r.jobKind,
        first_pass: r.firstPass === null ? null : r.firstPass ? 1 : 0
      })
    }
    const before = store.list()

    const migration004 = readdirSync(sqlDir)
      .sort()
      .find((f) => f.startsWith('004_'))!
    db.exec(readFileSync(join(sqlDir, migration004), 'utf8'))

    const after = store.list()
    expect(after).toEqual(
      before.map((r) => ({ ...r, checked: null, checksPassed: null, calls: null }))
    )
  })

  it('fills calls for new jobs and checked when the late verdict lands', () => {
    const built = buildRouteRow(
      record({ runs: [{ model: 'ollama:m', result: result({ perf: { calls: 3 } }) }] }),
      env
    )
    expect(built.calls).toBe(3)
    expect(built.checked).toBeNull()

    const store = openStore()
    store.insert(built)
    store.setVerdict(built.jobId, { firstPass: false, checksPassed: true })
    const stored = store.list().find((r) => r.jobId === built.jobId)!
    expect(stored.firstPass).toBe(false)
    expect(stored.checked).toBe(true)
    expect(stored.calls).toBe(3)
    expect(store.resultsSummary(0)).toEqual([
      expect.objectContaining({ checksRun: 1, checksPassed: 1, medianCalls: 3 })
    ])
  })

  it("leaves calls empty for a runner that doesn't count them", () => {
    const built = buildRouteRow(
      record({ runs: [{ model: 'claude:opus', result: result({ perf: undefined }) }] }),
      env
    )
    expect(built.calls).toBeNull()
  })
})

describe('resultsSummary', () => {
  it('groups by model and kind with checked-only pass counts and medians', () => {
    const store = openStore()
    const since = at(2026, 9, 1, 0, 0)
    const seeded = [
      row({
        model: 'ollama:m1',
        jobKind: 'patch',
        outcome: 'success',
        durationMs: 1000,
        calls: 2,
        checked: true,
        firstPass: true
      }),
      row({
        model: 'ollama:m1',
        jobKind: 'patch',
        outcome: 'success',
        durationMs: 3000,
        calls: 4,
        checked: true,
        firstPass: true
      }),
      row({
        model: 'ollama:m1',
        jobKind: 'patch',
        outcome: 'failed',
        durationMs: 2000,
        calls: null,
        checked: true,
        firstPass: false
      }),
      // Old-style row: no checked/calls — counts as a job, not as checked.
      row({
        model: 'ollama:m1',
        jobKind: 'digest',
        outcome: 'success',
        durationMs: 500,
        calls: null,
        checked: null,
        firstPass: true
      }),
      // Before the window: excluded.
      row({
        model: 'ollama:m2',
        jobKind: 'patch',
        createdAt: at(2026, 8, 1, 0, 0),
        outcome: 'success',
        durationMs: 999,
        calls: 9,
        checked: true,
        firstPass: true
      })
    ]
    for (const r of seeded) store.insert(r)

    expect(store.resultsSummary(since)).toEqual([
      {
        model: 'ollama:m1',
        jobKind: 'digest',
        jobs: 1,
        finishedCleanly: 1,
        checksPassed: 0,
        checksRun: 0,
        firstPasses: 0,
        lengthCapped: 0,
        medianDurationMs: 500,
        medianCalls: null,
        medianInputTokens: null,
        medianOutputTokens: null
      },
      {
        model: 'ollama:m1',
        jobKind: 'patch',
        jobs: 3,
        finishedCleanly: 2,
        checksPassed: 2,
        checksRun: 3,
        firstPasses: 2,
        lengthCapped: 0,
        medianDurationMs: 2000,
        medianCalls: 3,
        medianInputTokens: null,
        medianOutputTokens: null
      }
    ])
  })

  it('keeps the tokens and cut-off of the run that answered, and filters by model and kind', () => {
    const store = openStore()
    const job = (
      model: string,
      jobKind: string,
      over: Partial<DelegateRunResult>
    ): RouteLogRow => ({
      ...buildRouteRow(record({ model, result: result(over) }), { ...env, id: `t${++seq}` }),
      jobId: `t-${seq}`,
      jobKind
    })
    store.insert(
      job('ollama:a', 'patch', {
        inputTokens: 1000,
        outputTokens: 50,
        perf: { calls: 1, doneReason: 'length' }
      })
    )
    store.insert(
      job('ollama:a', 'patch', {
        inputTokens: 3000,
        outputTokens: 150,
        perf: { calls: 1, doneReason: 'stop' }
      })
    )
    store.insert(job('ollama:a', 'digest', { inputTokens: undefined, outputTokens: undefined }))
    store.insert(job('claude:haiku', 'patch', { inputTokens: 10, outputTokens: 1 }))

    const [patch, ...others] = store.resultsSummary(0, { model: 'ollama:a', jobKind: 'patch' })
    expect(others).toEqual([])
    expect(patch).toMatchObject({
      jobs: 2,
      lengthCapped: 1,
      medianInputTokens: 2000,
      medianOutputTokens: 100
    })
    expect(store.resultsSummary(0, { model: 'ollama:a' }).map((r) => r.jobKind)).toEqual([
      'digest',
      'patch'
    ])
    expect(store.resultsSummary(0, { jobKind: 'patch' }).map((r) => r.model)).toEqual([
      'claude:haiku',
      'ollama:a'
    ])
  })
})

describe('setVerdict', () => {
  it('adds the late verdict to the job it belongs to and no other', () => {
    const store = openStore()
    const a = row()
    const b = row()
    store.insert(a)
    store.insert(b)
    store.setVerdict(a.jobId, { firstPass: true, checksPassed: true })
    const verdicts = new Map(store.list().map((r) => [r.jobId, r.firstPass]))
    expect(verdicts.get(a.jobId)).toBe(true)
    expect(verdicts.get(b.jobId)).toBeNull()
  })
})
