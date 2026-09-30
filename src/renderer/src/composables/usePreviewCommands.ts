import { nextTick } from 'vue'
import { useCommandRegistry } from './useCommandRegistry'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { resolvePreviewRoot } from './usePreviewRoot'
import { useProjectLifecycle } from './useProjectLifecycle'
import type { SettingsSchema } from '@shared/settings/schema'
import type { PreviewSession } from '@shared/preview/preview'

export function usePreviewCommands(): void {
  const { registerAction } = useCommandRegistry()

  async function startPreview(): Promise<void> {
    const projectRoot = useAppStore().currentProject?.path
    if (!projectRoot) return
    const layoutStore = useLayoutStore()
    if (!layoutStore.isPanelOpen('preview')) {
      layoutStore.togglePanel('preview')
    } else {
      layoutStore.focusPanel('preview')
    }
    await usePreviewSessionsStore().createFromActiveConfig(projectRoot, projectRoot)
  }

  registerAction('preview:start', startPreview)

  // Settings → Preview → Auto-Start on Project Open.
  useProjectLifecycle().onProjectOpen(async (project) => {
    if (!useSettingsStore().get('preview.autoStartOnProjectOpen')) return
    if (usePreviewSessionsStore().sessionForProject(project.path)) return
    // The config store hydrates from its own open hook, but open hooks run in
    // registration order — make sure the incoming folder's configs are loaded.
    await usePreviewConfigStore().hydrate()
    await startPreview()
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
    await window.api.previewSendCommand(session.id, 'Page.reload')
  })

  registerAction('preview:switch-config', async () => {
    const configStore = usePreviewConfigStore()
    const projectRoot = useAppStore().currentProject?.path
    const previewStore = usePreviewSessionsStore()

    const configs = configStore.configs
    if (configs.length < 2) return
    const currentIdx = configs.findIndex((c) => c.name === configStore.activeConfig)
    const next = configs[(currentIdx + 1) % configs.length]
    await configStore.setActive(next.name)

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
    const previewStore = usePreviewStore()
    if (previewStore.pickerActive) {
      await previewStore.exitPickerMode()
    } else {
      await previewStore.enterPickerMode()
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

  // Page zoom for the session the Preview panel is showing (follows the
  // active repo, like the panel itself — see usePreviewRoot).
  const activePreviewSession = (): PreviewSession | null => {
    const root = resolvePreviewRoot()
    return root ? usePreviewSessionsStore().sessionForProject(root) : null
  }

  registerAction('preview:zoom-in', () => {
    const session = activePreviewSession()
    if (session) usePreviewSessionsStore().stepZoom(session.id, 'in')
  })

  registerAction('preview:zoom-out', () => {
    const session = activePreviewSession()
    if (session) usePreviewSessionsStore().stepZoom(session.id, 'out')
  })

  registerAction('preview:zoom-reset', () => {
    const session = activePreviewSession()
    if (session) usePreviewSessionsStore().setZoom(session.id, 1)
  })
}
