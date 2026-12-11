import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  HUB_JOB_SPACE,
  type Familiar,
  type Job,
  type SquadSnapshot
} from '../../../../shared/familiar/squad'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import type { FamiliarDb } from '../SquadStore'
import type { StartJobInput } from '../SquadHost'
import { SquadSchedules, scheduleSourceId } from '../squadSchedules'
import { squadSummary } from '../squadStatus'
import { SquadStore } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return db
}

const MINUTE = 60_000
// Monday 23 Nov 2026, 08:59 UTC: Orin's `weekdays 09:00` is a minute out.
const START = Date.parse('2026-11-23T08:59:00Z')
const SLOT = Date.parse('2026-11-23T09:00:00Z')

function orin(over: Partial<Familiar> = {}): Familiar {
  return {
    id: 'orin',
    name: 'Orin',
    avatar: { species: 'owl', color: 'slate' },
    outcome: 'Keeps the board honest.',
    on: true,
    // Not the Morning pass: that one is the cross-space brief, one Hub job (below).
    triggers: ['agent-todo', { schedule: 'weekdays 09:00', section: 'Board sweep' }],
    agent: null,
    playbook: '# Playbook\n\n## Board sweep\n\nSweep the board.',
    ...over
  }
}

let clock = START
let store: SquadStore
let squad: SquadSnapshot
let liveSpaces: string[]
/** The spaces with a git repo; null for all of them. */
let gitSpaces: Set<string> | null
let started: StartJobInput[]
let isPaused: ((familiar: string) => boolean) | undefined

function make(): SquadSchedules {
  const s = new SquadSchedules({
    store: store.schedules,
    squad: () => squad,
    spaces: () => liveSpaces,
    canRunJobs: async (id) => gitSpaces === null || gitSpaces.has(id),
    startJob: async (input) => {
      started.push(input)
      return { id: `job-${started.length}` } as Job
    },
    isPaused: (familiar) => isPaused?.(familiar) ?? false,
    timezone: () => 'UTC',
    now: () => clock
  })
  s.sync()
  return s
}

beforeEach(() => {
  clock = START
  store = new SquadStore(openDb() as unknown as FamiliarDb)
  squad = { familiars: [orin()], broken: [], removedBuiltIns: [] }
  liveSpaces = ['space-a', 'space-b']
  gitSpaces = null
  started = []
  isPaused = undefined
})

