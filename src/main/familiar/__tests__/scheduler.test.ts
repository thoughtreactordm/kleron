import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { nextWallSlot, type WallSlotRule } from '../../../shared/familiar/wallClock'
import { DUE_SOON_MS, Scheduler, type ScheduleSource, type SchedulerKeepAwake } from '../scheduler'
import { FamiliarStore, type FamiliarDb } from '../store'
import { open, openStore } from './storeHarness'

const MIN = 60_000
const at = (iso: string): number => Date.parse(iso)

/** A fake wall clock the scheduler reads. */
function clock(start: string): {
  now: () => number
  set: (iso: string) => void
  add: (ms: number) => void
} {
  let t = at(start)
  return { now: () => t, set: (iso) => (t = at(iso)), add: (ms) => (t += ms) }
}

/** Every day at `times` UTC, unless the rule says otherwise. */
function source(
  id: string,
  rule: Partial<WallSlotRule> = {},
  over: Partial<ScheduleSource> = {}
): { source: ScheduleSource; fired: { slot: string; catchUp: boolean }[] } {
  const full: WallSlotRule = {
    timezone: 'UTC',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    times: ['09:00'],
    ...rule
  }
  const fired: { slot: string; catchUp: boolean }[] = []
  return {
    fired,
    source: {
      id,
      label: id,
      nextDue: (after) => {
        const next = nextWallSlot(full, after.getTime())
        return next === null ? null : new Date(next)
      },
      fire: async (slot, { catchUp }) => {
        fired.push({ slot: slot.toISOString(), catchUp })
      },
      ...over
    }
  }
}

function setup(start = '2026-10-26T08:00:00Z'): {
  store: FamiliarStore
  time: ReturnType<typeof clock>
  changes: string[]
  make: (keepAwake?: SchedulerKeepAwake) => Scheduler
} {
  const { store } = openStore()
  const time = clock(start)
  const changes: string[] = []
  const make = (keepAwake?: SchedulerKeepAwake): Scheduler =>
    new Scheduler({
      store,
      now: time.now,
      onChange: (topic) => changes.push(topic),
      ...(keepAwake && { keepAwake })
    })
  return { store, time, changes, make }
}

