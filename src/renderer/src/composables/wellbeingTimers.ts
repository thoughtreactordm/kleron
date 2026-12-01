import type { AlertColor, DynamicTimerConfig, PresetTimerId } from '@shared/wellbeing'

/** One row of Settings → Wellbeing → Timers: a built-in timer or a custom one (WB1). */
export interface TimerRow {
  id: string
  builtIn: boolean
  name: string
  enabled: boolean
  locks: boolean
  summary: string
  color?: AlertColor
}

/** Minutes as "45 min", "2 h" or "1 h 30 min". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} min`
  return m ? `${h} h ${m} min` : `${h} h`
}

/** The row summary (WB2): "every 45 min", or "after 8 h today" for extreme usage. */
export function timerSummary(id: PresetTimerId | string, value: number): string {
  return id === 'extremeUsage' ? `after ${value} h today` : `every ${formatMinutes(value)}`
}

/** The dot colour for a custom timer's alert colour. */
export const ALERT_DOT_CLASS: Record<AlertColor, string> = {
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
  neutral: 'bg-inverted/60'
}

/** `timers` with `timer` put back at `index`, keeping the record's insertion order (SC4 Undo). */
export function insertTimerAt(
  timers: Record<string, DynamicTimerConfig>,
  timer: DynamicTimerConfig,
  index: number
): Record<string, DynamicTimerConfig> {
  const entries = Object.entries(timers).filter(([id]) => id !== timer.id)
  entries.splice(Math.min(Math.max(index, 0), entries.length), 0, [timer.id, timer])
  return Object.fromEntries(entries)
}
