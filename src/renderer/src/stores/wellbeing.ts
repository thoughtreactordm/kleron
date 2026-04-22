import { defineStore } from 'pinia'
import { watch } from 'vue'
import { useSettingsStore } from './settings'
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

export const useWellbeingStore = defineStore('wellbeing', {
  state: () => ({
    stats: { ...EMPTY_STATS } as WellbeingStats,
    brutalActive: false,
    brutalSource: '',
    brutalMessage: '',
    activeTimerTicks: {} as Record<string, number>
  }),

  getters: {
    isEnabled(): boolean {
      const settings = useSettingsStore()
      return settings.get('wellbeing.enabled')
    },

    activeTimerCount(): number {
      return timerHandles.size
    }
  },

  actions: {
    async hydrate(): Promise<void> {
      const raw = await window.api.storeGet(STORE_KEY)
      if (raw && typeof raw === 'object') {
        this.stats = { ...EMPTY_STATS, ...(raw as Partial<WellbeingStats>) }
      } else {
        this.stats = { ...EMPTY_STATS }
      }

      const today = new Date().toDateString()
      if (this.stats.firstSessionToday) {
        const storedDay = new Date(this.stats.firstSessionToday).toDateString()
        if (storedDay !== today) {
          this.stats.hydrationCount = 0
          this.stats.postureChecks = 0
          this.stats.getUpsDismissed = 0
          this.stats.brutalTriggers = 0
          this.stats.activeMinutesToday = 0
          this.stats.firstSessionToday = new Date().toISOString()
          extremeUsageFiredToday = false
          this.schedulePersist()
        }
      } else {
        this.stats.firstSessionToday = new Date().toISOString()
        this.schedulePersist()
      }

      if (this.isEnabled) {
        this.startAllTimers()
      }

      if (!watchersInstalled) {
        this.installWatchers()
        watchersInstalled = true
      }
    },

    installWatchers(): void {
      const settings = useSettingsStore()

      watch(
        () => settings.get('wellbeing.enabled'),
        (enabled) => {
          if (enabled) {
            this.startAllTimers()
          } else {
            this.stopAllTimers()
          }
        }
      )

      for (const id of ['hydration', 'posture', 'getUp'] as const) {
        watch(
          () => settings.get(`wellbeing.${id}.enabled`),
          (enabled) => {
            if (!settings.get('wellbeing.enabled')) return
            if (enabled) {
              this.startTimer(id)
            } else {
              this.stopTimer(id)
            }
          }
        )

        watch(
          () => settings.get(`wellbeing.${id}.intervalMinutes`),
          () => {
            if (!settings.get('wellbeing.enabled')) return
            if (!settings.get(`wellbeing.${id}.enabled`)) return
            this.stopTimer(id)
            this.startTimer(id)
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
              this.stopTimer(id)
            }
          }

          for (const id of nextIds) {
            const cfg = nextRecord[id]
            const oldCfg = prevRecord[id]
            if (!oldCfg) {
              if (cfg.enabled) this.startTimer(id)
            } else if (
              cfg.enabled !== oldCfg.enabled ||
              cfg.intervalMinutes !== oldCfg.intervalMinutes
            ) {
              this.stopTimer(id)
              if (cfg.enabled) this.startTimer(id)
            }
          }
        },
        { deep: true }
      )
    },

    startAllTimers(): void {
      const settings = useSettingsStore()

      for (const id of ['hydration', 'posture', 'getUp'] as const) {
        if (settings.get(`wellbeing.${id}.enabled`)) {
          this.startTimer(id)
        }
      }

      const dynamicTimers = settings.get('wellbeing.dynamicTimers')
      for (const [id, cfg] of Object.entries(dynamicTimers)) {
        if (cfg.enabled) {
          this.startTimer(id)
        }
      }

      if (!tickHandle) {
        tickHandle = setInterval(() => {
          for (const id of timerHandles.keys()) {
            if (this.activeTimerTicks[id] !== undefined && this.activeTimerTicks[id] > 0) {
              this.activeTimerTicks[id]--
            }
          }
        }, 1000)
      }

      if (!heartbeatHandle) {
        heartbeatHandle = setInterval(() => {
          this.stats.activeMinutesToday++
          this.schedulePersist()

          const settings = useSettingsStore()
          if (
            settings.get('wellbeing.extremeUsage.enabled') &&
            !extremeUsageFiredToday &&
            this.stats.activeMinutesToday >= settings.get('wellbeing.extremeUsage.maxHours') * 60
          ) {
            extremeUsageFiredToday = true
            this.fireAlert('extremeUsage')
          }
        }, 60_000)
      }
    },

    stopAllTimers(): void {
      for (const id of [...timerHandles.keys()]) {
        this.stopTimer(id)
      }

      if (tickHandle) {
        clearInterval(tickHandle)
        tickHandle = null
      }

      if (heartbeatHandle) {
        clearInterval(heartbeatHandle)
        heartbeatHandle = null
      }
    },

    startTimer(id: string): void {
      if (timerHandles.has(id)) {
        this.stopTimer(id)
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
        // extremeUsage is driven by the heartbeat, not its own interval
        return
      }

      this.activeTimerTicks[id] = Math.round(intervalMs / 1000)

      const handle = setInterval(() => {
        this.fireAlert(id)
        this.activeTimerTicks[id] = Math.round(intervalMs / 1000)
      }, intervalMs)

      timerHandles.set(id, handle)
    },

    stopTimer(id: string): void {
      const handle = timerHandles.get(id)
      if (handle) {
        clearInterval(handle)
        timerHandles.delete(id)
      }
      delete this.activeTimerTicks[id]
    },

    fireAlert(id: string): void {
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
        this.brutalActive = true
        this.brutalSource = name
        this.brutalMessage = message
        this.stats.brutalTriggers++
        this.schedulePersist()
        return
      }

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
                  onClick: () => this.incrementHydration()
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
            this.stats.postureChecks++
            this.schedulePersist()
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
                  onClick: () => this.dismissGetUp()
                }
              ]
            })
            break

          case 'extremeUsage':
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
        const dynamicTimers = settings.get('wellbeing.dynamicTimers')
        const cfg = dynamicTimers[id]
        if (!cfg) return

        toast.add({
          color: cfg.color,
          icon: 'i-lucide-timer',
          title: cfg.name,
          description: cfg.message,
          duration: 15000
        })
      }
    },

    acknowledgeBrutal(): void {
      this.brutalActive = false
      this.brutalSource = ''
      this.brutalMessage = ''
    },

    incrementHydration(): void {
      this.stats.hydrationCount++
      this.schedulePersist()
    },

    dismissGetUp(): void {
      this.stats.getUpsDismissed++
      this.schedulePersist()
    },

    schedulePersist(): void {
      if (persistTimer) clearTimeout(persistTimer)
      persistTimer = setTimeout(() => {
        persistTimer = null
        this.persistStats()
      }, PERSIST_DEBOUNCE_MS)
    },

    async persistStats(): Promise<void> {
      try {
        await window.api.storeSet(STORE_KEY, { ...this.stats })
      } catch {
        // Persistence failure is non-fatal
      }
    },

    flushPersist(): void {
      if (persistTimer) {
        clearTimeout(persistTimer)
        persistTimer = null
      }
      try {
        window.api.storeSetSync(STORE_KEY, { ...this.stats })
      } catch {
        // Best-effort
      }
    },

    dispose(): void {
      this.stopAllTimers()
      this.flushPersist()
    }
  }
})