describe('Scheduler (spec-familiar §5.4, §13 Q2)', () => {
  it('records a baseline first, then fires each slot once, on time', async () => {
    const { time, make } = setup()
    const s = make()
    const { source: src, fired } = source('brief', { times: ['09:00', '13:00'] })
    s.register(src)

    await s.tick()
    expect(fired).toEqual([])

    time.set('2026-10-26T09:00:30Z')
    await s.tick()
    await s.tick()
    expect(fired).toEqual([{ slot: '2026-10-26T09:00:00.000Z', catchUp: false }])

    time.set('2026-10-26T13:01:00Z')
    await s.tick()
    expect(fired).toHaveLength(2)
    expect(fired[1]).toEqual({ slot: '2026-10-26T13:00:00.000Z', catchUp: false })
  })

  it('merges many missed slots into one catch-up for the latest', async () => {
    const { time, make } = setup()
    const s = make()
    const { source: src, fired } = source('job', { times: ['09:00', '12:00', '15:00'] })
    s.register(src)
    await s.tick()

    // Asleep for two days.
    time.set('2026-10-28T16:00:00Z')
    await s.wake()
    expect(fired).toEqual([{ slot: '2026-10-28T15:00:00.000Z', catchUp: true }])
  })

  it('calls a single slot first seen well after it a catch-up', async () => {
    const { time, make } = setup()
    const s = make()
    const { source: src, fired } = source('job')
    s.register(src)
    await s.tick()
    time.set('2026-10-26T09:45:00Z')
    await s.tick()
    expect(fired).toEqual([{ slot: '2026-10-26T09:00:00.000Z', catchUp: true }])
  })

  it('fires once for a double resume (Linux sends each event twice)', async () => {
    const { time, make } = setup()
    const s = make()
    const { source: src, fired } = source('job')
    s.register(src)
    await s.tick()
    time.set('2026-10-27T10:00:00Z')
    await Promise.all([s.wake(), s.wake(), s.tick()])
    time.add(5_000)
    await s.wake()
    expect(fired).toHaveLength(1)
  })

  it('catches up at startup on slots missed while Kleron was closed', async () => {
    const { time, make } = setup()
    const first = make()
    first.register(source('job').source)
    await first.tick()
    first.dispose('quit')

    time.set('2026-10-27T10:00:00Z')
    const second = make()
    const { source: src, fired } = source('job')
    second.register(src)
    await second.tick()
    expect(fired).toEqual([{ slot: '2026-10-27T09:00:00.000Z', catchUp: true }])
  })

  it('skips slots missed while Familiar was off, then fires the next one', async () => {
    const { time, make } = setup()
    const first = make()
    first.register(source('job').source)
    await first.tick()
    first.dispose('off')

    time.set('2026-10-28T10:00:00Z')
    const second = make()
    const { source: src, fired } = source('job')
    second.register(src)
    await second.tick()
    expect(fired).toEqual([])

    time.set('2026-10-29T09:00:10Z')
    await second.tick()
    expect(fired).toEqual([{ slot: '2026-10-29T09:00:00.000Z', catchUp: false }])
  })

  it('skips slots missed while its mandate was paused', async () => {
    const { time, make } = setup()
    const s = make()
    let active = true
    const { source: src, fired } = source('mandate:m1:job:j1', {}, { active: () => active })
    s.register(src)
    await s.tick()

    active = false
    time.set('2026-10-26T12:00:00Z')
    await s.tick()
    expect(s.nextByMandate()).toEqual({})

    // Resumed after today's 09:00, which it missed while paused.
    active = true
    time.set('2026-10-27T12:00:00Z')
    await s.tick()
    expect(fired).toEqual([])

    time.set('2026-10-28T09:00:30Z')
    await s.tick()
    expect(fired).toEqual([{ slot: '2026-10-28T09:00:00.000Z', catchUp: false }])
  })

  it('files an offerCatchUp source in the inbox, and runs or skips it from there', async () => {
    const { store, time, changes, make } = setup()
    const s = make()
    const { source: src, fired } = source('mandate:m1:job:j1', {}, { offerCatchUp: true })
    s.register(src)
    await s.tick()

    time.set('2026-10-28T10:00:00Z')
    await s.wake()
    expect(fired).toEqual([])
    expect(changes).toContain('inbox')
    const [item] = store.listInbox('2026-10-28')
    expect(item).toMatchObject({
      kind: 'catch-up',
      id: 'catch-up:mandate:m1:job:j1',
      actions: ['run-now', 'skip'],
      offer: { sourceId: 'mandate:m1:job:j1', slotAt: at('2026-10-28T09:00:00Z') }
    })

    await s.runCatchUp('mandate:m1:job:j1')
    expect(fired).toEqual([{ slot: '2026-10-28T09:00:00.000Z', catchUp: true }])
    expect(store.listInbox('2026-10-28')).toEqual([])
    await expect(s.runCatchUp('mandate:m1:job:j1')).rejects.toThrow(/no longer waiting/)

    time.set('2026-10-30T10:00:00Z')
    await s.tick()
    s.skipCatchUp('mandate:m1:job:j1')
    expect(store.listInbox('2026-10-30')).toEqual([])
    expect(fired).toHaveLength(1)
  })

  it('drops an offer once the next slot fires on time', async () => {
    const { store, time, make } = setup()
    const s = make()
    const { source: src, fired } = source('job', {}, { offerCatchUp: true })
    s.register(src)
    await s.tick()
    time.set('2026-10-27T10:00:00Z')
    await s.tick()
    expect(store.listCatchUpOffers()).toHaveLength(1)
    time.set('2026-10-28T09:00:20Z')
    await s.tick()
    expect(fired).toEqual([{ slot: '2026-10-28T09:00:00.000Z', catchUp: false }])
    expect(store.listCatchUpOffers()).toEqual([])
  })

  it('records a failed fire and keeps going', async () => {
    const { store, time, make } = setup()
    const s = make()
    s.register(source('job', {}, { fire: () => Promise.reject(new Error('no quota')) }).source)
    await s.tick()
    time.set('2026-10-26T09:00:05Z')
    await s.tick()
    expect(store.getScheduleState('job')).toMatchObject({
      lastResult: 'error: no quota',
      lastSlotAt: at('2026-10-26T09:00:00Z')
    })
  })

  it('reports the next run overall and per mandate, and says when it moves', async () => {
    const { time, changes, make } = setup()
    const s = make()
    s.register(source('brief', { times: ['08:30'] }).source)
    s.register(source('mandate:m1:job:a', { times: ['10:00'] }).source)
    s.register(source('mandate:m1:job:b', { times: ['09:15'] }).source)
    expect(s.nextScheduled()).toEqual({ at: at('2026-10-26T08:30:00Z'), label: 'brief' })
    expect(s.nextByMandate()).toEqual({
      m1: { at: at('2026-10-26T09:15:00Z'), label: 'mandate:m1:job:b' }
    })

    const before = changes.length
    await s.tick()
    expect(changes.length).toBe(before)
    time.set('2026-10-26T08:31:00Z')
    await s.tick()
    expect(changes.slice(before)).toContain('status')
  })

  it('refuses a second source with the same id, and forgets one unregistered', () => {
    const { make } = setup()
    const s = make()
    const off = s.register(source('brief').source)
    expect(() => s.register(source('brief').source)).toThrow(/already registered/)
    off()
    expect(s.nextScheduled()).toBeNull()
  })
})

