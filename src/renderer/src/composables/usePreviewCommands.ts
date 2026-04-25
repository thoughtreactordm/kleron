import { nextTick } from 'vue'
import { useCommandRegistry } from './useCommandRegistry'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useBuilderStore } from '@renderer/stores/builder'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import type { SettingsSchema } from '@shared/settings/schema'

export function usePreviewCommands(): void {
  const { registerAction } = useCommandRegistry()

  registerAction('preview:start', async () => {
    const projectRoot = useAppStore().currentProject?.path
    if (!projectRoot) return
    const layoutStore = useLayoutStore()
    if (!layoutStore.isPanelOpen('preview')) {
      layoutStore.togglePanel('preview')
    } else {
      layoutStore.focusPanel('preview')
    }
    await usePreviewSessionsStore().createFromActiveConfig(projectRoot, projectRoot)
  })

  registerAction('preview:stop', async () => {
    const projectRoot = useAppStore().currentProject?.path
    if (!projectRoot) return
    const previewStore = usePreviewSessionsStore()
    const session = previewStore.sessionForProject(projectRoot)
    if (!session) return
    await previewStore.stop(session.id)
  })

  registerAction('preview:reload', async () => {
    const projectRoot = useAppStore().currentProject?.path
    if (!projectRoot) return
    const session = usePreviewSessionsStore().sessionForProject(projectRoot)
    if (!session || session.status !== 'ready') return
    await window.api.builderPreviewSendCommand(session.id, 'Page.reload')
  })

  registerAction('preview:switch-config', async () => {
    const settingsStore = useSettingsStore()
    const projectRoot = useAppStore().currentProject?.path
    const previewStore = usePreviewSessionsStore()

    const configs = settingsStore.get('preview.configs')
    if (configs.length < 2) return
    const currentName = settingsStore.get('preview.activeConfig')
    const currentIdx = configs.findIndex((c) => c.name === currentName)
    const next = configs[(currentIdx + 1) % configs.length]
    await settingsStore.set('preview.activeConfig', next.name)

    if (projectRoot) {
      const session = previewStore.sessionForProject(projectRoot)
      if (session) {
        await previewStore.stop(session.id)
        await nextTick()
        await previewStore.createFromActiveConfig(projectRoot, projectRoot)
      }
    }
  })

  registerAction('preview:toggle-picker', async () => {
    const builderStore = useBuilderStore()
    if (builderStore.pickerActive) {
      await builderStore.exitPickerMode()
    } else {
      await builderStore.enterPickerMode()
    }
  })

  registerAction('preview:focus-url-bar', () => {
    window.dispatchEvent(new CustomEvent('preview:focus-url-bar'))
  })

  registerAction('preview:toggle-screenshot-capture', async () => {
    const settings = useSettingsStore()
    const current = settings.get(
      'preview.captureScreenshots'
    ) as SettingsSchema['preview.captureScreenshots']
    await settings.set('preview.captureScreenshots', !current)
  })

  registerAction('preview:capture-screenshot', () => {
    window.dispatchEvent(new CustomEvent('preview:capture-screenshot'))
  })
}
