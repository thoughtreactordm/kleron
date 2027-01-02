/**
 * Day dividers and time labels for a chat transcript. A Familiar's thread
 * runs for days and its scheduled jobs post lines into it, so without these it
 * is hard to tell what ran when.
 */

/** Messages closer together than this share one time label. */
const TIME_GAP_MS = 15 * 60 * 1000

export interface TimeMark {
  /** "Today", "Yesterday", or a date — set on the first message of each day. */
  day?: string
  /** Clock time — set when a new day starts or after a quiet gap. */
  time?: string
  /** Full date and time, for a hover title. */
  full?: string
}

function startOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Clock time of a timestamp, e.g. "9:14 AM". */
export function clockTime(when: string | number): string {
  const d = new Date(when)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** Full date and time of a timestamp, for a hover title. */
export function fullDateTime(when: string | number): string {
  const d = new Date(when)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })
}

/** "Today", "Yesterday", a weekday within the week, else a date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const d = new Date(ms)
  if (days > 1 && days < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' })
  })
}

/**
 * One mark per message, in order. `ownsTime` says a message shows its own time
 * (a job line does), so it gets a day divider but no time label.
 */
export function timeMarks<T extends { timestamp: string }>(
  messages: readonly T[],
  ownsTime: (msg: T) => boolean = () => false,
  now = Date.now(),
  gapMs = TIME_GAP_MS
): TimeMark[] {
  let prevMs: number | null = null
  return messages.map((msg) => {
    const ms = new Date(msg.timestamp).getTime()
    if (Number.isNaN(ms)) return {}
    const newDay = prevMs === null || startOfDay(ms) !== startOfDay(prevMs)
    const gap = prevMs === null || ms - prevMs >= gapMs
    prevMs = ms
    const mark: TimeMark = {}
    if (newDay) mark.day = dayLabel(ms, now)
    if ((newDay || gap) && !ownsTime(msg)) {
      mark.time = clockTime(ms)
      mark.full = fullDateTime(ms)
    }
    return mark
  })
}
