// shared/familiar/wallClock.ts — wall-clock schedule math (spec-familiar §5.4,
// §14.3). Slots are local wall times plus an IANA zone, worked out with Intl:
// no date library. A wall time a spring-forward gap skips fires at the next
// valid minute; one a fall-back repeats fires once, at its first occurrence.

import type { DirectiveSchedule, WallTimeWindow, Weekday } from './types'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Which wall-clock slots a schedule fires at. */
export interface WallSlotRule {
  timezone: string
  weekdays: readonly Weekday[]
  /** `HH:MM`, 24h. */
  times: readonly string[]
  /** Slots outside these hours are dropped (Krew D51). */
  workingHours?: WallTimeWindow | null
  /** Slots inside any of these are dropped. */
  quietPeriods?: readonly WallTimeWindow[]
}

const WALL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

/** Minutes since midnight for `HH:MM`, or null when it isn't one. */
export function parseWallTime(text: string): number | null {
  const m = WALL_TIME.exec(text)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** This machine's local day, `YYYY-MM-DD`: the key for the ledger and the brief. */
export function localDay(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export function isTimeZone(zone: string): boolean {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** A new directive's schedule: the system zone, no hours, no jobs. */
export function defaultDirectiveSchedule(timezone = systemTimeZone()): DirectiveSchedule {
  return { timezone, workingHours: null, quietPeriods: [], offerCatchUp: false, jobs: [] }
}

/**
 * Whether a wall time falls in a window. `start` is inclusive and `end`
 * exclusive; a window whose end is before its start runs past midnight, and
 * one whose end equals its start covers the whole day.
 */
export function inWallWindow(minute: number, window: WallTimeWindow): boolean {
  const start = parseWallTime(window.start)
  const end = parseWallTime(window.end)
  if (start === null || end === null) return false
  if (start === end) return true
  return start < end ? minute >= start && minute < end : minute >= start || minute < end
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric'
    })
    formatters.set(zone, f)
  }
  return f
}

/** The zone's wall clock at an instant, as if it were UTC ms (seconds dropped). */
function wallStamp(at: number, zone: string): number {
  const p: Record<string, number> = {}
  for (const part of formatter(zone).formatToParts(at)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value)
  }
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute)
}

const mod = (n: number, m: number): number => ((n % m) + m) % m

/** Minutes since midnight on the zone's clock at an instant. */
export function wallMinute(at: number, zone: string): number {
  return mod(wallStamp(at, zone), DAY) / MINUTE
}

const offsetAt = (at: number, zone: string): number => wallStamp(at, zone) - (at - mod(at, MINUTE))

/**
 * The first instant the zone's clock reads `wall` (a wall time as UTC ms). In a
 * spring-forward gap, where it never does, the first minute after the gap.
 */
export function wallToInstant(wall: number, zone: string): number {
  const offsets = new Set([
    offsetAt(wall - DAY, zone),
    offsetAt(wall, zone),
    offsetAt(wall + DAY, zone)
  ])
  const candidates = [...offsets].map((o) => wall - o)
  const hits = candidates.filter((t) => wallStamp(t, zone) === wall)
  if (hits.length) return Math.min(...hits)
  let t = Math.min(...candidates)
  for (let i = 0; i < 24 * 60 && wallStamp(t, zone) < wall; i++) t += MINUTE
  return t
}

/** Whether a wall time passes the rule's working hours and quiet periods. */
function allowed(minute: number, rule: WallSlotRule): boolean {
  if (rule.workingHours && !inWallWindow(minute, rule.workingHours)) return false
  return !(rule.quietPeriods ?? []).some((q) => inWallWindow(minute, q))
}

/** How far ahead to look: two weeks covers any weekday set across a DST change. */
const HORIZON_DAYS = 15

/** The rule's first slot strictly after `after`, or null when it has none. */
export function nextWallSlot(rule: WallSlotRule, after: number): number | null {
  if (!isTimeZone(rule.timezone)) return null
  const minutes = [...new Set(rule.times.map(parseWallTime))]
    .filter((m): m is number => m !== null && allowed(m, rule))
    .sort((a, b) => a - b)
  if (!minutes.length || !rule.weekdays.length) return null
  const today = wallStamp(after, rule.timezone)
  const midnight = today - mod(today, DAY)
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const day = midnight + i * DAY
    if (!rule.weekdays.includes(new Date(day).getUTCDay() as Weekday)) continue
    for (const minute of minutes) {
      const at = wallToInstant(day + minute * MINUTE, rule.timezone)
      if (at > after) return at
    }
  }
  return null
}

