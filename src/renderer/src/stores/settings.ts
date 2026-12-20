import { defineStore } from 'pinia'
import { errorMessage } from '@shared/errorStrategy'
import { notifyError, type NotifyErrorAction } from '@renderer/utils/notifyError'
import { settingLabel } from '@renderer/composables/useSettingsFields'
import { computed, ref, toRaw } from 'vue'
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
   * Debounced writes not yet sent to main, by key. Each one keeps the value
   * from before the burst started, so a failed write can be reverted.
   */
  const pending = new Map<keyof SettingsSchema, PendingWrite>()

  /**
   * Optimistically update local state, then persist via IPC.
   * Reverts to the previous value if IPC rejects, and reports the failure
   * itself (like `useEditorPanel().openFile`), so it never rejects: callers may
   * `void` it. Resolves false when the write failed, after the toast.
   *
   * `debounceMs` is for continuous input like a colour drag or a keystroke
   * preview. The local value still changes at once, so anything reactive
   * updates live. Only the IPC write waits for the input to settle. Each write
   * makes main save settings.json synchronously and broadcast the whole
   * snapshot back, and doing that on every pointer move is what made the
   * theme editor's picker lag.
   */
  async function set<K extends keyof SettingsSchema>(
    key: K,
    value: SettingsSchema[K],
    options: SetOptions = {}
  ): Promise<boolean> {
    const plain = toPlain(value)
    const debounceMs = options.debounceMs ?? 0
    const queued = pending.get(key)
    const previous = (queued ? queued.previous : toPlain(_data.value[key])) as SettingsSchema[K]
    _data.value[key] = plain

    if (debounceMs <= 0 && !queued) {
      try {
        await window.api.settingsSet(key, plain)
        return true
      } catch (err) {
        _data.value[key] = previous
        reportSetFailure(key, err, options.errorTitle, recoveryFor(key, plain, options.errorTitle))
        return false
      }
    }

    // A plain write that lands mid-burst takes the burst over and goes now.
    if (queued) clearTimeout(queued.timer)
    return new Promise<boolean>((resolve) => {
      pending.set(key, {
        value: plain,
        previous,
        errorTitle: options.errorTitle ?? queued?.errorTitle,
        waiters: [...(queued?.waiters ?? []), resolve],
        timer: setTimeout(() => void flushKey(key), debounceMs)
      })
    })
  }

  async function flushKey(key: keyof SettingsSchema): Promise<void> {
    const entry = pending.get(key)
    if (!entry) return
    pending.delete(key)
    clearTimeout(entry.timer)
    try {
      await window.api.settingsSet(key, entry.value as never)
      for (const waiter of entry.waiters) waiter(true)
    } catch (err) {
      // Only revert if nothing newer has replaced the value since.
      if (toRaw(_data.value[key]) === entry.value) {
        _data.value[key] = entry.previous as never
      }
      reportSetFailure(
        key,
        err,
        entry.errorTitle,
        recoveryFor(key, entry.value as SettingsSchema[typeof key], entry.errorTitle)
      )
      for (const waiter of entry.waiters) waiter(false)
    }
  }

  /** Retry the failed write, or give up on it and go back to the default. */
  function recoveryFor<K extends keyof SettingsSchema>(
    key: K,
    value: SettingsSchema[K],
    errorTitle?: string
  ): NotifyErrorAction[] {
    return [
      {
        label: 'Retry',
        icon: 'i-tabler-rotate',
        // set() reports its own failure, so a failed retry toasts again.
        onClick: () => void set(key, value, { errorTitle })
      },
      { label: 'Reset to default', icon: 'i-tabler-arrow-back-up', onClick: () => reset(key) }
    ]
  }

  /** Send every debounced write now, e.g. before the window unloads. */
  function flushPending(): void {
    for (const key of [...pending.keys()]) void flushKey(key)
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
    const merged = _merge(incoming as Partial<SettingsSchema>)
    // A broadcast that arrives mid-burst predates the value still on its way.
    // Without this overlay, a drag would snap back to an older value.
    for (const [key, entry] of pending) {
      merged[key] = entry.value as never
    }
    _data.value = merged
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
    flushPending,
    _applyChanged
  }
})

interface PendingWrite {
  value: unknown
  previous: unknown
  timer: ReturnType<typeof setTimeout>
  errorTitle?: string
  waiters: ((saved: boolean) => void)[]
}

export interface SetOptions {
  /** Wait this long for input to settle before the IPC write. */
  debounceMs?: number
  /** The failure toast's title, when the caller can say more than the setting's name. */
  errorTitle?: string
}

function reportSetFailure(
  key: keyof SettingsSchema,
  error: unknown,
  title: string | undefined,
  actions: NotifyErrorAction[]
): void {
  notifyError({
    title: title ?? `Couldn't save ${settingLabel(key)}`,
    error,
    description: `${errorMessage(error)}. The previous value is back. Try again, or check settings.json is writable.`,
    actions
  })
}

/**
 * Deeply unwrap Vue reactive proxies into plain objects/arrays before sending
 * a setting across Electron's structured-clone IPC boundary.
 */
function toPlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  const raw = toRaw(value)
  if (Array.isArray(raw)) {
    return raw.map((item) => toPlain(item)) as unknown as T
  }
  const proto = Object.getPrototypeOf(raw)
  if (proto === Object.prototype || proto === null) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = toPlain(v)
    }
    return out as T
  }
  return raw
}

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

/**
 * Resolve the settings.json path up front, rather than waiting for the settings
 * panel to open the file. Opening settings.json from the file explorer has to
 * light up the schema too, and that path never touches the settings panel.
 */
export async function initSettingsFilePath(): Promise<void> {
  try {
    setSettingsFilePath(await window.api.settingsGetFilePath())
  } catch (error) {
    console.warn('[settings-json] could not resolve settings.json path', error)
  }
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
  // A debounced write still waiting when the window closes would be lost.
  window.addEventListener('beforeunload', () => useSettingsStore().flushPending())
  return _unsubscribe
}
