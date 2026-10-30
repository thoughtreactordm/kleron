import { describe, expect, it } from 'vitest'
import {
  describeCadence,
  describeSpan,
  inWallWindow,
  nextWallSlot,
  parseWallTime,
  wallClockLine,
  wallDateTimeToInstant,
  type WallSlotRule
} from '../familiar/wallClock'
import { scheduleLoosens, type DirectiveSchedule, type ScheduledJob } from '../familiar/types'

const at = (iso: string): number => Date.parse(iso)
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const

/** The rule's slots after `from`, in order. */
function slots(rule: WallSlotRule, from: string, count: number): (string | null)[] {
  const out: (string | null)[] = []
  let after = at(from)
  for (let i = 0; i < count; i++) {
    const next = nextWallSlot(rule, after)
    out.push(iso(next))
    if (next === null) break
    after = next
  }
  return out
}

describe('wall-clock slots (spec-familiar §5.4)', () => {
  it('fires on the allowed weekdays at each wall time, in the zone', () => {
    // 2026-10-26 is a Monday; Berlin is on CET (+01:00) by then.
    const rule: WallSlotRule = {
      timezone: 'Europe/Berlin',
      weekdays: [1, 3],
      times: ['17:30', '09:00']
    }
    expect(slots(rule, '2026-10-26T07:00:00Z', 5)).toEqual([
      '2026-10-26T08:00:00.000Z',
      '2026-10-26T16:30:00.000Z',
      '2026-10-28T08:00:00.000Z',
      '2026-10-28T16:30:00.000Z',
      '2026-11-02T08:00:00.000Z'
    ])
  })

  it('is strictly after: a slot at `after` is not returned again', () => {
    const rule: WallSlotRule = { timezone: 'UTC', weekdays: [...EVERY_DAY], times: ['09:00'] }
    expect(iso(nextWallSlot(rule, at('2026-10-26T09:00:00Z')))).toBe('2026-10-27T09:00:00.000Z')
  })

  it('drops slots outside working hours and inside quiet periods (Krew D51)', () => {
    const rule: WallSlotRule = {
      timezone: 'UTC',
      weekdays: [...EVERY_DAY],
      times: ['08:00', '09:00', '12:30', '18:00', '23:00'],
      workingHours: { start: '09:00', end: '18:00' },
      quietPeriods: [{ start: '12:00', end: '13:00' }]
    }
    expect(slots(rule, '2026-10-26T00:00:00Z', 2)).toEqual([
      '2026-10-26T09:00:00.000Z',
      '2026-10-27T09:00:00.000Z'
    ])
  })

  it('reads a window that ends before it starts as running past midnight', () => {
    const quiet = { start: '22:00', end: '07:00' }
    expect(inWallWindow(parseWallTime('23:30')!, quiet)).toBe(true)
    expect(inWallWindow(parseWallTime('06:59')!, quiet)).toBe(true)
    expect(inWallWindow(parseWallTime('07:00')!, quiet)).toBe(false)
    const rule: WallSlotRule = {
      timezone: 'UTC',
      weekdays: [...EVERY_DAY],
      times: ['06:00', '08:00', '23:00'],
      quietPeriods: [quiet]
    }
    expect(slots(rule, '2026-10-26T00:00:00Z', 2)).toEqual([
      '2026-10-26T08:00:00.000Z',
      '2026-10-27T08:00:00.000Z'
    ])
  })

  it('has no slots without times, weekdays or a known zone', () => {
    const rule: WallSlotRule = { timezone: 'UTC', weekdays: [1], times: ['09:00'] }
    expect(nextWallSlot({ ...rule, times: [] }, 0)).toBeNull()
    expect(nextWallSlot({ ...rule, weekdays: [] }, 0)).toBeNull()
    expect(nextWallSlot({ ...rule, timezone: 'Mars/Olympus' }, 0)).toBeNull()
    expect(nextWallSlot({ ...rule, workingHours: { start: '10:00', end: '11:00' } }, 0)).toBeNull()
  })

  describe('DST', () => {
    it('fires a wall time a spring-forward gap skips at the next valid minute', () => {
      // Berlin 2026-03-29: 02:00 CET jumps to 03:00 CEST at 01:00Z, so 02:30 never happens.
      const rule: WallSlotRule = {
        timezone: 'Europe/Berlin',
        weekdays: [...EVERY_DAY],
        times: ['02:30']
      }
      expect(slots(rule, '2026-03-28T12:00:00Z', 2)).toEqual([
        '2026-03-29T01:00:00.000Z',
        '2026-03-30T00:30:00.000Z'
      ])
    })

    it('fires gap times once, however many land on the same minute', () => {
      const rule: WallSlotRule = {
        timezone: 'America/New_York',
        weekdays: [...EVERY_DAY],
        times: ['02:00', '02:15', '02:45', '03:00']
      }
      // New York 2026-03-08: 02:00 EST jumps to 03:00 EDT at 07:00Z.
      expect(slots(rule, '2026-03-08T05:00:00Z', 3)).toEqual([
        '2026-03-08T07:00:00.000Z',
        '2026-03-09T06:00:00.000Z',
        '2026-03-09T06:15:00.000Z'
      ])
    })

    it('fires a wall time a fall-back repeats once, at its first occurrence', () => {
      // Berlin 2026-10-25: 03:00 CEST falls back to 02:00 CET at 01:00Z, so 02:30 happens twice.
      const rule: WallSlotRule = {
        timezone: 'Europe/Berlin',
        weekdays: [...EVERY_DAY],
        times: ['02:30']
      }
      expect(slots(rule, '2026-10-24T12:00:00Z', 2)).toEqual([
        '2026-10-25T00:30:00.000Z',
        '2026-10-26T01:30:00.000Z'
      ])
    })

    it('keeps the wall time across the change', () => {
      const rule: WallSlotRule = {
        timezone: 'Europe/Berlin',
        weekdays: [...EVERY_DAY],
        times: ['09:00']
      }
      expect(slots(rule, '2026-10-24T12:00:00Z', 2)).toEqual([
        '2026-10-25T08:00:00.000Z',
        '2026-10-26T08:00:00.000Z'
      ])
      expect(slots(rule, '2026-03-28T12:00:00Z', 2)).toEqual([
        '2026-03-29T07:00:00.000Z',
        '2026-03-30T07:00:00.000Z'
      ])
    })
  })
})

