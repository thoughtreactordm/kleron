import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useSettingsStore } from './settings'
import { isPopoutWindow } from '@renderer/utils/popout'
import {
  EMPTY_STATS,
  PRESET_TIMERS,
  type DynamicTimerConfig,
  type PresetTimerId,
  type WellbeingStats
} from '@shared/wellbeing'

const STORE_KEY = 'wellbeing_stats'
const PERSIST_DEBOUNCE_MS = 3000

// Module-level timer state — lives outside Pinia to avoid reactivity overhead
const timerHandles = new Map<string, ReturnType<typeof setInterval>>()
let tickHandle: ReturnType<typeof setInterval> | null = null
let heartbeatHandle: ReturnType<typeof setInterval> | null = null
let persistTimer: ReturnType<typeof setTimeout> | null = null
let extremeUsageFiredToday = false
let watchersInstalled = false

const PRESET_IDS: PresetTimerId[] = ['hydration', 'posture', 'getUp', 'extremeUsage']

function isPresetId(id: string): id is PresetTimerId {
  return PRESET_IDS.includes(id as PresetTimerId)
}

export const useWellbeingStore = defineStore('wellbeing', () => {
  const stats = ref<WellbeingStats>({ ...EMPTY_STATS })
  const brutalActive = ref(false)
  const brutalSource = ref('')
  const brutalMessage = ref('')
  const activeTimerTicks = ref<Record<string, number>>({})

  const isEnabled = computed<boolean>(() => {
    const settings = useSettingsStore()
    return settings.get('wellbeing.enabled')
  })

  const activeTimerCount = computed<number>(() => Object.keys(activeTimerTicks.value).length)

  function resetOnNewDay(): void {
    const today = new Date().toDateString()
    if (stats.value.firstSessionToday) {
      const storedDay = new Date(stats.value.firstSessionToday).toDateString()
      if (storedDay !== today) {
        stats.value.hydrationCount = 0
        stats.value.postureChecks = 0
        stats.value.getUpsDismissed = 0
        stats.value.brutalTriggers = 0
        stats.value.activeMinutesToday = 0
        stats.value.firstSessionToday = new Date().toISOString()
        extremeUsageFiredToday = false
        schedulePersist()
      }
    } else {
      stats.value.firstSessionToday = new Date().toISOString()
      schedulePersist()
    }
  }

  async function hydrate(): Promise<void> {
    const raw = await window.api.storeGet(STORE_KEY)
    if (raw && typeof raw === 'object') {
      stats.value = { ...EMPTY_STATS, ...(raw as Partial<WellbeingStats>) }
    } else {
      stats.value = { ...EMPTY_STATS }
    }

    resetOnNewDay()

    if (isEnabled.value) {
      startAllTimers()
    }

    if (!watchersInstalled) {
      installWatchers()
      watchersInstalled = true
    }
  }

  function installWatchers(): void {
    const settings = useSettingsStore()

    watch(
      () => settings.get('wellbeing.enabled'),
      (enabled) => {
        if (enabled) {
          startAllTimers()
        } else {
          stopAllTimers()
        }
      }
    )

    for (const id of ['hydration', 'posture', 'getUp'] as const) {
      watch(
        () => settings.get(`wellbeing.${id}.enabled`),
        (enabled) => {
          if (!settings.get('wellbeing.enabled')) return
          if (enabled) {
            startTimer(id)
          } else {
            stopTimer(id)
          }
        }
      )

      watch(
        () => settings.get(`wellbeing.${id}.intervalMinutes`),
        () => {
          if (!settings.get('wellbeing.enabled')) return
          if (!settings.get(`wellbeing.${id}.enabled`)) return
          stopTimer(id)
          startTimer(id)
        }
      )
    }

    watch(
      () => settings.get('wellbeing.extremeUsage.enabled'),
      () => {
        // Extreme usage is driven by the heartbeat, not its own interval timer.
        // No start/stop needed — the heartbeat checks the flag each tick.
      }
    )

    watch(
      () => settings.get('wellbeing.dynamicTimers'),
      (next, prev) => {
        if (!settings.get('wellbeing.enabled')) return
        const nextRecord = next as Record<string, DynamicTimerConfig>
        const prevRecord = (prev ?? {}) as Record<string, DynamicTimerConfig>

        const nextIds = new Set(Object.keys(nextRecord))
        const prevIds = new Set(Object.keys(prevRecord))

        for (const id of prevIds) {
          if (!nextIds.has(id)) {
            stopTimer(id)
          }
        }

        for (const id of nextIds) {
          const cfg = nextRecord[id]
          const oldCfg = prevRecord[id]
          if (!oldCfg) {
            if (cfg.enabled) startTimer(id)
          } else if (
            cfg.enabled !== oldCfg.enabled ||
            cfg.intervalMinutes !== oldCfg.intervalMinutes
          ) {
            stopTimer(id)
            if (cfg.enabled) startTimer(id)
          }
        }
      },
      { deep: true }
    )
  }

  function startAllTimers(): void {
    const settings = useSettingsStore()

    for (const id of ['hydration', 'posture', 'getUp'] as const) {
      if (settings.get(`wellbeing.${id}.enabled`)) {
        startTimer(id)
      }
    }

    const dynamicTimers = settings.get('wellbeing.dynamicTimers')
    for (const [id, cfg] of Object.entries(dynamicTimers)) {
      if (cfg.enabled) {
        startTimer(id)
      }
    }

    if (!tickHandle) {
      tickHandle = setInterval(() => {
        for (const id of timerHandles.keys()) {
          if (activeTimerTicks.value[id] !== undefined && activeTimerTicks.value[id] > 0) {
            activeTimerTicks.value[id]--
          }
        }
      }, 1000)
    }

    if (!heartbeatHandle) {
      heartbeatHandle = setInterval(() => {
        resetOnNewDay()
        stats.value.activeMinutesToday++
        schedulePersist()

        const s = useSettingsStore()
        if (
          s.get('wellbeing.extremeUsage.enabled') &&
          !extremeUsageFiredToday &&
          stats.value.activeMinutesToday >= s.get('wellbeing.extremeUsage.maxHours') * 60
        ) {
          extremeUsageFiredToday = true
          fireAlert('extremeUsage')
        }
      }, 60_000)
    }
  }

  function stopAllTimers(): void {
    for (const id of [...timerHandles.keys()]) {
      stopTimer(id)
    }

    if (tickHandle) {
      clearInterval(tickHandle)
      tickHandle = null
    }

    if (heartbeatHandle) {
      clearInterval(heartbeatHandle)
      heartbeatHandle = null
    }
  }

  function startTimer(id: string): void {
    if (timerHandles.has(id)) {
      stopTimer(id)
    }

    const settings = useSettingsStore()
    let intervalMs: number

    if (isPresetId(id) && id !== 'extremeUsage') {
      const minutes = settings.get(`wellbeing.${id}.intervalMinutes`)
      intervalMs = minutes * 60 * 1000
    } else if (!isPresetId(id)) {
      const dynamicTimers = settings.get('wellbeing.dynamicTimers')
      const cfg = dynamicTimers[id]
      if (!cfg) return
      intervalMs = cfg.intervalMinutes * 60 * 1000
    } else {
      return
    }

    activeTimerTicks.value[id] = Math.round(intervalMs / 1000)

    const handle = setInterval(() => {
      fireAlert(id)
      activeTimerTicks.value[id] = Math.round(intervalMs / 1000)
    }, intervalMs)

    timerHandles.set(id, handle)
  }

  function stopTimer(id: string): void {
    const handle = timerHandles.get(id)
    if (handle) {
      clearInterval(handle)
      timerHandles.delete(id)
    }
    delete activeTimerTicks.value[id]
  }

  // A pop-out runs the timers only to show its countdowns: the main window alerts and saves.
  function fireAlert(id: string): void {
    if (isPopoutWindow()) return
    const settings = useSettingsStore()
    const toast = useToast()

    let brutalMode = false
    let message = ''
    let name = ''

    if (isPresetId(id)) {
      const meta = PRESET_TIMERS[id]
      message = meta.defaultMessage
      name = meta.label

      if (id === 'extremeUsage') {
        brutalMode = settings.get('wellbeing.extremeUsage.brutalMode')
      } else {
        brutalMode = settings.get(`wellbeing.${id}.brutalMode`)
      }
    } else {
      const dynamicTimers = settings.get('wellbeing.dynamicTimers')
      const cfg = dynamicTimers[id]
      if (!cfg) return
      brutalMode = cfg.brutalMode
      message = cfg.message
      name = cfg.name
    }

    if (brutalMode) {
      brutalActive.value = true
      brutalSource.value = name
      brutalMessage.value = message
      stats.value.brutalTriggers++
      schedulePersist()
      return
    }

    // The toast below stays for when you're looking; main adds an OS notification only while
    // Kleron isn't focused. No fallback toast: this one already shows.
    window.api.notify({
      type: 'wellbeing',
      title: name,
      body: message,
      push: { title: 'Wellbeing reminder', message: name },
      fallbackToast: false
    })

    if (isPresetId(id)) {
      const meta = PRESET_TIMERS[id]

      switch (id) {
        case 'hydration':
          toast.add({
            color: 'info',
            icon: meta.icon,
            title: meta.label,
            description: meta.defaultMessage,
            duration: meta.toastDuration,
            actions: [
              {
                label: 'Hydrated!',
                color: 'success' as const,
                onClick: () => incrementHydration()
              }
            ]
          })
          break

        case 'posture':
          toast.add({
            color: 'info',
            icon: meta.icon,
            title: meta.label,
            description: meta.defaultMessage,
            duration: meta.toastDuration
          })
          stats.value.postureChecks++
          schedulePersist()
          break

        case 'getUp':
          toast.add({
            color: 'warning',
            icon: meta.icon,
            title: 'Get Up!',
            description: meta.defaultMessage,
            duration: 0,
            close: false,
            actions: [
              {
                label: "I'm back",
                onClick: () => dismissGetUp()
              }
            ]
          })
          break

        case 'extremeUsage':
          // A sticky wellbeing alert, not a failure: stays off notifyError.
          toast.add({
            color: 'error',
            icon: meta.icon,
            title: 'Extreme Usage',
            description: meta.defaultMessage,
            duration: 0
          })
          break
      }
    } else {
      const cfg = settings.get('wellbeing.dynamicTimers')[id]
      if (cfg) showTimerToast(cfg)
    }
  }

  function showTimerToast(cfg: DynamicTimerConfig): void {
    useToast().add({
      color: cfg.color,
      icon: 'i-tabler-stopwatch',
      title: cfg.name,
      description: cfg.message,
      duration: 15000
    })
  }

  /** Settings' "Preview reminder": the custom timer's real toast, without counting it. */
  function previewTimer(id: string): void {
    const cfg = useSettingsStore().get('wellbeing.dynamicTimers')[id]
    if (cfg) showTimerToast(cfg)
  }

  function acknowledgeBrutal(): void {
    brutalActive.value = false
    brutalSource.value = ''
    brutalMessage.value = ''
  }

  function incrementHydration(): void {
    stats.value.hydrationCount++
    schedulePersist()
  }

  function dismissGetUp(): void {
    stats.value.getUpsDismissed++
    schedulePersist()
  }

  function schedulePersist(): void {
    if (isPopoutWindow()) return
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      persistStats()
    }, PERSIST_DEBOUNCE_MS)
  }

  async function persistStats(): Promise<void> {
    try {
      await window.api.storeSet(STORE_KEY, { ...stats.value })
    } catch {
      // Persistence failure is non-fatal
    }
  }

  function flushPersist(): void {
    if (isPopoutWindow()) return
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    try {
      window.api.storeSetSync(STORE_KEY, { ...stats.value })
    } catch {
      // Best-effort
    }
  }

  function dispose(): void {
    stopAllTimers()
    flushPersist()
  }

  return {
    stats,
    brutalActive,
    brutalSource,
    brutalMessage,
    activeTimerTicks,
    isEnabled,
    activeTimerCount,
    hydrate,
    installWatchers,
    startAllTimers,
    stopAllTimers,
    startTimer,
    stopTimer,
    fireAlert,
    previewTimer,
    acknowledgeBrutal,
    incrementHydration,
    dismissGetUp,
    schedulePersist,
    persistStats,
    flushPersist,
    dispose
  }
})