describe('Scheduler keep-awake (D10, §14.3)', () => {
  function power(): SchedulerKeepAwake & {
    battery: boolean
    runs: number
    on: boolean
    log: string[]
  } {
    const p = {
      battery: false,
      runs: 0,
      on: true,
      log: [] as string[],
      enabled: () => p.on,
      onBattery: () => p.battery,
      activeRuns: () => p.runs,
      hold: () => {
        p.log.push('hold')
        return () => p.log.push('release')
      }
    }
    return p
  }

  it('holds on AC, releases on battery when idle, and holds again for a run or a slot due soon', async () => {
    const { time, make } = setup('2026-10-26T06:00:00Z')
    const p = power()
    const s = make(p)
    s.register(source('job').source)

    await s.tick()
    expect(s.isHoldingAwake).toBe(true)

    p.battery = true
    await s.tick()
    expect(s.isHoldingAwake).toBe(false)

    p.runs = 1
    await s.tick()
    expect(s.isHoldingAwake).toBe(true)
    p.runs = 0
    await s.tick()
    expect(s.isHoldingAwake).toBe(false)

    time.set('2026-10-26T09:00:00Z')
    time.add(-DUE_SOON_MS)
    await s.tick()
    expect(s.isHoldingAwake).toBe(true)

    time.set('2026-10-26T09:01:00Z')
    await s.tick()
    expect(s.isHoldingAwake).toBe(false)

    expect(p.log).toEqual(['hold', 'release', 'hold', 'release', 'hold', 'release'])
  })

  it('never holds with keepAwake off, and drops the hold on a settings change or dispose', async () => {
    const { make } = setup()
    const p = power()
    const s = make(p)
    await s.tick()
    expect(s.isHoldingAwake).toBe(true)

    p.on = false
    s.syncKeepAwake()
    expect(s.isHoldingAwake).toBe(false)
    await s.tick()
    expect(p.log).toEqual(['hold', 'release'])

    p.on = true
    await s.tick()
    s.dispose('quit')
    expect(p.log).toEqual(['hold', 'release', 'hold', 'release'])
  })

  it('takes one hold across ticks, not one per tick', async () => {
    const { time, make } = setup()
    const p = power()
    const s = make(p)
    for (let i = 0; i < 5; i++) {
      await s.tick()
      time.add(MIN)
    }
    expect(p.log).toEqual(['hold'])
  })
})

describe('002_schedule_state migration', () => {
  it("turns P1's weekdays/times schedule into one with an empty jobs list", () => {
    const db = open()
    const sql = (name: string): string =>
      fs.readFileSync(path.join(__dirname, '../sql', name), 'utf8')
    db.exec(sql('001_familiar.sql'))
    db.prepare(
      `INSERT INTO mandates (id, name, kind, status, schedule, allowance, created_at, updated_at)
       VALUES ('m1', 'Old', 'project', 'active', ?, '{}', 1, 1)`
    ).run(
      JSON.stringify({
        timezone: 'Europe/Berlin',
        weekdays: [1, 2, 3, 4, 5],
        times: ['09:00'],
        workingHours: null,
        quietPeriods: [],
        offerCatchUp: false
      })
    )
    // Through the rest, so the store reads it from the directive 018 moved it to.
    for (const name of fs.readdirSync(path.join(__dirname, '../sql')).sort().slice(1)) {
      db.exec(sql(name))
    }
    expect(new FamiliarStore(db as unknown as FamiliarDb).getMandate('m1')?.schedule).toEqual({
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    })
  })
})
