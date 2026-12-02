import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import {
  DEFAULT_PREVIEW_CONFIG_ID,
  type PreviewBuildConfig,
  type ProjectPreviewConfig
} from '@shared/previewConfig'
import { resolvePreviewRoot } from '../composables/usePreviewRoot'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'

const DEFAULT_STATE: ProjectPreviewConfig = {
  configs: [{ id: DEFAULT_PREVIEW_CONFIG_ID, name: 'Dev Server', command: 'npm run dev' }],
  activeId: DEFAULT_PREVIEW_CONFIG_ID
}

/** `base`, or `base 2`, `base 3`… when a config already has that name. */
function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base} ${n}`)) n++
  return `${base} ${n}`
}

export type PreviewConfigPatch = Partial<Omit<PreviewBuildConfig, 'id'>>

export const usePreviewConfigStore = defineStore('previewConfig', () => {
  const configs = ref<PreviewBuildConfig[]>([...DEFAULT_STATE.configs])
  /** Id of the config Preview runs (WS45-5 PV3): a rename keeps it active. */
  const activeId = ref(DEFAULT_STATE.activeId)
  const hasProject = ref(false)
  /** A hydrate is in flight, so `hasProject` isn't known yet (Settings shows a skeleton). */
  const loading = ref(false)
  /** The user saved a config for this folder; false while it runs on detection-seeded defaults. */
  const saved = ref(false)
  /**
   * The folder these configs belong to — the active repo (WS19 multi-root), so
   * each workspace folder keeps its own build configs. All writes and the
   * `changed` filter key on this, and it re-hydrates when the Picker switches
   * folders (see the watcher below).
   */
  const targetPath = ref<string | null>(null)

  const activeConfigObj = computed(
    () => configs.value.find((c) => c.id === activeId.value) ?? configs.value[0] ?? null
  )

  function reset(): void {
    configs.value = [...DEFAULT_STATE.configs]
    activeId.value = DEFAULT_STATE.activeId
    hasProject.value = false
    saved.value = false
  }

  async function hydrate(): Promise<void> {
    const path = resolvePreviewRoot()
    targetPath.value = path
    if (!path) {
      reset()
      loading.value = false
      return
    }
    loading.value = true
    try {
      const data = await window.api.previewConfigGet(path)
      // A folder switch mid-flight — a newer hydrate has moved on; drop this.
      if (targetPath.value !== path) return
      configs.value = data.configs
      activeId.value = data.activeId
      hasProject.value = true
      saved.value = data.saved
    } catch {
      if (targetPath.value === path) reset()
    } finally {
      if (targetPath.value === path) loading.value = false
    }
  }

  // Follow the active repo like the terminal does: re-hydrate whenever the
  // resolved preview root changes (Picker switch, project open, or a flip of the
  // `preview.defaultCwd` setting).
  watch(
    () => resolvePreviewRoot(),
    (next) => {
      if (next !== targetPath.value) void hydrate()
    }
  )

  const names = (): string[] => configs.value.map((c) => c.name)

  /** Appends a config and returns its id, so Settings can expand it (SC5). */
  async function addConfig(): Promise<string> {
    const config = { id: crypto.randomUUID(), name: uniqueName('New config', names()), command: '' }
    await persistConfigs([...configs.value, config])
    return config.id
  }

  /** Inserts a copy below the original and returns its id. */
  async function duplicateConfig(id: string): Promise<string | null> {
    const index = configs.value.findIndex((c) => c.id === id)
    if (index < 0) return null
    const source = configs.value[index]
    const copy: PreviewBuildConfig = {
      ...JSON.parse(JSON.stringify(source)),
      id: crypto.randomUUID(),
      name: uniqueName(`${source.name} copy`, names())
    }
    const updated = [...configs.value]
    updated.splice(index + 1, 0, copy)
    await persistConfigs(updated)
    return copy.id
  }

  /** Removes a config (never the last one) and returns what Undo needs to restore it (SC4). */
  async function removeConfig(
    id: string
  ): Promise<{ config: PreviewBuildConfig; index: number; wasActive: boolean } | null> {
    const index = configs.value.findIndex((c) => c.id === id)
    if (index < 0 || configs.value.length <= 1) return null
    const config = configs.value[index]
    const wasActive = activeId.value === id
    await persistConfigs(configs.value.filter((c) => c.id !== id))
    return { config, index, wasActive }
  }

  async function restoreConfig(
    config: PreviewBuildConfig,
    index: number,
    wasActive: boolean
  ): Promise<void> {
    const updated = configs.value.filter((c) => c.id !== config.id)
    updated.splice(Math.min(index, updated.length), 0, config)
    await persistConfigs(updated)
    if (wasActive) await setActive(config.id)
  }

  async function updateConfig(id: string, patch: PreviewConfigPatch): Promise<void> {
    await persistConfigs(configs.value.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  // The edits below come from Settings and Preview controls, so each reports
  // its own failure and never rejects: false when it wasn't saved.

  async function setActive(id: string): Promise<boolean> {
    activeId.value = id
    try {
      await window.api.previewConfigSetActive(id, targetPath.value ?? undefined)
      return true
    } catch (error) {
      const name = configs.value.find((c) => c.id === id)?.name ?? 'that config'
      notifyError({ title: `Couldn't switch the preview config to ${name}`, error })
      return false
    }
  }

  async function persistConfigs(updated: PreviewBuildConfig[]): Promise<void> {
    configs.value = updated
    if (!updated.some((c) => c.id === activeId.value) && updated.length > 0) {
      activeId.value = updated[0].id
    }
    try {
      await window.api.previewConfigSetConfigs(
        JSON.parse(JSON.stringify(updated)),
        targetPath.value ?? undefined
      )
    } catch (error) {
      notifyError({
        title: "Couldn't save the preview configs",
        error,
        description: `${errorMessage(error)}. Your edit shows here but isn't saved: make it again.`
      })
    }
  }

  function applyChanged(projectPath: string, data: ProjectPreviewConfig): void {
    // Ignore echoes for a folder we're no longer pointed at.
    if (targetPath.value && projectPath !== targetPath.value) return
    configs.value = data.configs
    activeId.value = data.activeId
    // Main only broadcasts after a write, so the folder now has a saved config.
    saved.value = true
  }

  function clear(): void {
    reset()
    loading.value = false
    targetPath.value = null
  }

  return {
    configs,
    activeId,
    hasProject,
    loading,
    saved,
    targetPath,
    activeConfigObj,
    hydrate,
    addConfig,
    duplicateConfig,
    removeConfig,
    restoreConfig,
    updateConfig,
    setActive,
    applyChanged,
    clear
  }
})

// Lifecycle hooks — hydrate on project open, clear on close
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

const lifecycle = useProjectLifecycle()
// The shown space's configs, read from main (persisted per folder): a switch
// drops them and the space shown reads its own.
lifecycle.onSpaceShow((next) => {
  if (next) void usePreviewConfigStore().hydrate()
})
lifecycle.onSpaceLeave(() => {
  const store = usePreviewConfigStore()
  store.clear()
})

let _unsubscribe: (() => void) | null = null

export function initPreviewConfigListener(): () => void {
  if (_unsubscribe) return _unsubscribe
  _unsubscribe = window.api.onPreviewConfigChanged(({ projectPath, config }) => {
    const store = usePreviewConfigStore()
    store.applyChanged(projectPath, config)
  })
  return _unsubscribe
}
