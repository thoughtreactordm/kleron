import {
  getCurrentInstance,
  getCurrentScope,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  type Ref
} from 'vue'
import { join } from 'path-browserify'
import { pathBasename, sameLocalPath } from '@shared/platform'
import type { ToastProps } from '@nuxt/ui'
import type { PopoutDispatch } from '@shared/popout'
import { useAppStore } from '@renderer/stores/app'
import { diagEvent, startStartupSpan } from '@renderer/diagnostics/install'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useUsageStore } from '@renderer/stores/usage'
import { useGitStore } from '@renderer/stores/git'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanStore } from '@renderer/stores/kanban'
import {
  extractVisiblePanelComponents,
  preloadPanelComponents
} from '@renderer/components/layout/panelLoaders'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useProjectGitStore } from '@renderer/stores/projectGit'
import { useSettingsStore, initSettingsListener } from '@renderer/stores/settings'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useBugReportStore } from '@renderer/stores/bugReport'
import { initPreviewConfigListener } from '@renderer/stores/previewConfig'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useWidgetStore } from '@renderer/stores/widgets'
import { registerBuiltinWidgets } from '@renderer/widgets/builtins'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import { notifyError, registerBugReportHandler } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { useSignInAlerts } from './useProviderAccounts'
import { useCatalogSync } from './useCatalogModels'
import { useWikiPanel } from './useWikiPanel'
import { useProseFiles } from './useProseFiles'
import { useArtifactPanel } from './useArtifactPanel'
import { useKanbanSidePanel } from './useKanbanSidePanel'
import { isShown, shownSpaceId } from './spaceScope'
import { useCommandRegistry } from './useCommandRegistry'
import { useFileOpen } from './useFileOpen'
import { useKickoff, initWikiKickoffResolver } from './useKickoff'
import { useAgentConfig } from './useAgentConfig'
import { useThemeSync } from './useThemeSync'
import { useQueueDrain } from './useChatSend'
import { useHubDispatch } from './useHubDispatch'
import { useVerifyChat } from './useVerifyChat'
import { useSquadThreads } from './useSquadThreads'
import { useSpacesStrip } from './useSpacesStrip'
import { confirmLeaveAllChats } from './useLeaveChatGate'
import { confirmLeaveDirtyEditors } from './useUnsavedEditorsGate'
import { registerAppCommands } from './commands'

export interface AppBootstrapOptions {
  /** The shortcut layer's document keydown handlers. */
  onCaptureKeydown: (e: KeyboardEvent) => void
  onBubbleKeydown: (e: KeyboardEvent) => void
  /** Main intercepts Ctrl+W and forwards it here. */
  onCloseTab: () => void
  /** A remote-control session published its URL. */
  onRemoteControlUrl: (url: string) => void
  /** Boot finished and the splash is on its way out. */
  onReady: () => void
}

/**
 * App boot, run once from App.vue: hydrates the stores in order, wires every
 * main-process listener and command, and dismisses the splash. `appReady`
 * gates the UI until settings and layout have hydrated.
 */
