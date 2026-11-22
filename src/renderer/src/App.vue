<template>
  <UApp :toaster="toasterConfig">
    <UTheme :ui="{}">
      <template v-if="appReady">
        <TopMenu />

        <!-- The Hub and the space (spec-hub). Back to front: the ground (canvas + watermarks),
             the space's grid, the Hub, and the left slot that holds the Spaces
             column or the strip. Hub ↔ space is one step of a camera: entering
             a space moves in (the Hub grows past and fades, the grid rises from
             0.97), coming home pulls back. The left slot never fades out on a
             switch: the column folds into the strip or unfolds from it (H15:
             the strip stays put, only the area to its right changes). -->
        <HubBackdrop
          :present="spacesStrip.atHub.value"
          class="fixed inset-x-0 bottom-0"
          :style="{ top: 'var(--ui-header-height)' }"
        />

        <!-- The space. Kept mounted behind the Hub (H2: leaving doesn't stop
             it). The outer box follows the strip (150ms, Dockview resizes with
             it); the inner one runs the switch, so neither waits on the other.
             The grid's size never changes on a switch, so Dockview doesn't
             relayout mid-animation. Each warm space keeps its own grid here
             (H21); only the shown one is visible, the rest are frozen.
             Hidden grids use content-visibility, not `invisible`: Dockview
             puts a `visible` class on every view, which Tailwind's `visible`
             utility turns back into visibility: visible under a hidden
             ancestor. content-visibility can't be overridden from inside,
             and it keeps the grid's layout cached for a fast show. -->
        <div
          v-if="warmGrids.length > 0"
          class="fixed overflow-hidden transition-[left] duration-150 ease-out motion-reduce:transition-none"
          :style="spaceStyle"
        >
          <div
            class="relative h-full origin-center transition-[opacity,scale,visibility] motion-reduce:scale-100"
            :class="
              spacesStrip.atHub.value
                ? 'invisible scale-[0.97] opacity-0 duration-200 ease-in'
                : 'visible scale-100 opacity-100 delay-100 duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
            "
            :inert="spacesStrip.atHub.value"
          >
            <PanelHost
              v-for="id in warmGrids"
              :key="id"
              :space-id="id"
              class="absolute inset-0"
              :class="
                id !== shownSpaceId && id !== heldSpaceId && 'invisible [content-visibility:hidden]'
              "
              :inert="id !== shownSpaceId"
            />
          </div>
        </div>

        <!-- The Hub. Mounted only while home, so its chat never runs beside
             the space's own. Its leave end state sits in the active class,
             not leave-to: Vue adds leave-to a frame later, and a busy frame
             after entering a space (a grid settling) left the Hub fully
             opaque over the panels while the rest of the camera moved. The
             leave starts from the Hub's resting state, so nothing needs the
             extra frame. -->
        <div
          class="fixed right-0 bottom-0 transition-[left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :class="!spacesStrip.atHub.value && 'pointer-events-none'"
          :style="hubStyle"
        >
          <Transition
            enter-active-class="transition-[opacity,scale] delay-100 duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-opacity"
            enter-from-class="scale-[1.03] opacity-0 motion-reduce:scale-100"
            leave-active-class="scale-[1.03] opacity-0 transition-[opacity,scale] duration-200 ease-in motion-reduce:scale-100 motion-reduce:transition-opacity"
          >
            <Hub
              v-if="spacesStrip.atHub.value"
              class="origin-center"
            />
          </Transition>
        </div>

        <!-- The cold-return veil (H22) covers the area that changes, under the
             left slot. The space left stays visible beneath it (`heldSpaceId`:
             it comes later in the list, so it paints over the grid being
             rebuilt) until the veil lifts and the camera moves. -->
        <div
          class="fixed right-0 bottom-0 z-[5] transition-[left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :class="!veilUp && 'pointer-events-none'"
          :style="spacesStrip.atHub.value ? hubStyle : spaceStyle"
        >
          <SpaceVeil />
        </div>

        <!-- The left slot: in the Hub, the Spaces column or (folded) the strip;
             in a space, the strip or nothing. Its width animates while the old
             contents fade out under the clip and the new fade in. Closing the
             strip in a space fades it first (100ms) and gives the width back
             only after, so the fading strip never sits over the grid. -->
        <div
          class="fixed left-0 z-10 overflow-hidden transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :style="columnStyle"
        >
          <Transition
            enter-active-class="transition delay-75 duration-150 ease-out motion-reduce:transition-none"
            enter-from-class="-translate-x-1.5 opacity-0"
            leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
            leave-to-class="-translate-x-1.5 opacity-0"
            @after-leave="onColumnLeft"
          >
            <HubSpacesColumn
              v-if="columnContent === 'list'"
              key="list"
              class="absolute inset-y-0 left-0"
              @enter="spacesStrip.enterSpace"
            />
            <SpacesStripShell
              v-else-if="columnContent === 'strip'"
              key="strip"
              class="absolute inset-y-0 left-0"
            />
          </Transition>
        </div>

        <BottomBar
          v-if="store.currentProject"
          class="transition-opacity duration-200 motion-reduce:transition-none"
          :class="spacesStrip.atHub.value && 'pointer-events-none opacity-0'"
        />

        <CommandPalette
          v-model="commandPalette.isOpen"
          :mode="commandPalette.mode"
        />

        <SettingsSlideover />

        <OnboardingWizard />

        <GitInitModal />

        <LeaveChatModal />
        <UnsavedEditorsModal />

        <FeatureTour />

        <RemoteControlModal
          v-model:open="rcModalOpen"
          :url="rcModalUrl"
        />

        <BrutalOverlay />

        <GlobalContextMenu />
        <GlobalTooltip />
      </template>
    </UTheme>
  </UApp>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  nextTick,
  onMounted,
  onUnmounted,
  getCurrentInstance,
  getCurrentScope
} from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useUsageStore } from '@renderer/stores/usage'
import { useSignInAlerts } from '@renderer/composables/useProviderAccounts'
import { useGitStore } from '@renderer/stores/git'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useProjectGitStore } from '@renderer/stores/projectGit'
import { useDialog } from '@renderer/composables/useDialog'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useSettingsStore, initSettingsListener } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useCommandPaletteShortcuts } from '@renderer/composables/useCommandPaletteShortcuts'
import { isShown, shownSpaceId } from '@renderer/composables/spaceScope'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSpeech, speakableText } from '@renderer/composables/useSpeech'
import { useSpeechToText } from '@renderer/composables/useSpeechToText'
import { initPreviewConfigListener } from '@renderer/stores/previewConfig'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useThemeSync, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useQueueDrain } from '@renderer/composables/useChatSend'
import { useHubDispatch } from '@renderer/composables/useHubDispatch'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { usePanelCommands } from '@renderer/composables/usePanelCommands'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useContextCommands } from '@renderer/composables/useContextCommands'
import { usePreviewCommands } from '@renderer/composables/usePreviewCommands'
import { useAgentCommands } from '@renderer/composables/useAgentCommands'
import { useGitCommands } from '@renderer/composables/useGitCommands'
import {
  useWorkspaceCommands,
  addFolderToWorkspace
} from '@renderer/composables/useWorkspaceCommands'
import {
  openFindInFiles,
  revealActiveInExplorer,
  runExplorerCommand
} from '@renderer/composables/useExplorerState'
import { useKanbanCommands } from '@renderer/composables/useKanbanCommands'
import {
  openFamiliarBrief,
  openFamiliarInbox,
  openTellFamiliar,
  useFamiliarCommands
} from '@renderer/composables/useFamiliarCommands'
import { useOnboardingCommands } from '@renderer/composables/useOnboardingCommands'
import { useWikiCommands } from '@renderer/composables/useWikiCommands'
import { useProseCommands } from '@renderer/composables/useProseCommands'
import { useWikiOpenHandlers } from '@renderer/composables/useWikiOpenHandlers'
import { useArtifactCommands } from '@renderer/composables/useArtifactCommands'
import { useArtifactOpenHandlers } from '@renderer/composables/useArtifactOpenHandlers'
import { useProjectOpenHandler } from '@renderer/composables/useProjectOpenHandler'
import { useEditorCommands, EDITOR_NAV_COMMANDS } from '@renderer/composables/useEditorCommands'
import { initWikiKickoffResolver } from '@renderer/composables/useKickoff'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { usePreviewStore } from '@renderer/stores/preview'
import { resolvePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { SHORTCUT_DEFAULTS, type ShortcutAction } from '@shared/shortcuts'
import type { PopoutDispatch } from '@shared/popout'
import { join } from 'path-browserify'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import CommandPalette from './components/CommandPalette.vue'
import SettingsSlideover from './components/settings/SettingsSlideover.vue'
import OnboardingWizard from './components/onboarding/OnboardingWizard.vue'
import GitInitModal from './components/GitInitModal.vue'
import LeaveChatModal from './components/chat/LeaveChatModal.vue'
import { confirmLeaveAllChats } from '@renderer/composables/useLeaveChatGate'
import UnsavedEditorsModal from './components/code/UnsavedEditorsModal.vue'
import { confirmLeaveDirtyEditors } from '@renderer/composables/useUnsavedEditorsGate'
import FeatureTour from './components/onboarding/FeatureTour.vue'
import TopMenu from './components/TopMenu.vue'
import SpacesStripShell from './components/hub/SpacesStripShell.vue'
import HubSpacesColumn from './components/hub/HubSpacesColumn.vue'
import HubBackdrop from './components/hub/HubBackdrop.vue'
import Hub from './views/Hub.vue'
import { stripReserved, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import PanelHost from './components/layout/PanelHost.vue'
import { recentlyShown, warmSpaceIds } from '@renderer/composables/spaceGrids'
import { heldSpaceId, veilUp } from '@renderer/composables/spaceVeil'
import SpaceVeil from './components/hub/SpaceVeil.vue'
import BottomBar from './components/layout/BottomBar.vue'
import RemoteControlModal from './components/RemoteControlModal.vue'
import BrutalOverlay from './components/BrutalOverlay.vue'
import GlobalContextMenu from './components/GlobalContextMenu.vue'
import GlobalTooltip from './components/GlobalTooltip.vue'
import { registerBuiltinWidgets } from './widgets/builtins'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useWidgetCommands } from '@renderer/composables/useWidgetCommands'
import { useSpacesCommands } from '@renderer/composables/useSpacesCommands'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { chooseToastPosition, type ToastPosition } from '@renderer/utils/toastPlacement'
import { nativeViewRects } from '@renderer/composables/useNativeViewOverlay'
import type { ToastProps } from '@nuxt/ui'

const appReady = ref(false)

/**
 * Fade out and remove the boot splash baked into index.html (shown from the
 * window's first frame so the app never looks blank during startup). Idempotent,
 * so both the `appReady` path and the safety fallback below can call it. Removes
 * the node after the CSS fade so it never eats pointer events.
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

const store = useAppStore()
const chatStore = useChatStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()
const previewSessionsStore = usePreviewSessionsStore()
const taskBindingsStore = useTaskBindingsStore()
const familiarStore = useFamiliarStore()
const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()
const { openWiki } = useWikiPanel()
const { flushAutosave: flushProseAutosave } = useProseFiles()
const { openArtifact } = useArtifactPanel()
const kanbanSidePanel = useKanbanSidePanel()
const onboardingStore = useOnboardingStore()
const speech = useSpeech()
const dictation = useSpeechToText()
const wellbeingStore = useWellbeingStore()
const contextCardsStore = useContextCardsStore()
const codeStore = useCodeStore()
const toast = useToast()
const { openFolder } = useDialog()
const { commands: registryCommands } = useCommandRegistry()
const { openFile } = useFileOpen()
const { kickoff } = useKickoff()
const { agents } = useAgentConfig()

const spacesStrip = useSpacesStrip()

// The Hub follows the real project: none means home, one opened from outside
// the Hub (startup, File > Open) means its space.
watch(
  () => !!store.currentProject,
  (hasProject) => spacesStrip.syncToProject(hasProject),
  { immediate: true }
)

// Hub chats' `kleron_spaces_list` reads each live space's status from main
// (WS35-23). Compared as JSON: the strip rebuilds on changes the report doesn't carry.
watch(
  () => JSON.stringify(spacesStrip.statusReports.value),
  (reports) => window.api.setSpacesStatus(JSON.parse(reports)),
  { immediate: true }
)

// Whether the grid leaves room for the strip: taken as the strip opens (both
// animate together; at startup too, since `hub.stripOpen` is remembered),
// given back only after the strip's fade-out ends.
watch(
  () => spacesStrip.open.value,
  (open) => {
    if (open) stripReserved.value = true
  },
  { immediate: true }
)
function onColumnLeft(): void {
  if (!spacesStrip.open.value) stripReserved.value = false
}

// 3.25rem = the strip's w-13, which centres its tiles under the header logo;
// 18.75rem = the Hub's Spaces column (w-75).
const STRIP_W = '3.25rem'
const COLUMN_W = '18.75rem'

const columnContent = computed<'list' | 'strip' | null>(() => {
  if (spacesStrip.atHub.value) return spacesStrip.hubColumnExpanded.value ? 'list' : 'strip'
  return spacesStrip.open.value ? 'strip' : null
})

const columnStyle = computed(() => ({
  top: 'var(--ui-header-height)',
  bottom: store.currentProject && !spacesStrip.atHub.value ? '1.5rem' : '0px',
  width: spacesStrip.atHub.value
    ? spacesStrip.hubColumnExpanded.value
      ? COLUMN_W
      : STRIP_W
    : stripReserved.value
      ? STRIP_W
      : '0px'
}))

// The grids kept mounted: the shown space's and the most recently shown live
// ones (`hub.warmSpaces`). One dropping out of the set unmounts, and is
// rebuilt from its stores when its space is shown again.
const warmGrids = computed(() =>
  warmSpaceIds(recentlyShown.value, store.liveSpaceIds, settingsStore.get('hub.warmSpaces'))
)

const spaceStyle = computed(() => ({
  top: 'var(--ui-header-height)',
  bottom: '1.5rem',
  left: stripReserved.value ? STRIP_W : '0px',
  right: '0px'
}))

const hubStyle = computed(() => ({
  top: 'var(--ui-header-height)',
  left: spacesStrip.hubColumnExpanded.value ? COLUMN_W : STRIP_W
}))

// Native views paint over toasts, so the toaster takes the first corner none of
// them covers (spec-notifications §3.5). Chosen as the first toast arrives and
// held until the last one leaves, so open toasts never jump.
const heldToastPosition = ref<ToastPosition | null>(null)
watch(
  () => toast.toasts.value.length > 0,
  (open) => {
    heldToastPosition.value = open
      ? chooseToastPosition(
          settingsStore.get('notifications.toastPosition'),
          [...nativeViewRects.values()],
          { width: window.innerWidth, height: window.innerHeight }
        )
      : null
  }
)

const toasterConfig = computed(() => ({
  position: heldToastPosition.value ?? settingsStore.get('notifications.toastPosition')
}))

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  const opened = await store.openProject(project)
  if (!opened.ok) notifyClaimRefused(project.name, opened.holder)
}

function getProjectFolderName(path: string): string {
  const segments = path.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? path
}

watch(
  () => store.currentProject,
  (project) => {
    const title = project ? getProjectFolderName(project.path) : 'Kleron'
    window.api.setWindowTitle(title)
  },
  { immediate: true }
)

/**
 * Feature tour trigger: fires once, the first time a project is opened or
 * created. The tour spotlights real panels, so it's meaningless without a
 * project. Gated on `appReady` (so it never fires mid-boot before settings
 * hydrate) and on the wizard being closed (so it doesn't overlap onboarding).
 */
function maybeStartFeatureTour(): void {
  if (!appReady.value) return
  if (settingsStore.get('onboarding.tourShown')) return
  if (onboardingStore.isOpen) return
  onboardingStore.startTour()
}

// Subsequent (mid-session) project opens — the startup-restored case is handled
// explicitly at the end of onMounted, once appReady flips true.
watch(
  () => store.currentProject,
  (project) => {
    if (project) maybeStartFeatureTour()
  }
)

const rcModalOpen = ref(false)
const rcModalUrl = ref('')

watch(
  () => terminalStore._pendingRemoteControlUrl,
  (url) => {
    if (url) {
      rcModalUrl.value = url
      rcModalOpen.value = true
      terminalStore.consumeRemoteControlRequest()
    }
  }
)

let unsubscribeProjectReopen: (() => void) | null = null
let unsubscribeGitChanged: (() => void) | null = null
let unsubscribeRemoteControlUrl: (() => void) | null = null
let unsubscribePopoutClosed: (() => void) | null = null
let unsubscribePopoutDockBack: (() => void) | null = null
let unsubscribePopoutDispatch: (() => void) | null = null
let unsubscribeCloseTab: (() => void) | null = null
let unsubscribeRequestClose: (() => void) | null = null
let unsubscribeFamiliarNotice: (() => void) | null = null
let unsubscribeNotificationActivate: (() => void) | null = null
let unsubscribeNotificationToast: (() => void) | null = null

// Quit / window close (WS24-13): unsaved editor tabs, then chats with unapplied
// worktree changes, get their prompts first. Any failure lets the close go
// ahead, so a bug here can never trap the window. The ack goes out only when a prompt will wait on
// the user: until then main's no-answer timeout stands, so a check that stalls
// lets the close go ahead instead of swallowing it.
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
    // New terminals default to the active repo (WS19-13).
    terminalStore.openTab({
      cwd: workspaceStore.activeRepoPath ?? projectPath ?? '',
      command: payload.command
    })
    layoutStore.ensurePanel('terminal')
    return
  }
  if (payload.kind === 'chat') {
    const agent = agents.value.find((a) => a.id === payload.agentId)
    if (!agent) return
    await kickoff({
      agent,
      prompt: payload.prompt,
      effort: chatStore.effectiveEffortFor(chatStore.currentConversationId),
      fafo: chatStore.fafoMode
    })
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
  }
}

