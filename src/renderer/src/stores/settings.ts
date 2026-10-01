import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  MODE_SETTING_KEYS,
  SETTINGS_DEFAULTS,
  parseExperienceMode,
  resolveDefault,
  resolveModeDefaults,
  type ExperienceMode,
  type SettingsSchema
} from '@shared/settings/schema'

// ── Store ──────────────────────────────────────────────────────────────────

export const useSettingsStore = defineStore('settings', () => {
  const _data = ref<SettingsSchema>({ ...SETTINGS_DEFAULTS })
  /** Keys the user set explicitly (WS24) — everything else is a mode or base default. */
  const overrideKeys = ref<ReadonlySet<keyof SettingsSchema>>(new Set())

  /** The active experience mode, `'unset'` until the onboarding gate picks one. */
  const mode = computed(() => parseExperienceMode(_data.value['experience.mode']))

  /** Overrides on mode-governed keys — the user's divergences from their mode (WS24-6). */
  const customizedKeys = computed(
    () => new Set([...overrideKeys.value].filter((key) => MODE_SETTING_KEYS.has(key)))
  )

  /** Merge a snapshot from main over the defaults of the mode it carries. */
  function _merge(incoming: Partial<SettingsSchema>): SettingsSchema {
    return {
      ...SETTINGS_DEFAULTS,
      ...resolveModeDefaults(parseExperienceMode(incoming['experience.mode'])),
      ...incoming
    }
  }

  /** Hydrate the store from main process on app init. */
  async function hydrate(): Promise<void> {
    const [all, keys] = await Promise.all([
      window.api.settingsGetAll(),
      window.api.settingsGetOverrideKeys()
    ])
    _data.value = _merge(all as Partial<SettingsSchema>)
    overrideKeys.value = new Set(keys as (keyof SettingsSchema)[])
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

  /** Reset a key to the active mode's default. */
  async function reset<K extends keyof SettingsSchema>(key: K): Promise<void> {
    await window.api.settingsReset(key)
    _data.value[key] = resolveDefault(key, mode.value)
  }

  /**
   * Switch experience mode. Customizations are kept unless `resetCustomizations`.
   * State arrives with the settings:changed broadcast.
   */
  async function switchMode(next: ExperienceMode, resetCustomizations = false): Promise<void> {
    await window.api.settingsSwitchMode(next, resetCustomizations)
  }

  /** Apply a full settings snapshot from a settings:changed IPC event. */
  function _applyChanged(incoming: Record<string, unknown>, keys?: string[]): void {
    _data.value = _merge(incoming as Partial<SettingsSchema>)
    if (keys) overrideKeys.value = new Set(keys as (keyof SettingsSchema)[])
  }

  return {
    _data,
    mode,
    overrideKeys,
    customizedKeys,
    hydrate,
    get,
    set,
    reset,
    switchMode,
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
  _unsubscribe = window.api.onSettingsChanged((settings, overrideKeys) => {
    // Access the store instance lazily — it is guaranteed to exist by the
    // time the first IPC event fires.
    const store = useSettingsStore()
    store._applyChanged(settings, overrideKeys)
  })
  return _unsubscribe
}
