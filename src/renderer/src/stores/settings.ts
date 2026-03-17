import { defineStore } from 'pinia'
import { SETTINGS_DEFAULTS, type SettingsSchema } from '@shared/settings/schema'

// ── Types ──────────────────────────────────────────────────────────────────

type SettingsState = {
  _data: SettingsSchema
}

// ── Store ──────────────────────────────────────────────────────────────────

export const useSettingsStore = defineStore('settings', {
  state: (): SettingsState => ({
    _data: { ...SETTINGS_DEFAULTS }
  }),

  actions: {
    /** Hydrate the store from main process on app init. */
    async hydrate(): Promise<void> {
      const all = await window.api.settingsGetAll()
      this.$patch({ _data: { ...SETTINGS_DEFAULTS, ...(all as Partial<SettingsSchema>) } })
    },

    /** Type-safe getter — returns the resolved value for a key. */
    get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K] {
      return this._data[key]
    },

    /**
     * Optimistically update local state, then persist via IPC.
     * Reverts to the previous value if IPC rejects.
     */
    async set<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
      const previous = this._data[key]
      this._data[key] = value
      try {
        await window.api.settingsSet(key, value)
      } catch (err) {
        this._data[key] = previous
        throw err
      }
    },

    /** Reset a key to its default value. */
    async reset<K extends keyof SettingsSchema>(key: K): Promise<void> {
      await window.api.settingsReset(key)
      this._data[key] = SETTINGS_DEFAULTS[key]
    },

    /** Apply a full settings snapshot from a settings:changed IPC event. */
    _applyChanged(incoming: Record<string, unknown>): void {
      this.$patch({ _data: { ...SETTINGS_DEFAULTS, ...(incoming as Partial<SettingsSchema>) } })
    }
  }
})

// ── Settings file path ─────────────────────────────────────────────────────
// Set when the file is opened for editing so CodeTab can detect it and use
// the settings-specific save path instead of the project-guarded fsWriteFile.

export let settingsFilePath: string | null = null

export function setSettingsFilePath(path: string): void {
  settingsFilePath = path
}

// ── IPC listener bootstrap ─────────────────────────────────────────────────
// Called once in App.vue after the store is created so the store stays in
// sync with external edits (file watch, other windows, etc.).

let _unsubscribe: (() => void) | null = null

export function initSettingsListener(): () => void {
  if (_unsubscribe) return _unsubscribe
  _unsubscribe = window.api.onSettingsChanged((settings) => {
    // Access the store instance lazily — it is guaranteed to exist by the
    // time the first IPC event fires.
    const store = useSettingsStore()
    store._applyChanged(settings)
  })
  return _unsubscribe
}
