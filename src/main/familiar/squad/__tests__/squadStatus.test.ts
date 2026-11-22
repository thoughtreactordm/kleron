import { describe, expect, it } from 'vitest'
import type { Familiar, Job, SquadAskRecord } from '../../../../shared/familiar/squad'
import type { SquadFamiliarStatus, SquadSummary } from '../../../../shared/familiar/squadThread'
import type { ProviderUsageSnapshot } from '../../../../shared/providerUsage'
import {
  askViews,
  familiarStatuses,
  squadSummary,
  type SquadStatusInput,
  type SquadSummaryInput
} from '../squadStatus'

const NOW = new Date(2026, 10, 22, 15, 0).getTime()
const YESTERDAY = NOW - 24 * 60 * 60_000

const fam = (id: string, on = true): Familiar => ({
  id,
  name: id,
  avatar: { species: 'cat', color: 'violet' },
  outcome: `${id}'s outcome`,
  on,
  triggers: [],
  agent: null,
  playbook: ''
})

let n = 0
const job = (patch: Partial<Job>): Job => ({
  id: `j${++n}`,
  familiar: 'vivi',
  spaceId: 's1',
  trigger: 'message',
  title: `Job ${n}`,
  brief: '',
  branch: 'b',
  worktree: null,
  chatId: null,
  state: 'queued',
  costUsd: 0,
  costBaseUsd: 0,
  paid: false,
  tries: 0,
  createdAt: NOW,
  ...patch
})

const ask = (patch: Partial<SquadAskRecord>): SquadAskRecord => ({
  id: `a${++n}`,
  ask: { kind: 'stuck', jobId: 'j', note: 'tests fail' },
  familiar: 'vivi',
  raisedBy: 'job',
  state: 'open',
  createdAt: NOW,
  ...patch
})

const run = (patch: Partial<SquadStatusInput>): SquadFamiliarStatus[] =>
  familiarStatuses({
    familiars: [fam('vivi'), fam('cid')],
    jobs: [],
    asks: [],
    pauses: { squad: false, familiars: new Set() },
    now: NOW,
    ...patch
  })

describe('familiarStatuses', () => {
  it('is idle with nothing going on, and off when switched off', () => {
    const [vivi, cid] = familiarStatuses({
      familiars: [fam('vivi'), fam('cid', false)],
      jobs: [],
      asks: [],
      pauses: { squad: false, familiars: new Set() },
      now: NOW
    })
    expect(vivi.state).toBe('idle')
    expect(cid.state).toBe('off')
  })

  it('works on its running job, and needs you over that', () => {
    const running = job({ state: 'running', chatId: 'c1', startedAt: NOW - 1000 })
    const [vivi] = run({ jobs: [running] })
    expect(vivi.state).toBe('working')
    expect(vivi.job).toEqual({
      id: running.id,
      title: running.title,
      spaceId: 's1',
      chatId: 'c1',
      startedAt: NOW - 1000
    })
    const [asked, cid] = run({ jobs: [running], asks: [ask({})] })
    expect(asked.state).toBe('needs-you')
    expect(asked.asks.map((a) => a.label)).toEqual(['Stuck: tests fail'])
    expect(cid.asks).toEqual([])
  })

  it('waits when its next job is held, with the reason', () => {
    const [vivi] = run({ jobs: [job({ state: 'parked', waitReason: 'Over the quota reserve' })] })
    expect(vivi.state).toBe('waiting')
    expect(vivi.waitReason).toBe('Over the quota reserve')
  })

  it('is paused by its own pause or the squad', () => {
    expect(run({ pauses: { squad: false, familiars: new Set(['vivi']) } })[0]).toMatchObject({
      state: 'paused',
      paused: true,
      squadPaused: false
    })
    expect(run({ pauses: { squad: true, familiars: new Set() } })[1]).toMatchObject({
      state: 'paused',
      paused: false,
      squadPaused: true
    })
  })

  it('tallies done today, in review and next up', () => {
    const [vivi] = run({
      jobs: [
        job({ state: 'done', endedAt: NOW - 60_000 }),
        job({ state: 'done', endedAt: YESTERDAY }),
        job({ state: 'in-review', endedAt: NOW - 5_000 }),
        job({ state: 'queued', title: 'First' }),
        job({ state: 'queued', title: 'Second' }),
        job({ state: 'parked', title: 'Third' }),
        job({ familiar: 'cid', state: 'queued' })
      ]
    })
    expect(vivi.tally).toEqual({ doneToday: 1, inReview: 1, nextUp: 3 })
    expect(vivi.nextUp).toEqual(['First', 'Second'])
    expect(vivi.lastFinishedAt).toBe(NOW - 5_000)
  })
})