describe('describeSpan', () => {
  const NY = { timeZone: 'America/New_York', locale: 'en-US' }
  const span = (since: string, until: string, format = NY): string =>
    describeSpan(at(since), at(until), format)

  it('reads time-only on both ends within one day', () => {
    expect(span('2026-10-30T13:00:00Z', '2026-10-30T19:00:00Z')).toBe('9:00 AM – 3:00 PM')
  })

  it('reads yesterday and today across one midnight', () => {
    expect(span('2026-10-29T13:00:00Z', '2026-10-30T11:00:00Z')).toBe(
      'yesterday 9:00 AM – today 7:00 AM'
    )
    // Only an hour long, but it crosses midnight on the zone's clock.
    expect(span('2026-10-30T03:30:00Z', '2026-10-30T04:30:00Z')).toBe(
      'yesterday 11:30 PM – today 12:30 AM'
    )
  })

  it('puts the day on both ends past one midnight', () => {
    expect(span('2026-10-28T13:00:00Z', '2026-10-30T11:00:00Z')).toBe(
      'Wed 28 Oct, 9:00 AM – Fri 30 Oct, 7:00 AM'
    )
  })

  it('counts days on the wall clock across a DST change', () => {
    // New York falls back at 2:00 on 1 Nov 2026: a 23-hour night still reads as one midnight…
    expect(span('2026-10-31T13:00:00Z', '2026-11-01T12:00:00Z')).toBe(
      'yesterday 9:00 AM – today 7:00 AM'
    )
    // …and the 25-hour day itself is still one day.
    expect(span('2026-11-01T04:30:00Z', '2026-11-02T04:30:00Z')).toBe('12:30 AM – 11:30 PM')
  })

  it('reads the days in the zone it is given', () => {
    // Midnight UTC falls between the ends, but not midnight in New York.
    expect(span('2026-10-29T20:00:00Z', '2026-10-30T02:00:00Z')).toBe('4:00 PM – 10:00 PM')
    expect(
      span('2026-10-29T20:00:00Z', '2026-10-30T02:00:00Z', { timeZone: 'UTC', locale: 'en-US' })
    ).toBe('yesterday 8:00 PM – today 2:00 AM')
  })
})

