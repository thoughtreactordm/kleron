import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { PreviewBuildConfig, ProjectPreviewConfig } from '@shared/previewConfig'

const DEFAULT_STATE: ProjectPreviewConfig = {
  configs: [{ name: 'Dev Server', command: 'npm run dev' }],
  activeConfig: 'Dev Server'
}

export const usePreviewConfigStore = defineStore('previewConfig', () => {
  const configs = ref<PreviewBuildConfig[]>([...DEFAULT_STATE.configs])
  const activeConfig = ref(DEFAULT_STATE.activeConfig)
  const hasProject = ref(false)

  const configNames = computed(() => configs.value.map((c) => c.name))

  const activeConfigObj = computed(
    () => configs.value.find((c) => c.name === activeConfig.value) ?? configs.value[0] ?? null
  )

  async function hydrate(): Promise<void> {
    try {
      const data = await window.api.previewConfigGet()
      configs.value = data.configs
      activeConfig.value = data.activeConfig
      hasProject.value = true
    } catch {
      configs.value = [...DEFAULT_STATE.configs]
      activeConfig.value = DEFAULT_STATE.activeConfig
      hasProject.value = false
    }
  }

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

  async function setActive(name: string): Promise<void> {
    activeConfig.value = name
    await window.api.previewConfigSetActive(name)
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
    await window.api.previewConfigSetConfigs(JSON.parse(JSON.stringify(updated)))
  }

  function applyChanged(data: ProjectPreviewConfig): void {
    configs.value = data.configs
    activeConfig.value = data.activeConfig
  }

  function clear(): void {
    configs.value = [...DEFAULT_STATE.configs]
    activeConfig.value = DEFAULT_STATE.activeConfig
    hasProject.value = false
  }

  return {
    configs,
    activeConfig,
    hasProject,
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
lifecycle.onProjectOpen(async () => {
  const store = usePreviewConfigStore()
  await store.hydrate()
})
lifecycle.onProjectClose(() => {
  const store = usePreviewConfigStore()
  store.clear()
})

let _unsubscribe: (() => void) | null = null

export function initPreviewConfigListener(): () => void {
  if (_unsubscribe) return _unsubscribe
  _unsubscribe = window.api.onPreviewConfigChanged((config) => {
    const store = usePreviewConfigStore()
    store.applyChanged(config)
  })
  return _unsubscribe
}