onMounted(async () => {
  // The composables wired up after the awaits below call inject() and
  // onScopeDispose(), and an `await` drops the component's instance and effect
  // scope. Capture both now and re-enter them, so injections resolve against the
  // app and scope cleanups actually run when App unmounts.
  const mountScope = getCurrentScope()
  const app = getCurrentInstance()?.appContext.app
  const inAppContext = (fn: () => void): void => {
    const run = (): void => (app ? app.runWithContext(fn) : fn())
    if (mountScope) mountScope.run(run)
    else run()
  }

  // Safety net: if any hydrate step below throws or hangs, never trap the user
  // behind the splash forever — reveal whatever rendered after a hard timeout.
  const splashFallback = window.setTimeout(dismissSplash, 12000)
  document.addEventListener('keydown', handleCaptureKeydown, { capture: true })
  document.addEventListener('keydown', handleBubbleKeydown)
  window.addEventListener('beforeunload', handleBeforeUnload)

  unsubscribeProjectReopen = window.api.onProjectReopen((path: string) => {
    if (store.currentProject?.path === path) return
    const name = getProjectFolderName(path)
    void store.openProject({ path, name }).then((opened) => {
      if (!opened.ok) notifyClaimRefused(name, opened.holder)
    })
  })
  // No fs:changed subscription here: the main-process watcher already follows
  // every working-tree change with a root-tagged git:changed.
  // A hidden space's git changes are dropped: showing it reloads (WS35-11).
  unsubscribeGitChanged = window.api.onGitChanged((change) => {
    if (isShown(change)) void gitStore.refresh(change)
  })
  unsubscribeRemoteControlUrl = window.api.onRemoteControlUrl(({ id, url }) => {
    terminalStore.setRemoteControlUrl(id, url)
    rcModalUrl.value = url
    rcModalOpen.value = true
  })
  unsubscribePopoutClosed = window.api.onPopoutClosed((panelId) => {
    layoutStore.handlePopoutClosed(panelId)
  })
  unsubscribePopoutDockBack = window.api.onPopoutDockBack((panelId, params) => {
    layoutStore.dockBackPanel(panelId, params)
  })
  unsubscribePopoutDispatch = window.api.onPopoutDispatch((payload) => {
    void handlePopoutDispatch(payload)
  })
  // Main intercepts Ctrl+W (before-input-event) so Chromium can't hard-close the
  // window, forwarding it here instead. The raw key never reaches the DOM, so a
  // `ctrl_k`-family chord whose second key is `ctrl_w` (e.g. Open Project Picker)
  // has to be resolved from this IPC rather than the keydown path.
  unsubscribeCloseTab = window.api.onCloseTab(handleCloseTabShortcut)
  unsubscribeRequestClose = window.api.onRequestClose(() => void handleRequestClose())
  // Familiar approvals, blocked runs and "brief ready" (D21). Main sends these
  // only while the window is visible; hidden, it raises an OS notification or
  // just counts them on the badge instead.
  unsubscribeFamiliarNotice = window.api.onFamiliarNotice((notice) => {
    if (notice.kind === 'report') {
      toast.add({
        title: notice.title,
        description: notice.body,
        color: 'info',
        icon: 'i-lucide-newspaper',
        actions: [{ label: 'Read brief', onClick: openFamiliarBrief }]
      })
      return
    }
    toast.add({
      title: notice.title,
      description: notice.body,
      color: notice.kind === 'blocked' ? 'error' : 'warning',
      icon: notice.kind === 'blocked' ? 'i-lucide-circle-pause' : 'i-lucide-shield-question',
      actions: [{ label: 'Open inbox', onClick: openFamiliarInbox }]
    })
  })
  // The notifications layer (spec-notifications §3.1): main has already brought
  // the window up on a click; this opens what the notification points at.
  unsubscribeNotificationActivate = window.api.onNotificationActivate((target) => {
    if (target.kind === 'familiar') {
      openFamiliarInbox()
      return
    }
    layoutStore
      .openConversationPanel(target.conversationId)
      .catch((err) => notifyError({ title: "Couldn't open the conversation", error: err }))
  })
  // The OS refused a notification (N9), so it shows here instead.
  unsubscribeNotificationToast = window.api.onNotificationToast(
    ({ title, description, color, icon }) => {
      toast.add({
        title,
        description,
        color: (color ?? 'info') as ToastProps['color'],
        icon: icon ?? 'i-lucide-bell'
      })
    }
  )
  // Card↔worktree bindings (D1/D3). The store keeps a reactive mirror for the
  // kanban card badges/popovers, reloads per-project, and surfaces the optional
  // toast main attaches (e.g. a discard that left a card's status as-is). The
  // board itself reconciles separately via the kanban watcher.
  taskBindingsStore.init()
  // Familiar status, project access, directives, runs and inbox, for the board and the FamiliarPanel.
  familiarStore.init()

  // Forced isolation (WS24-12): offer `git init` when a non-git project opens
  // while FAFO is disallowed.
  useProjectGitStore().init()

  // Settings first: the startup project open below goes through the experience
  // mode gate (WS24-5), which reads `experience.mode`.
  await settingsStore.hydrate()

  // The spaces main brought back from the last quit (WS35-18, H26). On a
  // failure the app boots to the Hub with whatever did come back.
  try {
    await store.restoreLiveSpaces()
  } catch (err) {
    notifyError({ title: "Couldn't reopen your spaces", error: err })
  }

  initStdoutParser()
  await wellbeingStore.hydrate()
  await layoutStore.hydrate()
  // Fire-and-forget: detection spawns shells (~seconds) and must not block paint.
  // Consumers read availability reactively and settle once the map resolves.
  useCapabilitiesStore().hydrate()
  inAppContext(() => {
    initSettingsListener()
    initPreviewConfigListener()
    useThemeSync()
    chatStore.init()
    useQueueDrain()
    // Hub chats' kleron_space_dispatch starts its chat here (WS35-24).
    useHubDispatch()
    // Familiar threads: job lines, routed messages, compaction (WS37-8).
    useSquadThreads().install()
    useAgentRunsStore().init()
    useBackgroundTasksStore().init()
    useUsageStore().init()
    useSignInAlerts()
    registerBuiltinWidgets()
    useWidgetStore().loadExternalWidgets()
    useWidgetCommands()
    usePanelCommands()
    useContextCommands()
    usePreviewCommands()
    useAgentCommands()
    useGitCommands()
    useWorkspaceCommands()
    useSpacesCommands()
    useKanbanCommands()
    useFamiliarCommands()
    useOnboardingCommands()
    useWikiCommands()
    useProseCommands()
    useWikiOpenHandlers()
    useArtifactCommands()
    useArtifactOpenHandlers()
    useProjectOpenHandler()
    useEditorCommands()
    initWikiKickoffResolver()
    previewSessionsStore.subscribeEvents()
  })

  // First-launch onboarding — settings are hydrated above, so the flag is
  // authoritative here. Re-launch is available via palette + Settings. A missing
  // experience mode reopens it too: dismissing without one doesn't complete it.
  if (!settingsStore.get('onboarding.completed') || settingsStore.mode === 'unset') {
    onboardingStore.open()
  }

  appReady.value = true

  // Startup done — let the gated UI paint one frame, then fade the splash out.
  window.clearTimeout(splashFallback)
  await nextTick()
  dismissSplash()

  // Feature tour fires on first project open. If a project was already restored
  // on startup (above), that counts — the currentProject watch won't have fired
  // the tour yet because appReady was still false. Re-launch via palette anytime.
  if (store.currentProject) maybeStartFeatureTour()
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleCaptureKeydown, { capture: true })
  document.removeEventListener('keydown', handleBubbleKeydown)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  destroyStdoutParser()
  useAgentRunsStore().destroy()
  useBackgroundTasksStore().destroy()
  wellbeingStore.dispose()
  unsubscribeProjectReopen?.()
  unsubscribeGitChanged?.()
  unsubscribeRemoteControlUrl?.()
  unsubscribePopoutClosed?.()
  unsubscribePopoutDockBack?.()
  unsubscribePopoutDispatch?.()
  unsubscribeCloseTab?.()
  unsubscribeRequestClose?.()
  unsubscribeFamiliarNotice?.()
  unsubscribeNotificationActivate?.()
  unsubscribeNotificationToast?.()
  taskBindingsStore.teardown()
  familiarStore.teardown()
})

