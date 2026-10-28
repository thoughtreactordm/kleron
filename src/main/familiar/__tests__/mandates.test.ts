import { describe, expect, it } from 'vitest'
import type { MandateInput } from '../../../shared/familiar/types'
import { approveMandate, pauseMandates, resumeMandates, saveMandate } from '../mandates'
import { openStore } from './storeHarness'

function input(over: Partial<MandateInput> = {}): MandateInput {
  return {
    name: 'Kleron upkeep',
    projectRoot: '/repo',
    body: '## Goals\n\nlabel:familiar',
    allowance: { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 },
    routingProfile: null,
    tierOverrides: {},
    ...over
  }
}

function setup(): {
  store: ReturnType<typeof openStore>['store']
  save: (over?: Partial<MandateInput>) => ReturnType<typeof saveMandate>
} {
  const { store } = openStore()
  let n = 0
  let now = 1_000
  const save = (over: Partial<MandateInput> = {}): ReturnType<typeof saveMandate> =>
    saveMandate(store, input(over), { now: now++, mintId: () => `m${++n}` })
  return { store, save }
}

describe('mandate lifecycle (spec-familiar §7)', () => {
  it('creates a project mandate as an unapproved draft', () => {
    const { store, save } = setup()
    const m = save({ name: '  Upkeep  ' })
    expect(m).toMatchObject({
      id: 'm1',
      name: 'Upkeep',
      kind: 'project',
      status: 'draft',
      approvedAt: null,
      schedule: null,
      channels: ['desktop']
    })
    expect(store.getMandate('m1')).toEqual(m)
  })

  it('rejects a blank name, a relative root and a negative allowance', () => {
    const { save } = setup()
    expect(() => save({ name: ' ' })).toThrow(/name/)
    expect(() => save({ projectRoot: 'repo' })).toThrow(/absolute/)
    expect(() =>
      save({ allowance: { runsPerDay: -1, runTimeoutMinutes: 0, dailyCapUsd: 0 } })
    ).toThrow(/negative/)
  })

  it('refuses overrides on the fixed classes and drops ones equal to the default', () => {
    const { save } = setup()
    expect(() => save({ tierOverrides: { money: 'auto' } })).toThrow(/fixed/)
    expect(() => save({ tierOverrides: { config: 'never' } })).toThrow(/fixed/)
    expect(() => save({ tierOverrides: { unknown: 'auto' } })).toThrow(/fixed/)
    expect(save({ tierOverrides: { push: 'ask', merge: 'never' } }).tierOverrides).toEqual({
      merge: 'never'
    })
  })

  it('approves a draft into an active mandate', () => {
    const { store, save } = setup()
    save()
    const m = approveMandate(store, 'm1', 5_000)
    expect(m).toMatchObject({ status: 'active', approvedAt: 5_000 })
  })

  it('sends an approved mandate back to draft when its schedule, allowance, tiers or project change', () => {
    const { store, save } = setup()
    save()
    approveMandate(store, 'm1', 5_000)

    const renamed = save({ id: 'm1', name: 'Renamed', body: 'new brief', routingProfile: 'fast' })
    expect(renamed).toMatchObject({ status: 'active', approvedAt: 5_000 })

    for (const change of [
      { allowance: { runsPerDay: 9, runTimeoutMinutes: 0, dailyCapUsd: 0 } },
      { tierOverrides: { push: 'auto' as const } },
      { projectRoot: '/elsewhere' },
      {
        schedule: {
          timezone: 'Europe/Berlin',
          workingHours: { start: '09:00', end: '17:00' },
          quietPeriods: [],
          offerCatchUp: true,
          jobs: []
        }
      }
    ]) {
      approveMandate(store, 'm1', 6_000)
      expect(save({ id: 'm1', ...change })).toMatchObject({ status: 'draft', approvedAt: null })
    }
  })

  it('keeps a mandate’s checks in order, and re-approves a change to them (WS31-41)', () => {
    const { store, save } = setup()
    expect(save().checks).toEqual([])
    const m = save({ id: 'm1', checks: [' npm run lint ', '', 'npm run typecheck'] })
    expect(m.checks).toEqual(['npm run lint', 'npm run typecheck'])
    approveMandate(store, 'm1', 5_000)

    // Omitted keeps them; the same list needs no approval.
    expect(save({ id: 'm1' })).toMatchObject({ status: 'active', checks: m.checks })
    expect(save({ id: 'm1', checks: [...m.checks] }).status).toBe('active')
    // Reordered, added or removed, the host would run something new.
    for (const checks of [['npm run typecheck', 'npm run lint'], ['npm run lint'], []]) {
      approveMandate(store, 'm1', 6_000)
      expect(save({ id: 'm1', checks })).toMatchObject({ status: 'draft', checks })
    }
  })

  it('refuses checks that repeat, span lines, or run long', () => {
    const { save } = setup()
    expect(() => save({ checks: ['npm test', 'npm test '] })).toThrow(/twice/)
    expect(() => save({ checks: ['npm test\nrm -rf /'] })).toThrow(/one line/)
    expect(() => save({ checks: ['x'.repeat(501)] })).toThrow(/at most 500/)
    expect(() => save({ checks: Array.from({ length: 11 }, (_, i) => `c${i}`) })).toThrow(/10/)
  })

  it('bills a new mandate subscription-then-credits, and re-approves a billing change (WS31-25)', () => {
    const { store, save } = setup()
    expect(save().allowance.claudeBilling).toBe('overflow')
    approveMandate(store, 'm1', 5_000)

    // An edit that leaves billing out keeps it, and stays approved.
    expect(save({ id: 'm1', name: 'Renamed' })).toMatchObject({
      status: 'active',
      allowance: { claudeBilling: 'overflow' }
    })
    const allowance = { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 }
    expect(save({ id: 'm1', allowance: { ...allowance, claudeBilling: 'api' } })).toMatchObject({
      status: 'draft',
      approvedAt: null,
      allowance: { claudeBilling: 'api' }
    })
    expect(() => save({ allowance: { ...allowance, claudeBilling: 'credits' as never } })).toThrow(
      /Unknown Claude billing/
    )
  })

  it('picks an agent per mandate and per job, and re-approves a change (WS31-26)', () => {
    const { store, save } = setup()
    expect(save().agent).toBeNull()
    approveMandate(store, 'm1', 5_000)

    const sonnet = { id: 'claude:claude-sonnet-5-5', effort: 'medium' as const }
    expect(save({ id: 'm1', agent: sonnet })).toMatchObject({ status: 'draft', agent: sonnet })
    approveMandate(store, 'm1', 6_000)
    // Left out, it keeps the mandate's agent and its approval.
    expect(save({ id: 'm1', name: 'Renamed' })).toMatchObject({ status: 'active', agent: sonnet })
    expect(save({ id: 'm1', agent: null })).toMatchObject({ status: 'draft', agent: null })

    const job = {
      id: 'j1',
      kind: 'upkeep' as const,
      templateId: 'doc-drift',
      weekdays: [5] as 5[],
      times: ['16:00'],
      enabled: true
    }
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [{ ...job, agent: sonnet }]
    }
    expect(save({ id: 'm1', schedule }).schedule?.jobs[0].agent).toEqual(sonnet)
  })

  it('refuses an agent on an unverified brand, an unknown id or a bad effort, at save', () => {
    const { save } = setup()
    expect(() => save({ agent: { id: 'openai:gpt-5.6' } })).toThrow(/hasn't passed a live/)
    expect(() => save({ agent: { id: 'antigravity:gemini-3' } })).toThrow(/hasn't passed a live/)
    expect(() => save({ agent: { id: 'mystery-model' } })).toThrow(/isn't an agent Kleron knows/)
    expect(() => save({ agent: { id: 'claude', effort: 'turbo' as never } })).toThrow(/effort/)
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep' as const,
          templateId: 'doc-drift',
          weekdays: [5] as 5[],
          times: ['16:00'],
          enabled: true,
          agent: { id: 'cursor:composer-2' }
        }
      ]
    }
    expect(() => save({ schedule })).toThrow(/The job's agent/)
  })

  it('keeps "Route through the profile", checking only its effort (WS31-27)', () => {
    const { save } = setup()
    expect(save({ agent: { id: 'route', effort: 'high' } }).agent).toEqual({
      id: 'route',
      effort: 'high'
    })
    expect(() => save({ agent: { id: 'route', effort: 'turbo' as never } })).toThrow(/effort/)
  })

  it('keeps the schedule and channels through an edit', () => {
    const { store, save } = setup()
    const m = save()
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    }
    store.saveMandate({ ...m, schedule, channels: ['desktop', 'push'] })
    expect(save({ id: 'm1', name: 'Edited' })).toMatchObject({
      schedule,
      channels: ['desktop', 'push']
    })
  })

  it('checks the schedule it is given, and keeps it when none is given', () => {
    const { save } = setup()
    const schedule = {
      timezone: 'America/New_York',
      workingHours: null,
      quietPeriods: [{ start: '22:00', end: '07:00' }],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep' as const,
          templateId: 'stale-branches',
          weekdays: [5, 1, 1] as (1 | 5)[],
          times: ['17:30', '09:00'],
          enabled: true
        }
      ]
    }
    expect(save({ schedule }).schedule?.jobs[0]).toMatchObject({
      weekdays: [1, 5],
      times: ['09:00', '17:30']
    })
    expect(save({ id: 'm1', name: 'Renamed' }).schedule?.timezone).toBe('America/New_York')
    expect(save({ id: 'm1', schedule: null }).schedule).toBeNull()
    expect(() => save({ schedule: { ...schedule, timezone: 'Mars/Olympus' } })).toThrow(/time zone/)
    expect(() =>
      save({ schedule: { ...schedule, workingHours: { start: '9am', end: '17:00' } } })
    ).toThrow(/HH:MM/)
  })

  it('allows one active mandate per project', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveMandate(store, 'm1', 5_000)
    expect(() => approveMandate(store, 'm2', 5_000)).toThrow(/already active/)
  })

  it('pauses and resumes, one or all', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Other', projectRoot: '/other' })
    save({ name: 'Draft', projectRoot: '/third' })
    approveMandate(store, 'm1', 5_000)
    approveMandate(store, 'm2', 5_000)

    expect(pauseMandates(store, ['m1'], 6_000).map((m) => m.id)).toEqual(['m1'])
    expect(() => pauseMandates(store, ['m3'], 6_000)).toThrow(/draft, not active/)
    expect(pauseMandates(store, undefined, 6_000).map((m) => m.id)).toEqual(['m2'])
    expect(store.listMandates({ status: 'paused' })).toHaveLength(2)

    expect(() => resumeMandates(store, ['m3'], 7_000)).toThrow(/not paused/)
    expect(resumeMandates(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(store.getMandate('m3')?.status).toBe('draft')
  })

  it('skips a paused mandate on resume-all when its project already has an active one', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveMandate(store, 'm1', 5_000)
    pauseMandates(store, ['m1'], 6_000)
    approveMandate(store, 'm2', 6_000)
    pauseMandates(store, ['m2'], 6_000)

    expect(resumeMandates(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1'])
    expect(store.getMandate('m2')?.status).toBe('paused')
    expect(() => resumeMandates(store, ['m2'], 7_000)).toThrow(/already active/)
  })
})
