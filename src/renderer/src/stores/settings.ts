import { defineStore } from 'pinia'
import { ref } from 'vue'
import { SETTINGS_DEFAULTS, type SettingsSchema } from '@shared/settings/schema'

// ── Store ──────────────────────────────────────────────────────────────────

export const useSettingsStore = defineStore('settings', () => {
  const _data = ref<SettingsSchema>({ ...SETTINGS_DEFAULTS })

  /** Hydrate the store from main process on app init. */
  async function hydrate(): Promise<void> {
    const all = await window.api.settingsGetAll()
    _data.value = { ...SETTINGS_DEFAULTS, ...(all as Partial<SettingsSchema>) }
  }

  /** Type-safe getter — returns the resolved value for a key. */
  function get<K extends keyof SettingsSchema>(key: K): SettingsSchema[K] {
    return _data.value[key]
  }

  /**
   * Optimistically update local state, then persist via IPC.
   * Reverts to the previous value if IPC rejects.
   */
  async function set<K extends keyof SettingsSchema>(
    key: K,
    value: SettingsSchema[K]
  ): Promise<void> {
    const previous = _data.value[key]
    _data.value[key] = value
    try {
      await window.api.settingsSet(key, value)
    } catch (err) {
      _data.value[key] = previous
      throw err
    }
  }

  /** Reset a key to its default value. */
  async function reset<K extends keyof SettingsSchema>(key: K): Promise<void> {
    await window.api.settingsReset(key)
    _data.value[key] = SETTINGS_DEFAULTS[key]
  }

  /** Apply a full settings snapshot from a settings:changed IPC event. */
  function _applyChanged(incoming: Record<string, unknown>): void {
    _data.value = { ...SETTINGS_DEFAULTS, ...(incoming as Partial<SettingsSchema>) }
  }

  return {
    _data,
    hydrate,
    get,
    set,
    reset,
    _applyChanged
  }
})

// ── Settings file path ─────────────────────────────────────────────────────
// Resolved at startup (and again when the settings panel opens the file) so
// CodeTab can detect it and use the settings-specific save path instead of the
// project-guarded fsWriteFile — and so an editor tab on it gets JSON-schema
// completion, hover and lint from `codemirror/settingsJson`.

export let settingsFilePath: string | null = null

export function setSettingsFilePath(path: string): void {
  settingsFilePath = path
}

/** Read the resolved path. Prefer this over importing the mutable binding. */
export function getSettingsFilePath(): string | null {
  return settingsFilePath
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
