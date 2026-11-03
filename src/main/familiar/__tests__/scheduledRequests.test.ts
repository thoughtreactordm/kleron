import { describe, expect, it } from 'vitest'
import type { RequestJob, Run } from '../../../shared/familiar/types'
import type { OpenRequestInput, RunEngine } from '../RunEngine'
import { ScheduledRequests } from '../scheduledRequests'
import { Scheduler } from '../scheduler'
import type { FamiliarStore } from '../store'
import { openStore, seedAccess, type AccessFixture } from './storeHarness'

const at = (iso: string): number => Date.parse(iso)

function requestJob(over: Partial<RequestJob> = {}): RequestJob {
  return {
    id: 'rj1',
    kind: 'request',
    text: 'Check open PRs and summarize.',
    pins: [{ type: 'file', title: 'prs.md', path: 'docs/prs.md' }],
    weekdays: [1, 2, 3, 4, 5],
    times: ['08:00'],
    enabled: true,
    ...over
  }
}

function access(over: Partial<AccessFixture> = {}): AccessFixture {
  return {
    id: 'mA',
    name: 'Research',
    kind: 'project',
    projectRoot: '/projA',
    status: 'active',
    body: '',
    schedule: {
      timezone: 'UTC',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [requestJob()]
    },
    allowance: { runsPerDay: 0, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    agent: null,
    routingProfile: null,
    tierOverrides: {},
    channels: ['desktop'],
    checks: [],
    approvedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

interface Setup {
  store: FamiliarStore
  scheduler: Scheduler
  requests: ScheduledRequests
  opened: OpenRequestInput[]
  deferredFires: { id: string; catchUp: boolean }[]
  set(iso: string): void
}

function setup(start = '2026-10-29T12:00:00Z'): Setup {
  const { store } = openStore()
  let now = at(start)
  const opened: OpenRequestInput[] = []
  const deferredFires: { id: string; catchUp: boolean }[] = []
  const scheduler = new Scheduler({ store, now: () => now })
  const engine: Pick<RunEngine, 'openRequest' | 'fireDeferred'> = {
    openRequest: (input) => {
      opened.push(input)
      return { requestId: `request:${opened.length}`, run: null }
    },
    fireDeferred: (id, slot) => {
      store.markDeferredFired(id, now)
      deferredFires.push({ id, catchUp: slot.catchUp })
    }
  }
  const requests = new ScheduledRequests({ store, scheduler, engine })
  return {
    store,
    scheduler,
    requests,
    opened,
    deferredFires,
    set: (iso) => (now = at(iso))
  }
}

describe('ScheduledRequests: recurring request jobs', () => {
  it('fires each weekday at 08:00 through openRequest, with the job’s pins', async () => {
    const s = setup()
    seedAccess(s.store, access())
    s.requests.sync()
    await s.scheduler.tick()
    expect(s.scheduler.nextByAccess()).toMatchObject({ mA: { at: at('2026-10-30T08:00:00Z') } })

    s.set('2026-10-30T08:00:30Z')
    await s.scheduler.tick()
    expect(s.opened).toEqual([
      {
        source: 'schedule',
        text: 'Check open PRs and summarize.',
        directiveId: 'dir_mA',
        context: [{ type: 'file', title: 'prs.md', path: 'docs/prs.md' }],
        origin: { schedule: { sourceId: 'access:mA:job:rj1', slotAt: at('2026-10-30T08:00:00Z') } }
      }
    ])
    // Saturday and Sunday are off; Monday fires.
    s.set('2026-11-02T08:00:10Z')
    await s.scheduler.tick()
    expect(s.opened).toHaveLength(2)
    // Ignores upkeep jobs: those are Upkeep's sources.
    expect(s.scheduler.nextScheduled()?.label).toBe('Check open PRs and summarize. · Research')
  })

  it('catches up once after the machine slept through several slots', async () => {
    const s = setup()
    seedAccess(s.store, access())
    s.requests.sync()
    await s.scheduler.tick()
    s.set('2026-11-04T09:00:00Z')
    await s.scheduler.tick()
    expect(s.opened).toHaveLength(1)
    expect(s.opened[0].origin.schedule).toEqual({
      sourceId: 'access:mA:job:rj1',
      slotAt: at('2026-11-04T08:00:00Z'),
      catchUp: true
    })
  })

  it('holds a fire while the last one’s turn still waits on a spent cap', async () => {
    const s = setup()
    seedAccess(s.store, access())
    s.requests.sync()
    await s.scheduler.tick()
    // The last fire's request, its turn queued behind the budget.
    s.store.upsertCard({
      id: 'request:held',
      kind: 'request',
      runId: 'r1',
      accessId: 'mA',
      request: {
        source: 'schedule',
        filing: { by: 'explicit', directiveId: 'dir_mA' },
        pins: [],
        origin: { schedule: { sourceId: 'access:mA:job:rj1', slotAt: 1 } }
      },
      createdAt: 1,
      update: { at: 1, author: 'host', headline: 'Check open PRs' }
    })
    const queued: Run = {
      id: 'r1',
      accessId: 'mA',
      directiveId: 'dir_mA',
      trigger: 'steer',
      goalRef: null,
      state: 'queued',
      worktree: null,
      recovery: null,
      costUsd: 0,
      summary: null,
      createdAt: 1,
      startedAt: null,
      finishedAt: null,
      requestId: 'request:held'
    }
    s.store.insertRun(queued)
    s.set('2026-10-30T08:00:30Z')
    await s.scheduler.tick()
    expect(s.opened).toEqual([])
  })

  it('skips a disabled job, and drops the source once the job is gone', async () => {
    const s = setup()
    const scope = seedAccess(
      s.store,
      access({
        schedule: { ...access().schedule!, jobs: [requestJob({ enabled: false })] }
      })
    )
    s.requests.sync()
    await s.scheduler.tick()
    s.set('2026-10-30T08:00:30Z')
    await s.scheduler.tick()
    expect(s.opened).toEqual([])
    s.store.saveDirective({
      ...scope.directive,
      schedule: { ...scope.directive.schedule!, jobs: [] }
    })
    s.requests.sync()
    expect(s.scheduler.nextScheduled()).toBeNull()
  })
})

describe('ScheduledRequests: deferred requests', () => {
  function defer(s: Setup, over: { at: string; createdAt?: string }): string {
    s.store.insertDeferred({
      id: 'd1',
      requestId: 'request:d1',
      accessId: 'mA',
      directiveId: 'dir_mA',
      text: 'Run the doc-drift check.',
      at: at(over.at),
      firedAt: null,
      createdAt: at(over.createdAt ?? '2026-10-29T12:00:00Z')
    })
    return 'access:mA:deferred:d1'
  }

  it('fires once at its time, then goes', async () => {
    const s = setup()
    seedAccess(s.store, access({ schedule: null }))
    const id = defer(s, { at: '2026-10-29T23:00:00Z' })
    s.requests.sync()
    await s.scheduler.tick()
    expect(s.scheduler.nextScheduled()).toMatchObject({ at: at('2026-10-29T23:00:00Z') })
    s.set('2026-10-29T23:00:20Z')
    await s.scheduler.tick()
    expect(s.deferredFires).toEqual([{ id: 'd1', catchUp: false }])
    expect(s.scheduler.nextScheduled()).toBeNull()
    expect(s.store.getScheduleState(id)?.lastResult).toBe('ok')
    s.set('2026-10-30T23:00:20Z')
    await s.scheduler.tick()
    expect(s.deferredFires).toHaveLength(1)
  })

  it('still fires, as a catch-up, when Kleron was closed through its time', async () => {
    const s = setup('2026-10-30T07:00:00Z')
    seedAccess(s.store, access({ schedule: null }))
    defer(s, { at: '2026-10-29T23:00:00Z' })
    // Its first registration is after its time: it counts from when it was asked for.
    s.requests.sync()
    await s.scheduler.tick()
    expect(s.deferredFires).toEqual([{ id: 'd1', catchUp: true }])
  })

  it('catches up once when Familiar comes back on after its time', async () => {
    const s = setup()
    seedAccess(s.store, access({ schedule: null }))
    const id = defer(s, { at: '2026-10-29T23:00:00Z' })
    s.requests.sync()
    await s.scheduler.tick()
    s.scheduler.dispose('off')
    expect(s.store.getScheduleState(id)?.lastResult).toBe('off')

    // Back on the next morning: a new scheduler, as the host makes one.
    s.set('2026-10-30T07:00:00Z')
    const scheduler = new Scheduler({ store: s.store, now: () => at('2026-10-30T07:00:00Z') })
    const fires: boolean[] = []
    const again = new ScheduledRequests({
      store: s.store,
      scheduler,
      engine: {
        openRequest: () => ({ requestId: 'x', run: null }),
        fireDeferred: (_id, slot) => void fires.push(slot.catchUp)
      }
    })
    again.sync()
    await scheduler.tick()
    expect(fires).toEqual([true])
  })
})