export function useAppBootstrap(opts: AppBootstrapOptions): { appReady: Ref<boolean> } {
  const appReady = ref(false)

  const store = useAppStore()
  const chatStore = useChatStore()
  const contextCardsStore = useContextCardsStore()
  const gitStore = useGitStore()
  const workspaceStore = useWorkspaceStore()
  const terminalStore = useTerminalStore()
  const layoutStore = useLayoutStore()
  const previewSessionsStore = usePreviewSessionsStore()
  const taskBindingsStore = useTaskBindingsStore()
  const settingsStore = useSettingsStore()
  const onboardingStore = useOnboardingStore()
  const wellbeingStore = useWellbeingStore()
  const { openWiki } = useWikiPanel()
  const { flushAutosave: flushProseAutosave } = useProseFiles()
  const { openArtifact } = useArtifactPanel()
  const kanbanSidePanel = useKanbanSidePanel()
  const { commands: registryCommands } = useCommandRegistry()
  const { openFile } = useFileOpen()
  const { kickoff } = useKickoff()
  const { agents } = useAgentConfig()
  const spacesStrip = useSpacesStrip()
  const squadThreads = useSquadThreads()
  const toast = useToast()

  /**
   * Fades out and removes the boot splash from index.html. Idempotent, so both the `appReady` path
   * and the safety fallback can call it. Removes the node after the CSS fade so it never eats
   * pointer events.
   */
  let splashDismissed = false
  function dismissSplash(): void {
    if (splashDismissed) return
    splashDismissed = true
    const el = document.getElementById('splash')
    if (!el) return
    el.classList.add('splash--hide')
    window.setTimeout(() => el.remove(), 450)
  }

  // On quit or window close, unsaved editor tabs, then chats with unapplied worktree changes, get
  // their prompts first. Any failure lets the close go ahead, so a bug here can't trap the window.
  // The ack is sent only when a prompt will wait on the user, so main's no-answer timeout still
  // covers a stalled check.
  async function handleRequestClose(): Promise<void> {
    let proceed = true
    try {
      // Prose autosave reports its own failures, and a failed doc stays dirty in its tab.
      await flushProseAutosave()
      const onPrompt = (): void => window.api.ackClose()
      proceed =
        (await confirmLeaveDirtyEditors({ onPrompt })) && (await confirmLeaveAllChats({ onPrompt }))
    } catch (err) {
      console.error('[App] unsaved-work check before close failed:', err)
    }
    window.api.respondClose(proceed)
  }

  function handleBeforeUnload(): void {
    wellbeingStore.flushPersist()
  }

  // A pop-out's command palette forwards actions it can't run locally to the main
  // window (see PopoutDispatch). Run them here in the fully-wired context — the
  // main-process handler has already surfaced this window.
  async function handlePopoutDispatch(payload: PopoutDispatch): Promise<void> {
    if (payload.kind === 'command') {
      registryCommands.value.find((c) => c.id === payload.commandId)?.action()
      return
    }
    const projectPath = store.currentProject?.path
    if (payload.kind === 'file') {
      if (!projectPath) return
      try {
        await openFile(join(projectPath, payload.relPath), { focus: true })
      } catch {
        // file unreadable — ignore
      }
      return
    }
    if (payload.kind === 'terminal') {
      // New terminals default to the active repo.
      terminalStore.openTab({
        cwd: workspaceStore.activeRepoPath ?? projectPath ?? '',
        command: payload.command
      })
      layoutStore.ensurePanel(terminalStore.activeGroupId ?? 'terminal')
      return
    }
    if (payload.kind === 'chat') {
      const agent = agents.value.find((a) => a.id === payload.agentId)
      if (!agent) return
      try {
        await kickoff({
          agent,
          prompt: payload.prompt,
          effort: chatStore.effectiveEffortFor(chatStore.currentConversationId),
          fafo: chatStore.fafoMode
        })
      } catch (error) {
        notifyError({ title: `Couldn't start ${agent.label}`, error })
        return
      }
      layoutStore.ensurePanel('terminal')
      return
    }
    // PM-layer opens (wiki doc / kanban card / artifact) need the main window's
    // dock — a pop-out has no dockview, so the palette forwards them here.
    if (payload.kind === 'wiki') {
      openWiki(payload.path)
      return
    }
    if (payload.kind === 'kanban') {
      layoutStore.ensurePanel('kanban')
      kanbanSidePanel.openCard(payload.taskId)
      return
    }
    if (payload.kind === 'artifact') {
      void openArtifact({ id: payload.id, title: payload.title })
      return
    }
    if (payload.kind === 'pin-context-card') {
      contextCardsStore.add(payload.card)
      toast.add({
        title: 'Pinned to chat',
        description: payload.card.title,
        icon: 'i-tabler-pin',
        color: 'success'
      })
      return
    }
    if (payload.kind === 'patch-context-card-metadata') {
      contextCardsStore.patchMetadata(payload.id, payload.metadata)
    }
  }

  const unsubscribers: (() => void)[] = []

  /** Main-process listeners that live as long as the app. */
  function subscribeMain(): void {
    unsubscribers.push(
      window.api.onProjectReopen((path: string) => {
        if (store.currentProject && sameLocalPath(store.currentProject.path, path)) return
        const name = pathBasename(path)
        void store.openProject({ path, name }).then((opened) => {
          if (!opened.ok) notifyClaimRefused(name, opened.holder)
        })
      }),
      // No fs:changed subscription here: the main-process watcher already follows every
      // working-tree change with a root-tagged git:changed. A hidden space's git changes are
      // dropped; showing it reloads.
      window.api.onGitChanged((change) => {
        if (isShown(change)) void gitStore.refresh(change)
      }),
      window.api.onRemoteControlUrl(({ id, url }) => {
        terminalStore.setRemoteControlUrl(id, url)
        opts.onRemoteControlUrl(url)
      }),
      window.api.onPopoutClosed((panelId) => {
        layoutStore.handlePopoutClosed(panelId)
      }),
      window.api.onPopoutDockBack((panelId, params) => {
        layoutStore.dockBackPanel(panelId, params)
      }),
      window.api.onPopoutDispatch((payload) => {
        void handlePopoutDispatch(payload)
      }),
      // Main intercepts Ctrl+W before Chromium can hard-close the window and forwards it here. The
      // raw key never reaches the DOM, so a `ctrl_k`-family chord whose second key is `ctrl_w`
      // (e.g. Open Project Picker) must resolve from this IPC, not the keydown path.
      window.api.onCloseTab(opts.onCloseTab),
      window.api.onRequestClose(() => void handleRequestClose()),
      // The notifications layer: main has already brought the window up on a click; this opens
      // what the notification points at.
      window.api.onNotificationActivate((target) => {
        // The squad's asks wait in the Hub's Needs you, and a finished job lands in its Familiar's
        // thread. openThread reports its own failures.
        if (target.kind === 'familiar') {
          if (target.open === 'thread' && target.familiar) {
            void squadThreads.openThread(target.familiar)
          } else spacesStrip.goHub()
          return
        }
        layoutStore
          .openConversationPanel(target.conversationId)
          .catch((err) => notifyError({ title: "Couldn't open the conversation", error: err }))
      }),
      // The OS refused a notification, so it shows here instead.
      window.api.onNotificationToast(({ title, description, color, icon }) => {
        toast.add({
          title,
          description,
          color: (color ?? 'info') as ToastProps['color'],
          icon: icon ?? 'i-tabler-bell'
        })
      })
    )
  }

  onMounted(async () => {
    const elapsed = (): number => Math.round(performance.now())
    const mountedMs = elapsed()
    // The composables wired after the awaits below call inject() and onScopeDispose(), and an
    // await drops the component's instance and scope. Capture both now and re-enter them, so
    // injections resolve against the app and cleanups run when App unmounts.
    const mountScope = getCurrentScope()
    const app = getCurrentInstance()?.appContext.app
    const inAppContext = <T>(fn: () => T): T | undefined => {
      const run = (): T => (app ? app.runWithContext(fn) : fn())
      return mountScope ? mountScope.run(run) : run()
    }

    // Safety net: if any hydrate step below throws or hangs, never trap the user
    // behind the splash forever — reveal whatever rendered after a hard timeout.
    const splashFallback = window.setTimeout(dismissSplash, 12000)
    document.addEventListener('keydown', opts.onCaptureKeydown, { capture: true })
    document.addEventListener('keydown', opts.onBubbleKeydown)
    window.addEventListener('beforeunload', handleBeforeUnload)

    subscribeMain()
    // Card-to-worktree bindings: a reactive mirror for kanban card badges and popovers, reloaded
    // per project. Surfaces the optional toast main attaches (e.g. a discard that left a card's
    // status as-is). The board reconciles separately via the kanban watcher.
    taskBindingsStore.init()

    // Forced isolation: offer `git init` when a non-git project opens while FAFO is disallowed.
    useProjectGitStore().init()

    // Settings first: the startup project open below goes through the experience mode gate, which
    // reads `experience.mode`. Named spans around the startup suspects, for perf correlation.
    const endSettingsSpan = startStartupSpan('settings.hydrate')
    await settingsStore.hydrate()
    endSettingsSpan()
    const settingsMs = elapsed()

    // The spaces main brought back from the last quit. On a failure the app boots to the Hub with
    // whatever did come back.
    const endSpacesSpan = startStartupSpan('spaces.restore')
    try {
      await store.restoreLiveSpaces()
    } catch (err) {
      notifyError({ title: "Couldn't reopen your spaces", error: err })
    }
    endSpacesSpan()

    const spacesMs = elapsed()
    const spaceId = shownSpaceId.value
    const endGridSpan =
      window.api.diagnosticsEnabled && spaceId ? startStartupSpan('dock.grid-restore') : null
    initStdoutParser()
    const endLayoutSpan = startStartupSpan('layout.hydrate')
    await Promise.all([wellbeingStore.hydrate(), layoutStore.hydrate()])
    endLayoutSpan()
    const layoutMs = elapsed()

    // Let the saved chat's database reads overlap the visible panel imports.
    const endChatSpan = startStartupSpan('chat.init')
    const chatReady = inAppContext(() =>
      chatStore.init().then(elapsed, (error) => {
        notifyError({
          title: "Couldn't restore the last chat",
          description: 'Open the conversation from History to try again.',
          error
        })
        return null
      })
    )

    // Pre-warm chunks (and Kanban board data when Kanban is visible) for panels that mount
    // immediately in the restored space, so they render on the first frame after splash dismissal.
    // Bounded so a slow or broken chunk never holds the splash up.
    if (store.currentProject) {
      const visibleComponents = extractVisiblePanelComponents(layoutStore.savedState)
      if (visibleComponents.size > 0) {
        const tasks: Promise<unknown>[] = [preloadPanelComponents(visibleComponents)]
        if (visibleComponents.has('kanbanPanel') || visibleComponents.has('kanbanCardPanel')) {
          tasks.push(useKanbanStore().init())
        }
        await Promise.race([
          Promise.all(tasks),
          new Promise<void>((resolve) => window.setTimeout(resolve, 2500))
        ])
      }
    }
    const prewarmMs = elapsed()
    inAppContext(() => {
      initSettingsListener()
      initPreviewConfigListener()
      useThemeSync()
      void useCustomThemesStore().hydrate()
      useCatalogSync()
      useQueueDrain()
      // Hub chats' kleron_space_dispatch starts its chat here.
      useHubDispatch()
      // Verify's failed checks go back into the card's chat.
      useVerifyChat()
      // Familiar threads: job lines, routed messages, compaction.
      squadThreads.install()
      useAgentRunsStore().init()
      useBackgroundTasksStore().init()
      useUsageStore().init()
      useSignInAlerts()
      unsubscribers.push(
        registerBugReportHandler(
          (errorContext) => useBugReportStore().open(errorContext),
          () => settingsStore.get('bugReport.showToastAction') !== false
        )
      )
      registerBuiltinWidgets()
      useWidgetStore().loadExternalWidgets()
      registerAppCommands()
      initWikiKickoffResolver()
      previewSessionsStore.subscribeEvents()
    })

    // First-launch onboarding — settings are hydrated above, so the flag is
    // authoritative here. Re-launch is available via palette + Settings. A missing
    // experience mode reopens it too: dismissing without one doesn't complete it.
    if (!settingsStore.get('onboarding.completed') || settingsStore.mode === 'unset') {
      onboardingStore.open()
    }

    const shellMs = elapsed()
    appReady.value = true

    // Startup done — let the gated UI paint one frame, then fade the splash out.
    window.clearTimeout(splashFallback)
    await nextTick()
    dismissSplash()
    const splashMs = elapsed()

    opts.onReady()

    // CLI probes spawn several processes. Give the grid and chat first use of main.
    const capabilities = useCapabilitiesStore()
    const probe = window.requestIdleCallback(
      () => {
        if (!capabilities.hydrated && !capabilities.isDetecting) void capabilities.hydrate()
      },
      { timeout: 1000 }
    )
    unsubscribers.push(() => window.cancelIdleCallback(probe))

    if (chatReady) {
      void chatReady.then(
        () => endChatSpan(),
        () => endChatSpan()
      )
    }
    // Measure the asynchronous finishes without gating the splash on either one.
    if (window.api.diagnosticsEnabled) {
      const gridReady = spaceId
        ? layoutStore.whenGridRestored(spaceId).then(
            () => {
              endGridSpan?.()
              return elapsed()
            },
            () => {
              endGridSpan?.()
              return elapsed()
            }
          )
        : null
      const [chatMs, gridMs] = await Promise.all([chatReady, gridReady])
      diagEvent('perf:startup', 'renderer startup milestones', {
        timeOrigin: Math.round(performance.timeOrigin),
        mountedMs,
        settingsMs,
        spacesMs,
        layoutMs,
        prewarmMs,
        shellMs,
        splashMs,
        chatMs,
        gridMs
      })
    }
  })

  onUnmounted(() => {
    document.removeEventListener('keydown', opts.onCaptureKeydown, { capture: true })
    document.removeEventListener('keydown', opts.onBubbleKeydown)
    window.removeEventListener('beforeunload', handleBeforeUnload)
    destroyStdoutParser()
    useAgentRunsStore().destroy()
    useBackgroundTasksStore().destroy()
    wellbeingStore.dispose()
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
    taskBindingsStore.teardown()
  })

  return { appReady }
}