describe('wallDateTimeToInstant (P3)', () => {
  it('reads a local date and time on the zone’s clock', () => {
    expect(iso(wallDateTimeToInstant('2026-10-30T23:00', 'Europe/Berlin'))).toBe(
      '2026-10-30T22:00:00.000Z'
    )
    expect(iso(wallDateTimeToInstant('2026-07-01 08:30', 'Europe/Berlin'))).toBe(
      '2026-07-01T06:30:00.000Z'
    )
  })

  it('moves a time a spring-forward gap skips to after the gap', () => {
    expect(iso(wallDateTimeToInstant('2026-03-29T02:30', 'Europe/Berlin'))).toBe(
      '2026-03-29T01:00:00.000Z'
    )
  })

  it('refuses what isn’t a date and time, an impossible day or an unknown zone', () => {
    expect(wallDateTimeToInstant('tonight', 'UTC')).toBeNull()
    expect(wallDateTimeToInstant('2026-02-30T08:00', 'UTC')).toBeNull()
    expect(wallDateTimeToInstant('2026-10-30T08:00', 'Mars/Olympus')).toBeNull()
  })
})

describe('describeCadence and wallClockLine', () => {
  it('names the common cadences, Monday first', () => {
    expect(describeCadence([1, 2, 3, 4, 5], ['08:00'])).toBe('Every weekday at 08:00')
    expect(describeCadence([0, 1, 2, 3, 4, 5, 6], ['17:00', '08:00'])).toBe(
      'Every day at 08:00 and 17:00'
    )
    expect(describeCadence([6, 0], ['10:00'])).toBe('Every weekend at 10:00')
    expect(describeCadence([4, 0, 1], ['09:30'])).toBe('Every Mon, Thu, Sun at 09:30')
  })

  it('reads the zone’s clock with the weekday, for a model to count from', () => {
    expect(wallClockLine(at('2026-10-30T12:05:00Z'), 'Europe/Berlin')).toBe(
      'Friday 2026-10-30 13:05 (Europe/Berlin)'
    )
  })
})

describe('scheduleLoosens (P4)', () => {
  const request = (over: Partial<ScheduledJob> = {}): ScheduledJob =>
    ({
      id: 'rj1',
      kind: 'request',
      text: 'Check open PRs.',
      pins: [],
      weekdays: [1, 2, 3, 4, 5],
      times: ['08:00'],
      enabled: true,
      ...over
    }) as ScheduledJob
  const schedule = (...jobs: ScheduledJob[]): DirectiveSchedule => ({
    timezone: 'UTC',
    workingHours: null,
    quietPeriods: [],
    offerCatchUp: false,
    jobs
  })

  it('loosens with a new job, more fires, or a job switched on', () => {
    expect(scheduleLoosens(null, schedule(request()))).toBe(true)
    expect(scheduleLoosens(schedule(), schedule(request()))).toBe(true)
    expect(
      scheduleLoosens(schedule(request()), schedule(request({ times: ['08:00', '17:00'] })))
    ).toBe(true)
    expect(scheduleLoosens(schedule(request()), schedule(request({ weekdays: [1, 6] })))).toBe(true)
    expect(scheduleLoosens(schedule(request({ enabled: false })), schedule(request()))).toBe(true)
    expect(
      scheduleLoosens(schedule(request()), { ...schedule(request()), timezone: 'Europe/Berlin' })
    ).toBe(true)
  })

  it('only tightens with new words, fewer fires, a job off or removed', () => {
    expect(scheduleLoosens(schedule(request()), schedule(request({ text: 'Check PRs.' })))).toBe(
      false
    )
    expect(scheduleLoosens(schedule(request()), schedule(request({ weekdays: [1] })))).toBe(false)
    expect(scheduleLoosens(schedule(request()), schedule(request({ enabled: false })))).toBe(false)
    expect(scheduleLoosens(schedule(request(), request({ id: 'rj2' })), schedule(request()))).toBe(
      false
    )
    expect(scheduleLoosens(schedule(request()), schedule())).toBe(false)
  })

  it('loosens with any other change to an upkeep check', () => {
    const upkeep = (over: Partial<ScheduledJob> = {}): ScheduledJob =>
      ({
        id: 'u1',
        kind: 'upkeep',
        templateId: 'doc-drift',
        weekdays: [5],
        times: ['16:00'],
        enabled: true,
        ...over
      }) as ScheduledJob
    expect(scheduleLoosens(schedule(upkeep()), schedule(upkeep({ options: { days: 9 } })))).toBe(
      true
    )
    expect(scheduleLoosens(schedule(upkeep()), schedule(upkeep({ times: [] })))).toBe(false)
  })
})
