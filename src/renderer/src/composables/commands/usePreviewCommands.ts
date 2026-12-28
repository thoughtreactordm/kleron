import { nextTick } from 'vue'
import { useCommandRegistry } from '../useCommandRegistry'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { useBrowserRecordingStore } from '@renderer/stores/browserRecording'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore } from '@renderer/stores/layout'
import { resolvePreviewRoot } from '../usePreviewRoot'
import { useInsightsHost } from '../useInsightsHost'
import { useProjectLifecycle } from '../useProjectLifecycle'
import { currentTheme } from '../useThemeSync'
import { notifyError } from '@renderer/utils/notifyError'
import { buildAnnotationOverlayTheme } from '@shared/preview/annotationTheme'
import type { AnnotationOverlayTheme } from '@shared/preview/annotations'
import type { SettingsSchema } from '@shared/settings/schema'
import type { PreviewSession } from '@shared/preview/preview'

export function usePreviewCommands(): void {
  const { registerAction } = useCommandRegistry()

  // Every entry point targets the same folder as the panel and the agent tools; see
  // usePreviewRoot.
  async function startPreview(): Promise<void> {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) {
      notifyError({
        title: "Couldn't start the Browser",
        description: 'No folder is open. Open a project first.'
      })
      return
    }
    const layoutStore = useLayoutStore()
    if (!layoutStore.isPanelOpen('preview')) {
      layoutStore.togglePanel('preview')
    } else {
      layoutStore.focusPanel('preview')
    }
    try {
      await usePreviewSessionsStore().createFromActiveConfig(projectRoot, projectRoot)
    } catch (err) {
      notifyError({ title: "Couldn't start the Browser", error: err })
    }
  }

  registerAction('browser:open', () => useLayoutStore().ensurePanel('preview'))
  registerAction('browser:toggle-docked-insights', () => useInsightsHost().toggleDocked())
  registerAction('browser:undock-insights', () => useInsightsHost().undockToPanel())
  registerAction('browser:run-a11y-audit', () => {
    useInsightsHost().showTab('a11y')
    const projectRoot = resolvePreviewRoot()
    const session = projectRoot ? usePreviewSessionsStore().sessionForProject(projectRoot) : null
    if (!session || session.status !== 'ready' || !session.debuggerAttached) {
      notifyError({
        title: "Couldn't run accessibility audit",
        description: 'Open and load a Browser tab first, then try again.'
      })
      return
    }
    const feedStore = useInsightsFeedStore()
    feedStore.syncSession(session.id, undefined, session.activeTabId ?? null)
    void feedStore.runA11yAudit(session.id, session.activeTabId ?? null)
  })
  registerAction('browser:toggle-annotate-mode', async () => {
    useLayoutStore().ensurePanel('preview')
    const projectRoot = resolvePreviewRoot()
    const session = projectRoot ? usePreviewSessionsStore().sessionForProject(projectRoot) : null
    if (!session || session.status !== 'ready' || !session.debuggerAttached) {
      notifyError({
        title: "Couldn't toggle annotate mode",
        description: 'Open and load a Browser tab first, then try again.'
      })
      return
    }
    const reviewTrayStore = useBrowserReviewTrayStore()
    const current = reviewTrayStore.annotateMode
    const nextMode = current === 'off' ? 'dom' : current === 'dom' ? 'text' : 'off'
    if (nextMode !== 'off') {
      const previewStore = usePreviewStore()
      if (previewStore.pickerActive) await previewStore.exitPickerMode()
      reviewTrayStore.setTrayOpen(true)
    }
    const bridge = (
      window as unknown as {
        kleron?: {
          preview?: {
            setAnnotateMode?: (
              sessionId: string,
              req: { mode: typeof nextMode; theme?: AnnotationOverlayTheme }
            ) => Promise<void>
          }
        }
      }
    ).kleron?.preview
    if (!bridge?.setAnnotateMode) {
      notifyError({
        title: "Couldn't toggle annotate mode",
        description: 'The Browser annotation bridge is unavailable.'
      })
      return
    }
    try {
      await bridge.setAnnotateMode(session.id, {
        mode: nextMode,
        theme: buildAnnotationOverlayTheme(currentTheme.value)
      })
      reviewTrayStore.setAnnotateModeState(nextMode)
    } catch (err) {
      reviewTrayStore.setAnnotateModeState('off')
      notifyError({ title: "Couldn't toggle annotate mode", error: err })
    }
  })
  registerAction('browser:toggle-review-tray', () => {
    const reviewTrayStore = useBrowserReviewTrayStore()
    const nextOpen = reviewTrayStore.toggleTray()
    if (nextOpen) {
      useLayoutStore().ensurePanel('preview')
    }
  })

  async function runStartMicroRecording(scope: 'viewport' | 'region'): Promise<void> {
    const projectRoot = resolvePreviewRoot()
    const session = projectRoot ? usePreviewSessionsStore().sessionForProject(projectRoot) : null
    if (!session || session.status !== 'ready' || !session.debuggerAttached) {
      notifyError({
        title: "Couldn't start micro-recording",
        description: 'Start or attach a Browser session first.'
      })
      return
    }
    const recordingStore = useBrowserRecordingStore()
    const toast = useToast()
    if (recordingStore.phase === 'recording') {
      toast.add({
        title: 'A micro-recording is already running',
        description: 'Stop it first before starting a new clip.',
        color: 'warning',
        icon: 'i-tabler-video'
      })
      return
    }
    if (recordingStore.phase === 'scrubbing') {
      toast.add({
        title: 'Finish or discard the current recording in the scrubber first.',
        color: 'warning',
        icon: 'i-tabler-movie'
      })
      return
    }
    useLayoutStore().ensurePanel('preview')
    recordingStore.subscribeEvents()
    const theme = buildAnnotationOverlayTheme(currentTheme.value)
    if (scope === 'viewport') {
      await recordingStore.startViewportRecording(session.id, { theme })
    } else {
      await recordingStore.startRegionSelect(session.id, { theme })
    }
  }

  registerAction('browser:start-micro-recording-viewport', () => runStartMicroRecording('viewport'))
  registerAction('browser:start-micro-recording-region', () => runStartMicroRecording('region'))
  registerAction('preview:start', startPreview)

  registerAction('browser:new-tab', async () => {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) {
      notifyError({
        title: "Couldn't open a new tab",
        description: 'No folder is open. Open a project first.'
      })
      return
    }
    useLayoutStore().ensurePanel('preview')
    const sessionsStore = usePreviewSessionsStore()
    try {
      const existing = sessionsStore.sessionForProject(projectRoot)
      if (existing?.status === 'ready') {
        await sessionsStore.createTab(existing.id)
      } else if (existing?.status === 'sleeping') {
        await sessionsStore.wake(existing.id)
        await sessionsStore.createTab(existing.id)
      } else {
        await sessionsStore.attachToUrl(projectRoot, projectRoot, 'about:blank')
      }
      await nextTick()
      window.dispatchEvent(new CustomEvent('preview:focus-url-bar'))
    } catch (err) {
      notifyError({ title: "Couldn't open a new tab", error: err })
    }
  })

  registerAction('browser:close-tab', async () => {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) return
    const sessionsStore = usePreviewSessionsStore()
    const session = sessionsStore.sessionForProject(projectRoot)
    if (!session?.activeTabId) return
    try {
      await sessionsStore.closeTab(session.id, session.activeTabId)
    } catch (err) {
      notifyError({ title: "Couldn't close the tab", error: err })
    }
  })

  // An agent tool needs a painted surface (start, screenshot, click, type): show the panel without
  // taking focus from chat.
  window.api.onKleronOpenPreview(() => useLayoutStore().revealPanel('preview'))

  // Settings → Preview → Auto-Start on Project Open.
  // A space's first open, not a switch back to it: its preview kept running.
  useProjectLifecycle().onSpaceOpen(async (project) => {
    if (!useSettingsStore().get('preview.autoStartOnProjectOpen')) return
    const root = resolvePreviewRoot() ?? project.path
    if (usePreviewSessionsStore().sessionForProject(root)) return
    // The config store hydrates from its own show hook; make sure the incoming
    // folder's configs are loaded.
    await usePreviewConfigStore().hydrate()
    await startPreview()
  })

  registerAction('preview:stop', async () => {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) return
    const previewStore = usePreviewSessionsStore()
    const session = previewStore.sessionForProject(projectRoot)
    if (!session) return
    await previewStore.stop(session.id)
  })

  registerAction('preview:reload', async () => {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) return
    const session = usePreviewSessionsStore().sessionForProject(projectRoot)
    if (!session || session.status !== 'ready') return
    try {
      await window.api.previewSendCommand(session.id, 'Page.reload')
    } catch (err) {
      notifyError({ title: "Couldn't reload the Browser", error: err })
    }
  })

  registerAction('preview:hard-reload', async () => {
    const projectRoot = resolvePreviewRoot()
    if (!projectRoot) return
    const session = usePreviewSessionsStore().sessionForProject(projectRoot)
    if (!session || session.status !== 'ready') return
    try {
      await window.api.previewSendCommand(session.id, 'Page.reload', { ignoreCache: true })
    } catch (err) {
      notifyError({ title: "Couldn't hard reload the Browser", error: err })
    }
  })

  registerAction('preview:toggle-disable-cache', async () => {
    const settings = useSettingsStore()
    const current = settings.get('browser.disableCache') === true
    try {
      await settings.set('browser.disableCache', !current)
    } catch (err) {
      notifyError({ title: "Couldn't update cache setting", error: err })
    }
  })

  registerAction('preview:switch-config', async () => {
    const configStore = usePreviewConfigStore()
    const projectRoot = resolvePreviewRoot()
    const previewStore = usePreviewSessionsStore()

    const configs = configStore.configs
    if (configs.length < 2) return
    const currentIdx = configs.findIndex((c) => c.id === configStore.activeId)
    const next = configs[(currentIdx + 1) % configs.length]
    await configStore.setActive(next.id)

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