const { resolve } = useShortcuts()

const commandPalette = useCommandPaletteStore()
const { handleKeydown: handlePaletteKeydown } = useCommandPaletteShortcuts()

// ── Capture-phase shortcut listener ───────────────────────────────────────
// Nuxt UI's defineShortcuts uses bubble-phase document listeners, so embedded
// widgets (CodeMirror, xterm) consume keydown events before the app sees them.
// This capture-phase listener intercepts shortcuts before any child element
// can swallow them, and implements chord (multi-key sequence) detection.

function eventToBinding(e: KeyboardEvent): string {
  const key = e.key.toLowerCase()
  if (['control', 'shift', 'alt', 'meta'].includes(key)) return ''
  const parts: string[] = []
  const isMac = /Mac/.test(navigator.platform)
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('ctrl')
  if (e.shiftKey) parts.push('shift')
  if (e.altKey) parts.push('alt')
  parts.push(key === ' ' ? 'space' : key)
  return parts.join('_')
}

// ── Chord detection state machine ────────────────────────────────────────
// Chord bindings use space-separated notation (e.g. "ctrl_k ctrl_p").
// On the first key match we enter pending state; on the second key we fire.

let chordPending: { firstKey: string; timeout: ReturnType<typeof setTimeout> } | null = null

function getChordMap(): Map<string, Map<string, ShortcutAction>> {
  const map = new Map<string, Map<string, ShortcutAction>>()
  const allActions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]
  for (const action of allActions) {
    const binding = resolve(action)
    if (!binding || !binding.includes(' ')) continue
    const parts = binding.split(' ')
    if (parts.length !== 2) continue
    const [first, second] = parts
    if (!map.has(first)) map.set(first, new Map())
    map.get(first)!.set(second, action)
  }
  return map
}