describe('schedule triggers', () => {
  it('starts a job per live space at the slot, with the trigger that fired', async () => {
    const s = make()
    await s.tick() // the baseline: nothing before registering is missed
    clock = SLOT - 5_000
    await s.tick()
    expect(started).toHaveLength(0)
    clock = SLOT + 10_000
    await s.tick()
    expect(started).toEqual([
      {
        familiar: 'orin',
        spaceId: 'space-a',
        schedule: { trigger: { schedule: 'weekdays 09:00', section: 'Board sweep' }, slot: SLOT }
      },
      expect.objectContaining({ spaceId: 'space-b' })
    ])
    await s.tick()
    expect(started).toHaveLength(2)
    s.dispose('quit')
  })

  it('fires once per slot across a restart', async () => {
    const a = make()
    await a.tick()
    clock = SLOT + 10_000
    await a.tick()
    a.dispose('quit')
    expect(started).toHaveLength(2)
    clock = SLOT + 5 * MINUTE
    const b = make()
    await b.tick()
    expect(started).toHaveLength(2)
    b.dispose('quit')
  })

  it('runs the latest slot missed while quit, once, on the next launch', async () => {
    const a = make()
    await a.tick()
    a.dispose('quit')
    // Back Wednesday at 10:00: Monday's and Tuesday's and Wednesday's slots passed.
    clock = Date.parse('2026-11-25T10:00:00Z')
    liveSpaces = ['space-a']
    const b = make()
    await b.tick()
    expect(started).toHaveLength(1)
    expect(started[0].schedule?.slot).toBe(Date.parse('2026-11-25T09:00:00Z'))
    b.dispose('quit')
  })

  it('skips the slots missed while the squad was off', async () => {
    const a = make()
    await a.tick()
    a.dispose('off')
    clock = SLOT + 2 * 60 * MINUTE
    const b = make()
    await b.tick()
    expect(started).toHaveLength(0)
    clock = Date.parse('2026-11-24T09:00:30Z')
    await b.tick()
    expect(started).toHaveLength(2)
    b.dispose('quit')
  })

  it('skips the slots a switched-off Familiar misses, and drops a removed schedule', async () => {
    const s = make()
    await s.tick()
    squad = { ...squad, familiars: [orin({ on: false })] }
    clock = SLOT + 10_000
    await s.tick()
    squad = { ...squad, familiars: [orin()] }
    clock = SLOT + 5 * MINUTE
    await s.tick()
    expect(started).toHaveLength(0)

    squad = { ...squad, familiars: [orin({ triggers: ['agent-todo'] })] }
    s.sync()
    clock = Date.parse('2026-11-24T09:00:30Z')
    await s.tick()
    expect(started).toHaveLength(0)
    s.dispose('quit')
  })

  it('records the slot per Familiar and schedule in squad.db', async () => {
    const s = make()
    await s.tick()
    clock = SLOT + 10_000
    await s.tick()
    const state = store.schedules.getScheduleState(scheduleSourceId('orin', 'Weekdays  09:00'))
    expect(state).toMatchObject({ lastSlotAt: SLOT, lastResult: 'ok' })
    s.dispose('quit')
  })

  it("reports a slot with no open space as the slot's error", async () => {
    const s = make()
    await s.tick()
    liveSpaces = []
    clock = SLOT + 10_000
    await s.tick()
    expect(
      store.schedules.getScheduleState(scheduleSourceId('orin', 'weekdays 09:00'))
    ).toMatchObject({ lastResult: expect.stringContaining('No space is open') })
    s.dispose('quit')
  })

  it('skips an open space with no git repo', async () => {
    gitSpaces = new Set(['space-b'])
    const s = make()
    await s.tick()
    clock = SLOT + 10_000
    await s.tick()
    expect(started.map((j) => j.spaceId)).toEqual(['space-b'])
    s.dispose('quit')
  })

  it("reports a slot whose open spaces have no git repo as the slot's error", async () => {
    gitSpaces = new Set()
    const s = make()
    await s.tick()
    clock = SLOT + 10_000
    await s.tick()
    expect(started).toHaveLength(0)
    expect(
      store.schedules.getScheduleState(scheduleSourceId('orin', 'weekdays 09:00'))
    ).toMatchObject({ lastResult: expect.stringContaining('no git repo') })
    s.dispose('quit')
  })

  it("fires at the slot the Squad box's Next shows", async () => {
    const { next } = squadSummary({
      familiars: squad.familiars,
      jobs: [],
      pauses: { squad: false, familiars: new Set() },
      pausedSince: null,
      allowance: { spentUsd: 0, capUsd: 5, resetsAt: 0 },
      quotaReserve: 0.8,
      brandOf: () => null,
      usage: new Map(),
      timezone: 'UTC',
      now: clock
    })
    const s = make()
    await s.tick()
    clock = SLOT + 10_000
    await s.tick()
    expect(next).toEqual({ familiar: 'orin', at: started[0].schedule?.slot })
    s.dispose('quit')
  })

  describe("Orin's morning pass: the cross-space brief (U34)", () => {
    const brief = { schedule: 'weekdays 09:00', section: 'Morning pass' }
    beforeEach(() => {
      squad = { ...squad, familiars: [orin({ triggers: ['agent-todo', brief] })] }
    })

    it('queues one Hub job for the slot, not one per space', async () => {
      const s = make()
      await s.tick()
      clock = SLOT + 10_000
      await s.tick()
      expect(started).toEqual([
        { familiar: 'orin', spaceId: HUB_JOB_SPACE, schedule: { trigger: brief, slot: SLOT } }
      ])
      s.dispose('quit')
    })

    it('runs with no space open: it reads every space from the Hub', async () => {
      liveSpaces = []
      const s = make()
      await s.tick()
      clock = SLOT + 10_000
      await s.tick()
      expect(started).toHaveLength(1)
      expect(
        store.schedules.getScheduleState(scheduleSourceId('orin', 'weekdays 09:00'))
      ).toMatchObject({ lastResult: 'ok' })
      s.dispose('quit')
    })

    it("leaves another Familiar's section of the same name per space", async () => {
      squad = {
        ...squad,
        familiars: [orin({ id: 'nora', name: 'Nora', triggers: [brief] })]
      }
      const s = make()
      await s.tick()
      clock = SLOT + 10_000
      await s.tick()
      expect(started.map((j) => j.spaceId)).toEqual(['space-a', 'space-b'])
      s.dispose('quit')
    })
  })

  describe('queueWhilePaused pause guard (SH3)', () => {
    it('skips missed slots while paused when isPaused returns true', async () => {
      let paused = true
      isPaused = () => paused
      const s = make()
      await s.tick()
      clock = SLOT + 10_000
      await s.tick()
      expect(started).toHaveLength(0)

      // Unpausing later skips the missed slot rather than flooding parked jobs.
      paused = false
      clock = SLOT + 5 * MINUTE
      await s.tick()
      expect(started).toHaveLength(0)

      // The next day's slot fires normally.
      clock = Date.parse('2026-11-24T09:00:10Z')
      await s.tick()
      expect(started).toHaveLength(2)
      s.dispose('quit')
    })

    it('fires normally when isPaused returns false (queueWhilePaused on)', async () => {
      isPaused = () => false
      const s = make()
      await s.tick()
      clock = SLOT + 10_000
      await s.tick()
      expect(started).toHaveLength(2)
      s.dispose('quit')
    })
  })
})
