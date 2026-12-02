// ---------------------------------------------------------------------------
// Wellbeing Feature — shared types and constants
// ---------------------------------------------------------------------------

export type PresetTimerId = 'hydration' | 'posture' | 'getUp' | 'extremeUsage'

export type AlertColor = 'info' | 'success' | 'warning' | 'error' | 'neutral'

export interface DynamicTimerConfig {
  id: string
  name: string
  message: string
  color: AlertColor
  intervalMinutes: number
  brutalMode: boolean
  enabled: boolean
}

export interface WellbeingStats {
  hydrationCount: number
  postureChecks: number
  getUpsDismissed: number
  brutalTriggers: number
  firstSessionToday: string | null
  activeMinutesToday: number
}

export const EMPTY_STATS: WellbeingStats = {
  hydrationCount: 0,
  postureChecks: 0,
  getUpsDismissed: 0,
  brutalTriggers: 0,
  firstSessionToday: null,
  activeMinutesToday: 0
}

export interface PresetTimerMeta {
  id: PresetTimerId
  label: string
  icon: string
  defaultMessage: string
  toastColor: AlertColor
  /** Toast duration in ms. 0 = permanent (must dismiss manually). */
  toastDuration: number
  /** Whether the toast can be closed via the X button. */
  closeable: boolean
}

export const PRESET_TIMERS: Record<PresetTimerId, PresetTimerMeta> = {
  hydration: {
    id: 'hydration',
    label: 'Hydration Reminder',
    icon: 'i-lucide-droplets',
    defaultMessage: 'Time to hydrate! Take a few sips of water.',
    toastColor: 'info',
    toastDuration: 15000,
    closeable: true
  },
  posture: {
    id: 'posture',
    label: 'Posture Check',
    icon: 'i-lucide-bone',
    defaultMessage: 'Straighten up! Roll your shoulders and stretch your neck.',
    toastColor: 'info',
    toastDuration: 15000,
    closeable: true
  },
  getUp: {
    id: 'getUp',
    label: 'Get Up Timer',
    icon: 'i-lucide-footprints',
    defaultMessage: 'Time to get up! Take a walk, grab a snack, or just stretch.',
    toastColor: 'warning',
    toastDuration: 0,
    closeable: false
  },
  extremeUsage: {
    id: 'extremeUsage',
    label: 'Extreme Usage Alert',
    icon: 'i-lucide-heart-pulse',
    defaultMessage: 'You have been working for a long time today. Consider taking a real break.',
    toastColor: 'error',
    toastDuration: 0,
    closeable: true
  }
}

export const MAX_DYNAMIC_TIMERS = 5

/** Bounds of a custom timer's interval, in minutes. */
export const DYNAMIC_TIMER_INTERVAL = { min: 1, max: 480, step: 1 } as const

export const ALERT_COLORS: readonly AlertColor[] = [
  'info',
  'success',
  'warning',
  'error',
  'neutral'
]