// Ctrl+W arrives as an IPC (main swallows the keydown to stop the window close),
// so the DOM chord path never sees it. If a chord leader is pending and its
// second key resolves to `ctrl_w`, fire that action; otherwise it's a bare
// Ctrl+W with no bound close-tab behavior today — a no-op.
function handleCloseTabShortcut(): void {
  if (!chordPending) return
  clearTimeout(chordPending.timeout)
  const secondMap = getChordMap().get(chordPending.firstKey)
  chordPending = null
  const action = secondMap?.get('ctrl_w')
  if (action && chordActionHandlers[action]) {
    chordActionHandlers[action]!()
  }
}

const chordActionHandlers: Partial<Record<ShortcutAction, () => void>> = {
  'terminal.newPanel': () => {
    layoutStore.addTerminalGroupPanel()
  },
  'panel.addToGroup': () => {
    layoutStore.requestPanelPicker()
  },
  'preview.togglePicker': () => {
    const previewStore = usePreviewStore()
    if (previewStore.pickerActive) previewStore.exitPickerMode()
    else previewStore.enterPickerMode()
  },
  'preview.toggleCapture': () => {
    const current = settingsStore.get('preview.captureScreenshots') as boolean
    settingsStore.set('preview.captureScreenshots', !current)
  },
  'settings.openMcp': () => {
    settingsNavigation.open('bridge')
  },
  'explorer.toggleIgnoredFiles': () => {
    const current = settingsStore.get('explorer.hideIgnoredFiles') as boolean
    settingsStore.set('explorer.hideIgnoredFiles', !current)
  },
  'explorer.newFile': () => runExplorerCommand('new-file'),
  'explorer.newFolder': () => runExplorerCommand('new-folder'),
  'explorer.collapseAll': () => runExplorerCommand('collapse-all'),
  'explorer.refresh': () => runExplorerCommand('refresh'),
  'explorer.revealActive': () => void revealActiveInExplorer(),
  'projectPicker.open': () => {
    useProjectPicker().toggleProjectPicker()
  },
  'workspace.addFolder': () => {
    void addFolderToWorkspace()
  },
  // Spaces (WS35-8): single keys by default, here so a chord rebinding works too.
  // Straight to the destination, in the Hub as in a space.
  'spaces.goToHub': () => spacesStrip.toggleHub(),
  'spaces.backToLast': () => spacesStrip.backToLast(),
  'spaces.toggleStrip': () => spacesStrip.toggle(),
  // WS35-15: the space on screen, as the Spaces menu's items (no-ops in the Hub).
  'spaces.suspendSpace': () => spacesStrip.runMenuAction('spaces:suspend'),
  'spaces.closeSpace': () => spacesStrip.runMenuAction('spaces:close')
}

