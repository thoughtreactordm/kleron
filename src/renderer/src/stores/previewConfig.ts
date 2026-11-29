import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '@shared/previewConfig'
import { resolvePreviewRoot } from '../composables/usePreviewRoot'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'

const DEFAULT_STATE: ProjectPreviewConfig = {
  configs: [{ name: 'Dev Server', command: 'npm run dev' }],
  activeConfig: 'Dev Server'
}

export const usePreviewConfigStore = defineStore('previewConfig', () => {
  const configs = ref<PreviewBuildConfig[]>([...DEFAULT_STATE.configs])
  const activeConfig = ref(DEFAULT_STATE.activeConfig)
  const hasProject = ref(false)
  /** The user saved a config for this folder; false while it runs on detection-seeded defaults. */
  const saved = ref(false)
  /**
   * The folder these configs belong to — the active repo (WS19 multi-root), so
   * each workspace folder keeps its own build configs. All writes and the
   * `changed` filter key on this, and it re-hydrates when the Picker switches
   * folders (see the watcher below).
   */
  const targetPath = ref<string | null>(null)

  const configNames = computed(() => configs.value.map((c) => c.name))

  const activeConfigObj = computed(
    () => configs.value.find((c) => c.name === activeConfig.value) ?? configs.value[0] ?? null
  )

  async function hydrate(): Promise<void> {
    const path = resolvePreviewRoot()
    targetPath.value = path
    if (!path) {
      configs.value = [...DEFAULT_STATE.configs]
      activeConfig.value = DEFAULT_STATE.activeConfig
      hasProject.value = false
      saved.value = false
      return
    }
    try {
      const data = await window.api.previewConfigGet(path)
      // A folder switch mid-flight — a newer hydrate has moved on; drop this.
      if (targetPath.value !== path) return
      configs.value = data.configs
      activeConfig.value = data.activeConfig
      hasProject.value = true
      saved.value = data.saved
    } catch {
      configs.value = [...DEFAULT_STATE.configs]
      activeConfig.value = DEFAULT_STATE.activeConfig
      hasProject.value = false
      saved.value = false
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

  async function addConfig(): Promise<void> {
    const updated = [...configs.value, { name: `Config ${configs.value.length + 1}`, command: '' }]
    await persistConfigs(updated)
  }

  async function removeConfig(idx: number): Promise<void> {
    const updated = configs.value.filter((_, i) => i !== idx)
    if (updated.length === 0) return
    await persistConfigs(updated)
  }

  async function updateConfig(
    idx: number,
    field: keyof PreviewBuildConfig,
    value: string | undefined
  ): Promise<void> {
    const updated = [...configs.value]
    updated[idx] = { ...updated[idx], [field]: value }
    await persistConfigs(updated)
  }

  // The edits below come from Settings and Preview controls, so each reports
  // its own failure and never rejects: false when it wasn't saved.

  async function setActive(name: string): Promise<boolean> {
    activeConfig.value = name
    try {
      await window.api.previewConfigSetActive(name, targetPath.value ?? undefined)
      return true
    } catch (error) {
      notifyError({ title: `Couldn't switch the preview config to ${name}`, error })
      return false
    }
  }

  async function persistConfigs(updated: PreviewBuildConfig[]): Promise<void> {
    configs.value = updated
    if (
      activeConfig.value &&
      !updated.some((c) => c.name === activeConfig.value) &&
      updated.length > 0
    ) {
      activeConfig.value = updated[0].name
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
    activeConfig.value = data.activeConfig
    // Main only broadcasts after a write, so the folder now has a saved config.
    saved.value = true
  }

  function clear(): void {
    configs.value = [...DEFAULT_STATE.configs]
    activeConfig.value = DEFAULT_STATE.activeConfig
    hasProject.value = false
    saved.value = false
    targetPath.value = null
  }

  return {
    configs,
    activeConfig,
    hasProject,
    saved,
    targetPath,
    configNames,
    activeConfigObj,
    hydrate,
    addConfig,
    removeConfig,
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