describe('askViews (WS37-11)', () => {
  it('credits a job ask to its job space and a route ask to its card space', () => {
    const j = job({ id: 'jv', spaceId: 'kleron', title: 'Dock tabs', chatId: 'c1', cardId: 'k1' })
    const views = askViews({
      familiars: [fam('vivi'), fam('cid')],
      jobs: [j],
      asks: [
        ask({ id: 'a-post', ask: { kind: 'post', jobId: 'jv', target: 'pr 9', draft: 'Hi' } }),
        ask({
          id: 'a-route',
          familiar: null,
          raisedBy: 'host',
          ask: {
            kind: 'route',
            spaceId: 'oscine',
            cardId: 'k2',
            title: 'Rewrite onboarding',
            options: ['cid', 'vivi']
          }
        })
      ]
    })
    expect(views.map((v) => [v.id, v.spaceId, v.familiar?.id ?? null])).toEqual([
      ['a-post', 'kleron', 'vivi'],
      ['a-route', 'oscine', null]
    ])
    expect(views[0].job).toEqual({
      id: 'jv',
      title: 'Dock tabs',
      chatId: 'c1',
      state: 'queued',
      cardId: 'k1'
    })
    expect(views[0].label).toBe('Wants to post on pr 9')
    expect(views[1].options.map((o) => o.id)).toEqual(['cid', 'vivi'])
  })

  it('lists only open asks, the same ones the tiles count', () => {
    const asks = [
      ask({ id: 'open' }),
      ask({ id: 'gone', state: 'done' }),
      ask({ id: 'cids', familiar: 'cid' })
    ]
    const views = askViews({ familiars: [fam('vivi'), fam('cid')], jobs: [], asks })
    const tiles = run({ asks })
    expect(views.map((v) => v.id)).toEqual(['open', 'cids'])
    for (const t of tiles) {
      expect(views.filter((v) => v.familiar?.id === t.familiar).length).toBe(t.asks.length)
    }
  })

  it('keeps an ask whose job is gone, credited to no space, with its error', () => {
    const [view] = askViews({
      familiars: [],
      jobs: [],
      asks: [ask({ error: 'gh failed' })]
    })
    expect(view.spaceId).toBeNull()
    expect(view.job).toBeNull()
    expect(view.familiar?.name).toBe('vivi')
    expect(view.error).toBe('gh failed')
  })
})

describe('squadSummary', () => {
  const usage = (
    percentUsed: number,
    resetsAt: number | null = NOW + 3_600_000
  ): ProviderUsageSnapshot =>
    ({
      brand: 'claude',
      windows: [
        { id: 'five_hour', label: 'Session', subtitle: '5-hour window', percentUsed, resetsAt },
        { id: 'seven_day', label: 'Weekly', percentUsed: 10, resetsAt: NOW + 86_400_000 }
      ]
    }) as unknown as ProviderUsageSnapshot

  const summarize = (patch: Partial<SquadSummaryInput>): SquadSummary =>
    squadSummary({
      familiars: [fam('vivi'), fam('cid')],
      jobs: [],
      pauses: { squad: false, familiars: new Set() },
      pausedSince: null,
      allowance: { spentUsd: 1, capUsd: 5, resetsAt: NOW + 86_400_000 },
      quotaReserve: 0.8,
      brandOf: () => 'claude',
      usage: new Map([['claude', usage(41)]]),
      timezone: 'UTC',
      now: NOW,
      ...patch
    })

  it('reads the busiest live window, and no one waits under the reserve', () => {
    expect(summarize({}).quota).toEqual({
      brand: 'claude',
      label: '5-hour window',
      percentUsed: 41,
      resetsAt: NOW + 3_600_000,
      reservePercent: 80,
      waiting: []
    })
  })

  it('names who waits once the window passes the reserve', () => {
    const s = summarize({
      usage: new Map([['claude', usage(82)]]),
      jobs: [job({ familiar: 'vivi', state: 'queued' })]
    })
    expect(s.quota?.waiting).toEqual(['vivi'])
  })

  it('a window past its reset holds no one', () => {
    expect(summarize({ usage: new Map([['claude', usage(90, NOW - 1)]]) }).quota?.percentUsed).toBe(
      10
    )
  })

  it('a Familiar on the default brand reads the meter but is not held by it', () => {
    const s = summarize({
      brandOf: () => null,
      usage: new Map([['claude', usage(90)]]),
      jobs: [job({ familiar: 'vivi', state: 'queued' })]
    })
    expect(s.quota).toMatchObject({ brand: 'claude', percentUsed: 90, waiting: [] })
  })

  it('counts paid jobs the spent allowance holds', () => {
    const s = summarize({
      brandOf: (f) => (f.id === 'cid' ? 'openrouter' : 'claude'),
      allowance: { spentUsd: 5, capUsd: 5, resetsAt: NOW + 1 },
      jobs: [
        job({ familiar: 'cid', state: 'queued' }),
        job({ familiar: 'cid', state: 'parked', parkedBy: 'allowance' }),
        job({ familiar: 'cid', state: 'queued', spendAllowed: true }),
        job({ familiar: 'vivi', state: 'queued' })
      ]
    })
    expect(s.allowance.holding).toBe(2)
  })

  it('reports the squad pause with what it parked', () => {
    const s = summarize({
      pauses: { squad: true, familiars: new Set() },
      pausedSince: NOW - 60_000,
      jobs: [job({ state: 'parked', parkedBy: 'pause' }), job({ state: 'queued' })]
    })
    expect(s.paused).toEqual({ since: NOW - 60_000, parked: 1 })
    expect(summarize({}).paused).toBeNull()
  })

  it('finds the next schedule of a switched-on Familiar', () => {
    const cid = { ...fam('cid'), triggers: [{ schedule: 'daily 09:00' }] }
    const off = { ...fam('off', false), triggers: [{ schedule: 'daily 16:00' }] }
    const s = summarize({ familiars: [fam('vivi'), cid, off], now: Date.UTC(2026, 10, 22, 15) })
    expect(s.next).toEqual({ familiar: 'cid', at: Date.UTC(2026, 10, 23, 9) })
  })
})