const PERMISSION_MODE_TOAST: Record<'default' | 'auto' | 'plan', { label: string; icon: string }> =
  {
    default: { label: 'Permission mode: Default — prompt per tool', icon: 'i-lucide-shield-check' },
    auto: { label: 'Permission mode: Auto — tools run without prompting', icon: 'i-lucide-zap' },
    plan: { label: 'Permission mode: Plan — present a plan first', icon: 'i-lucide-clipboard-list' }
  }

// Bubble phase, after panels: Ctrl+Shift+F means the Prose navigator's search
// inside Prose (which claims it with preventDefault), Find in Files elsewhere.
function handleBubbleKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  const findKey = resolve('explorer.findInFiles')
  if (findKey && matchesNuxtShortcut(e, findKey)) {
    e.preventDefault()
    openFindInFiles()
  }
}

function handleCaptureKeydown(e: KeyboardEvent): void {
  const binding = eventToBinding(e)
  if (!binding) return

  // ── Chord second-key resolution ──────────────────────────────────────
  if (chordPending) {
    clearTimeout(chordPending.timeout)
    const secondMap = getChordMap().get(chordPending.firstKey)
    chordPending = null
    if (secondMap) {
      const action = secondMap.get(binding)
      if (action && chordActionHandlers[action]) {
        e.preventDefault()
        e.stopPropagation()
        chordActionHandlers[action]!()
        return
      }
    }
    return
  }

  // ── Single-key capture-phase shortcuts ────────────────────────────────

  // Palette open shortcuts live in a shared composable so the main window and
  // pop-outs register identical bindings. Checked first (before the rest of the
  // capture-phase shortcuts) to preserve the prior ordering.
  if (handlePaletteKeydown(e)) return

  // Chord-family actions the user has rebound to a single key.
  for (const [action, handler] of Object.entries(chordActionHandlers)) {
    const key = resolve(action as ShortcutAction)
    if (key && !key.includes(' ') && matchesNuxtShortcut(e, key)) {
      e.preventDefault()
      e.stopPropagation()
      handler()
      return
    }
  }

  // Context cards & preview — capture phase so they work inside the editor/xterm
  const ccClearKey = resolve('contextCards.clearAll')
  if (ccClearKey && matchesNuxtShortcut(e, ccClearKey)) {
    e.preventDefault()
    e.stopPropagation()
    contextCardsStore.clearAll()
    return
  }

  const ccPinKey = resolve('contextCards.pinSelection')
  if (ccPinKey && matchesNuxtShortcut(e, ccPinKey)) {
    e.preventDefault()
    e.stopPropagation()
    contextCardsStore.pinCurrentSelection()
    return
  }

  // Hand to Familiar…: the same selection, into Familiar's composer.
  const handKey = resolve('familiar.handSelection')
  if (handKey && matchesNuxtShortcut(e, handKey)) {
    e.preventDefault()
    e.stopPropagation()
    registryCommands.value.find((c) => c.id === 'familiar:hand-selection')?.action()
    return
  }

  // Editor code navigation — capture phase, but only swallow the key while the
  // editor actually has focus so the binding passes through everywhere else.
  const goDefKey = resolve('editor.goToDefinition')
  if (goDefKey && matchesNuxtShortcut(e, goDefKey) && codeStore.activeEditorHasFocus()) {
    e.preventDefault()
    e.stopPropagation()
    codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:definition'])
    return
  }

  const findRefsKey = resolve('editor.findReferences')
  if (findRefsKey && matchesNuxtShortcut(e, findRefsKey) && codeStore.activeEditorHasFocus()) {
    e.preventDefault()
    e.stopPropagation()
    codeStore.runEditorCommand(EDITOR_NAV_COMMANDS['go:references'])
    return
  }

  // Chat tool-permission decisions — capture phase so a quick allow/deny works
  // even while focus is in the composer, the editor, or a terminal. Allow/Deny only
  // swallow the keystroke when a gated request was actually pending.
  const permAllowKey = resolve('chat.permission.allow')
  if (permAllowKey && matchesNuxtShortcut(e, permAllowKey)) {
    const tool = chatStore.allowFocusedPermission()
    if (tool) {
      e.preventDefault()
      e.stopPropagation()
      toast.add({ title: `Allowed ${tool}`, icon: 'i-lucide-check', color: 'success' })
      return
    }
  }

  const permDenyKey = resolve('chat.permission.deny')
  if (permDenyKey && matchesNuxtShortcut(e, permDenyKey)) {
    const tool = chatStore.denyFocusedPermission()
    if (tool) {
      e.preventDefault()
      e.stopPropagation()
      toast.add({ title: `Denied ${tool}`, icon: 'i-lucide-x', color: 'warning' })
      return
    }
  }

  const permAlwaysKey = resolve('chat.permission.allowAlways')
  if (
    permAlwaysKey &&
    layoutStore.isCommandOffered('chat:permission-allow-always') &&
    matchesNuxtShortcut(e, permAlwaysKey)
  ) {
    e.preventDefault()
    e.stopPropagation()
    chatStore.allowFocusedAlways()
    toast.add({ title: PERMISSION_MODE_TOAST.auto.label, icon: PERMISSION_MODE_TOAST.auto.icon })
    return
  }

  const permCycleKey = resolve('chat.permissionMode.cycle')
  if (permCycleKey && matchesNuxtShortcut(e, permCycleKey)) {
    e.preventDefault()
    e.stopPropagation()
    const mode = chatStore.cyclePermissionMode()
    toast.add({ title: PERMISSION_MODE_TOAST[mode].label, icon: PERMISSION_MODE_TOAST[mode].icon })
    return
  }

  // Composer selection — agent picker, effort cycle, FAFO/Fresh toggles. All
  // use ctrl+alt combos, so they never collide with typing into an input.
  const agentSelectKey = resolve('chat.agent.select')
  if (agentSelectKey && matchesNuxtShortcut(e, agentSelectKey)) {
    e.preventDefault()
    e.stopPropagation()
    chatStore.requestAgentPicker(chatStore.currentConversationId)
    return
  }

  const effortUpKey = resolve('chat.effort.increase')
  if (
    effortUpKey &&
    layoutStore.isCommandOffered('chat:effort-increase') &&
    matchesNuxtShortcut(e, effortUpKey)
  ) {
    e.preventDefault()
    e.stopPropagation()
    const result = chatStore.cycleEffort(1)
    if (result) toast.add({ title: `Effort: ${result.label}`, icon: 'i-lucide-brain' })
    else toast.add({ title: 'Selected agent has no adjustable effort', icon: 'i-lucide-brain' })
    return
  }

  const effortDownKey = resolve('chat.effort.decrease')
  if (
    effortDownKey &&
    layoutStore.isCommandOffered('chat:effort-decrease') &&
    matchesNuxtShortcut(e, effortDownKey)
  ) {
    e.preventDefault()
    e.stopPropagation()
    const result = chatStore.cycleEffort(-1)
    if (result) toast.add({ title: `Effort: ${result.label}`, icon: 'i-lucide-brain' })
    else toast.add({ title: 'Selected agent has no adjustable effort', icon: 'i-lucide-brain' })
    return
  }

  const fafoKey = resolve('chat.fafo.toggle')
  if (
    fafoKey &&
    layoutStore.isCommandOffered('chat:toggle-fafo') &&
    matchesNuxtShortcut(e, fafoKey)
  ) {
    e.preventDefault()
    e.stopPropagation()
    const on = chatStore.toggleFafo()
    toast.add({
      title: on ? 'FAFO ON — next kickoff runs on the current branch, no worktree' : 'FAFO off',
      icon: 'i-lucide-bomb',
      color: on ? 'warning' : 'neutral'
    })
    return
  }

  const freshKey = resolve('chat.freshMode.toggle')
  if (freshKey && matchesNuxtShortcut(e, freshKey)) {
    e.preventDefault()
    e.stopPropagation()
    const on = chatStore.toggleFresh()
    toast.add({
      title: on ? 'Fresh Mode ON — every send starts a new conversation' : 'Fresh Mode off',
      icon: 'i-lucide-sparkles',
      color: on ? 'primary' : 'neutral'
    })
    return
  }

  // Push the next queued chat message past the running turn. Only swallows the
  // key when something is actually queued, so the binding stays free otherwise.
  const queuePushKey = resolve('chat.queue.pushNext')
  if (queuePushKey && matchesNuxtShortcut(e, queuePushKey)) {
    if (chatStore.requestQueuePush()) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
  }

  const speakKey = resolve('chat.speech.speakMessage')
  if (speakKey && matchesNuxtShortcut(e, speakKey)) {
    const speechOn =
      (settingsStore.get('chat.speech.enabled') as boolean) &&
      (settingsStore.get('chat.speech.tts.enabled') as boolean)
    if (speechOn) {
      const agentMsgs = chatStore.messages.filter((m) => m.role === 'agent')
      const last = agentMsgs[agentMsgs.length - 1]
      if (last) {
        e.preventDefault()
        e.stopPropagation()
        void speech.speak(speakableText(last.content), last.id)
        return
      }
    }
  }

  const stopSpeechKey = resolve('chat.speech.stop')
  if (stopSpeechKey && matchesNuxtShortcut(e, stopSpeechKey)) {
    if (speech.isSpeaking()) {
      e.preventDefault()
      e.stopPropagation()
      speech.stop()
      return
    }
  }

  const dictateKey = resolve('chat.speech.dictate')
  if (dictateKey && matchesNuxtShortcut(e, dictateKey)) {
    if (dictation.isEnabled()) {
      e.preventDefault()
      e.stopPropagation()
      void dictation.toggle()
      return
    }
  }

  const previewReloadKey = resolve('preview.reload')
  if (previewReloadKey && matchesNuxtShortcut(e, previewReloadKey)) {
    e.preventDefault()
    e.stopPropagation()
    const projectRoot = resolvePreviewRoot()
    if (projectRoot) {
      const session = previewSessionsStore.sessionForProject(projectRoot)
      if (session?.status === 'ready') {
        window.api.previewSendCommand(session.id, 'Page.reload')
      }
    }
    return
  }

  // Preview page zoom (Ctrl+Alt + = / - / 0 by default). When the embedded
  // page itself has focus, main handles these on the view directly.
  const previewZoomKeys: Array<
    ['preview.zoomIn' | 'preview.zoomOut' | 'preview.zoomReset', 'in' | 'out' | 'reset']
  > = [
    ['preview.zoomIn', 'in'],
    ['preview.zoomOut', 'out'],
    ['preview.zoomReset', 'reset']
  ]
  for (const [action, direction] of previewZoomKeys) {
    const binding = resolve(action)
    if (!binding || !matchesNuxtShortcut(e, binding)) continue
    e.preventDefault()
    e.stopPropagation()
    const projectRoot = resolvePreviewRoot()
    const session = projectRoot ? previewSessionsStore.sessionForProject(projectRoot) : null
    if (session) {
      if (direction === 'reset') previewSessionsStore.setZoom(session.id, 1)
      else previewSessionsStore.stepZoom(session.id, direction)
    }
    return
  }

  // Panel navigation & toggles — capture phase so they work inside the editor/xterm/inputs
  const api = dockviewApi.value
  if (api) {
    const nextTabKey = resolve('panel.nextTab')
    if (nextTabKey && matchesNuxtShortcut(e, nextTabKey)) {
      e.preventDefault()
      e.stopPropagation()
      layoutStore.cycleTab(1)
      return
    }

    const prevTabKey = resolve('panel.previousTab')
    if (prevTabKey && matchesNuxtShortcut(e, prevTabKey)) {
      e.preventDefault()
      e.stopPropagation()
      layoutStore.cycleTab(-1)
      return
    }

    const nextGroupKey = resolve('panel.nextGroup')
    if (nextGroupKey && matchesNuxtShortcut(e, nextGroupKey)) {
      e.preventDefault()
      e.stopPropagation()
      layoutStore.cycleGroup(1)
      return
    }

    const prevGroupKey = resolve('panel.previousGroup')
    if (prevGroupKey && matchesNuxtShortcut(e, prevGroupKey)) {
      e.preventDefault()
      e.stopPropagation()
      layoutStore.cycleGroup(-1)
      return
    }

    // Panel toggle shortcuts
    const terminalToggle = resolve('terminal.toggle')
    if (terminalToggle && matchesNuxtShortcut(e, terminalToggle)) {
      e.preventDefault()
      e.stopPropagation()
      const opening = !layoutStore.isPanelOpen('terminal')
      layoutStore.togglePanel('terminal')
      if (opening) {
        if (terminalStore.allTabs.length === 0) {
          terminalStore.openTab({ cwd: terminalStore.resolveNewTerminalCwd(), pending: true })
        } else {
          terminalStore.pendingFocusTabId = terminalStore.activeTabId
        }
      }
      return
    }

    const panelToggles: Array<[ShortcutAction, string]> = [
      ['fileExplorer.toggle', 'explorer'],
      ['fileExplorer.toggleAlt', 'explorer'],
      ['agents.toggle', 'agents'],
      ['git.toggle', 'git'],
      ['history.toggle', 'history'],
      ['prose.toggle', 'prose'],
      ['editor.toggle', 'editor'],
      ['preview.toggle', 'preview'],
      ['insights.toggle', 'insights']
    ]
    for (const [action, panelId] of panelToggles) {
      const key = resolve(action)
      if (key && matchesNuxtShortcut(e, key)) {
        e.preventDefault()
        e.stopPropagation()
        layoutStore.togglePanel(panelId)
        return
      }
    }

    // Opens rather than toggles: the inbox is where approvals wait.
    const familiarInboxKey = resolve('familiar.openInbox')
    if (familiarInboxKey && matchesNuxtShortcut(e, familiarInboxKey)) {
      e.preventDefault()
      e.stopPropagation()
      openFamiliarInbox()
      return
    }
    const familiarTellKey = resolve('familiar.tell')
    if (familiarTellKey && matchesNuxtShortcut(e, familiarTellKey)) {
      e.preventDefault()
      e.stopPropagation()
      openTellFamiliar()
      return
    }
  }

  // ── Chord leader check (after all single-key shortcuts) ──────────────
  const chordMap = getChordMap()
  if (chordMap.has(binding)) {
    e.preventDefault()
    e.stopPropagation()
    chordPending = {
      firstKey: binding,
      timeout: setTimeout(() => {
        chordPending = null
      }, 1500)
    }
  }
}

