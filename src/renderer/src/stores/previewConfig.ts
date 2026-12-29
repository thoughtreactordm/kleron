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
import { diagEvent } from '@renderer/diagnostics/install'
import { serializeError } from '@shared/diagnostics'
import { toPlain } from '@renderer/utils/plainCopy'

const DEFAULT_STATE: ProjectPreviewConfig = {
  configs: [{ id: DEFAULT_PREVIEW_CONFIG_ID, name: 'Dev Server', command: 'npm run dev' }],
  activeId: DEFAULT_PREVIEW_CONFIG_ID
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base} ${n}`)) n++
  return `${base} ${n}`
}

export type PreviewConfigPatch = Partial<Omit<PreviewBuildConfig, 'id'>>

export const usePreviewConfigStore = defineStore('previewConfig', () => {
  const configs = ref<PreviewBuildConfig[]>([...DEFAULT_STATE.configs])

  const activeId = ref(DEFAULT_STATE.activeId)
  const hasProject = ref(false)

  const loading = ref(false)

  const saved = ref(false)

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

      if (targetPath.value !== path) return
      configs.value = data.configs
      activeId.value = data.activeId
      hasProject.value = true
      saved.value = data.saved
    } catch (err) {
      diagEvent(
        'preview:config',
        'preview config load failed; resetting config',
        { error: serializeError(err) },
        'warn'
      )
      if (targetPath.value === path) reset()
    } finally {
      if (targetPath.value === path) loading.value = false
    }
  }

  watch(
    () => resolvePreviewRoot(),
    (next) => {
      if (next !== targetPath.value) void hydrate()
    }
  )

  const names = (): string[] => configs.value.map((c) => c.name)

  async function addConfig(): Promise<string> {
    const config = { id: crypto.randomUUID(), name: uniqueName('New config', names()), command: '' }
    await persistConfigs([...configs.value, config])
    return config.id
  }

  async function duplicateConfig(id: string): Promise<string | null> {
    const index = configs.value.findIndex((c) => c.id === id)
    if (index < 0) return null
    const source = configs.value[index]
    const copy: PreviewBuildConfig = {
      ...toPlain(source),
      id: crypto.randomUUID(),
      name: uniqueName(`${source.name} copy`, names())
    }
    const updated = [...configs.value]
    updated.splice(index + 1, 0, copy)
    await persistConfigs(updated)
    return copy.id
  }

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
        // JSON, not toPlain: clearing a folder leaves `cwd: undefined`, which must not be sent.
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

import { useProjectLifecycle } from '../composables/useProjectLifecycle'

const lifecycle = useProjectLifecycle()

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
