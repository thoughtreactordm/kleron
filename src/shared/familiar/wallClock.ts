// Wall-clock schedule math: slots are local wall times plus an IANA zone, worked out with Intl and
// no date library. A wall time a spring-forward gap skips fires at the next valid minute; one a
// fall-back repeats fires once, at its first occurrence.

/** 0 = Sunday … 6 = Saturday, as `Date#getDay`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export interface WallSlotRule {
  timezone: string
  weekdays: readonly Weekday[]
  /** `HH:MM`, 24h. */
  times: readonly string[]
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

/** How far ahead to look: two weeks covers any weekday set across a DST change. */
const HORIZON_DAYS = 15

/** The rule's first slot strictly after `after`, or null when it has none. */
export function nextWallSlot(rule: WallSlotRule, after: number): number | null {
  if (!isTimeZone(rule.timezone)) return null
  const minutes = [...new Set(rule.times.map(parseWallTime))]
    .filter((m): m is number => m !== null)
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