/**
 * A slot for the tray and panel, in this machine's zone: `08:00` today,
 * `tomorrow 08:00`, `Tue 08:00` within the week, or `27 Oct 08:00`.
 */
export function describeSlot(at: number, now = Date.now()): string {
  const when = new Date(at)
  const time = when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const startOf = (d: Date): number =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(when) - startOf(new Date(now))) / DAY)
  if (days === 0) return time
  if (days === 1) return `tomorrow ${time}`
  if (days === -1) return `yesterday ${time}`
  if (days > 1 && days < 7) {
    return `${when.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
  }
  return `${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`
}

/** How `describeSpan` reads the clock; both default to this machine's. */
export interface SpanFormat {
  timeZone?: string
  locale?: string
}

/**
 * The span a brief covers, read from its end (spec-familiar §5.10): time-only
 * on one calendar day (`9:00 AM – 3:00 PM`), `yesterday 9:00 AM – today 7:00
 * AM` across one midnight, and a day on both ends past that (`Tue 28 Oct, 9:00
 * AM – Thu 30 Oct, 7:00 AM`). Days are counted on the zone's wall clock, so a
 * DST change never shifts one.
 */
export function describeSpan(since: number, until: number, format: SpanFormat = {}): string {
  const timeZone = format.timeZone ?? systemTimeZone()
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const timeOf = new Intl.DateTimeFormat(format.locale, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit'
  })
  const dateOf = new Intl.DateTimeFormat(format.locale, {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  })
  const time = (at: number): string => clean(timeOf.format(at))
  const date = (at: number): string => {
    const p: Record<string, string> = {}
    for (const part of dateOf.formatToParts(at)) p[part.type] = part.value
    return `${p.weekday} ${p.day} ${p.month}`
  }
  const dayOf = (at: number): number => Math.floor(wallStamp(at, timeZone) / DAY)
  const days = dayOf(until) - dayOf(since)
  if (days === 0) return `${time(since)} – ${time(until)}`
  if (days === 1) return `yesterday ${time(since)} – today ${time(until)}`
  return `${date(since)}, ${time(since)} – ${date(until)}, ${time(until)}`
}

const WALL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/

/**
 * A local date and time, `YYYY-MM-DDTHH:MM`, on the zone's clock, as an
 * instant: how a deferred request's "tonight at 11" is given (P3). Null when
 * it isn't one, or the zone is unknown.
 */
export function wallDateTimeToInstant(text: string, zone: string): number | null {
  const m = WALL_DATE_TIME.exec(text.trim())
  if (!m || !isTimeZone(zone)) return null
  const [year, month, day, hour, minute] = m.slice(1, 6).map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const back = new Date(wall)
  if (back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null
  return wallToInstant(wall, zone)
}

const DAY_WORDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/**
 * A cadence in words, Monday first: `Every weekday at 08:00`, `Every day at
 * 08:00 and 17:00`, `Every Mon, Thu at 09:30`.
 */
export function describeCadence(weekdays: readonly Weekday[], times: readonly string[]): string {
  const days = [...new Set(weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  const key = [...days].sort().join('')
  const when =
    key === '0123456'
      ? 'Every day'
      : key === '12345'
        ? 'Every weekday'
        : key === '06'
          ? 'Every weekend'
          : days.length
            ? `Every ${days.map((d) => DAY_WORDS[d]).join(', ')}`
            : 'Never'
  const at = [...new Set(times)].sort()
  if (!at.length) return when
  const list = at.length === 1 ? at[0] : `${at.slice(0, -1).join(', ')} and ${at.at(-1)}`
  return `${when} at ${list}`
}

/**
 * The zone's clock at an instant, for a model working out a local date and
 * time: `Thursday 2026-10-30 14:05 (Europe/Berlin)`.
 */
export function wallClockLine(at: number, zone: string): string {
  const stamp = new Date(wallStamp(at, zone))
  const weekday = stamp.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
  return `${weekday} ${stamp.toISOString().slice(0, 16).replace('T', ' ')} (${zone})`
}