// ── Bubble-phase shortcuts (non-palette) ──────────────────────────────────

defineShortcuts(
  computed(() => {
    const map: Record<string, () => void> = {}

    // Panel toggle shortcuts are now in the capture-phase handler above.

    const projOpen = resolve('project.open')
    if (projOpen) map[projOpen] = () => handleOpenFolder()

    const projOpenAlt = resolve('project.openAlt')
    if (projOpenAlt) map[projOpenAlt] = () => handleOpenFolder()

    const presetOrchestration = resolve('preset.orchestration')
    if (presetOrchestration)
      map[presetOrchestration] = () => layoutStore.applyPreset('Orchestration')

    const presetMinimal = resolve('preset.minimal')
    if (presetMinimal) map[presetMinimal] = () => layoutStore.applyPreset('Minimal')

    const presetWriting = resolve('preset.writing')
    if (presetWriting) map[presetWriting] = () => layoutStore.applyPreset('Writing')

    const presetDesigner = resolve('preset.designer')
    if (presetDesigner) map[presetDesigner] = () => layoutStore.applyPreset('Designer')

    const presetAgentic = resolve('preset.agentic')
    if (presetAgentic) map[presetAgentic] = () => layoutStore.applyPreset('Agentic')

    const toggleMode = resolve('layout.toggleMode')
    if (toggleMode && layoutStore.editorModeAllowed)
      map[toggleMode] = () => void layoutStore.toggleWorkspaceMode()

    const reloadWidgets = resolve('widgets.reload')
    if (reloadWidgets) map[reloadWidgets] = () => void useWidgetStore().reloadExternalWidgets()

    const noctaliaSettings = resolve('appearance.noctaliaSettings')
    if (noctaliaSettings && window.api.platform === 'linux') {
      map[noctaliaSettings] = () => openSettingsAt({ section: 'appearance', query: 'color source' })
    }

    const toggleColorMode = resolve('appearance.toggleColorMode')
    if (toggleColorMode) {
      map[toggleColorMode] = () => {
        const next = resolvedColorMode.value === 'dark' ? 'light' : 'dark'
        void settingsStore.set('appearance.colorMode', next)
      }
    }

    return map
  })
)
</script>
