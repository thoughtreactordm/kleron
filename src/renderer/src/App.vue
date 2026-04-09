<template>
  <UApp>
    <TopMenu />

    <!-- Main layout: CSS Grid with dynamic terminal placement -->
    <div
      class="fixed inset-x-0 grid overflow-hidden"
      :style="mainGridStyle"
    >
      <!-- File Explorer -->
      <div
        v-if="store.isFileExplorerOpen"
        class="flex flex-col overflow-hidden min-h-0"
        style="grid-area: explorer"
      >
        <FileExplorer />
      </div>

      <!-- Explorer resize handle -->
      <ResizeHandle
        v-if="store.isFileExplorerOpen"
        direction="horizontal"
        style="grid-area: explorerHandle"
        @resize-start="activeResize = 'explorer'"
      />

      <!-- Center: main content -->
      <div
        class="flex min-h-0 flex-col overflow-hidden"
        style="grid-area: center"
        @mousedown="terminalIsActive = false"
      >
        <RouterView />
      </div>

      <!-- Timeline resize handle -->
      <ResizeHandle
        v-if="store.isTimelinePanelOpen"
        direction="horizontal"
        style="grid-area: timelineHandle"
        @resize-start="activeResize = 'timeline'"
      />

      <!-- Timeline panel -->
      <div
        v-if="store.isTimelinePanelOpen"
        class="flex flex-col overflow-hidden min-h-0"
        style="grid-area: timeline"
      >
        <TimelinePanel />
      </div>

      <!-- Terminal resize handle -->
      <ResizeHandle
        v-if="store.isTerminalPanelOpen && !store.terminalFullscreen"
        direction="vertical"
        style="grid-area: terminalHandle"
        @resize-start="activeResize = 'terminal'"
      />

      <!-- Terminal panel -->
      <div
        v-if="store.isTerminalPanelOpen"
        class="flex flex-col overflow-hidden min-h-0"
        style="grid-area: terminal"
        @mousedown="terminalIsActive = true"
      >
        <TerminalPaneGroup />
      </div>
    </div>

    <!-- BottomBar: fixed at window bottom, full width (VSCode-style) -->
    <BottomBar v-if="store.currentProject" />

    <!-- Command Palette (CMND-02) -->
    <CommandPalette v-model="isCommandPaletteOpen" :mode="commandPaletteMode" />

    <!-- Remote Control QR modal -->
    <RemoteControlModal v-model:open="rcModalOpen" :url="rcModalUrl" />
  </UApp>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useCodeStore } from '@renderer/stores/code'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useTimelineStore } from '@renderer/stores/timeline'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useDialog } from '@renderer/composables/useDialog'
import { useReviewBridge } from '@renderer/composables/useReviewBridge'
import {
  useSettingsStore,
  initSettingsListener,
  setSettingsFilePath
} from '@renderer/stores/settings'
import { useThemeSync } from '@renderer/composables/useThemeSync'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import { basename } from 'path-browserify'
import CommandPalette from './components/CommandPalette.vue'
import TopMenu from './components/TopMenu.vue'
import FileExplorer from './components/FileExplorer.vue'
import BottomBar from './components/layout/BottomBar.vue'
import ResizeHandle from './components/layout/ResizeHandle.vue'
import TerminalPaneGroup from './components/TerminalPaneGroup.vue'
import TimelinePanel from './components/timeline/TimelinePanel.vue'
import RemoteControlModal from './components/RemoteControlModal.vue'

const store = useAppStore()
const gitStore = useGitStore()
const codeStore = useCodeStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const previewSessionsStore = usePreviewSessionsStore()
const settingsStore = useSettingsStore()
const router = useRouter()
const route = useRoute()
const { openFolder } = useDialog()

// Terminal panel layout setting
const panelLayout = computed(
  () => settingsStore.get('terminal.panelLayout') as string
)

const mainGridStyle = computed(() => {
  const explorerOpen = store.isFileExplorerOpen
  const timelineOpen = store.isTimelinePanelOpen
  const terminalOpen = store.isTerminalPanelOpen
  const terminalFullscreen = store.terminalFullscreen

  // Columns: explorer | handle | center (1fr) | handle | timeline
  const explorerCol = explorerOpen ? `${store.fileExplorerWidth}px` : '0'
  const explorerHandleCol = explorerOpen ? '0.5rem' : '0'
  const timelineHandleCol = timelineOpen ? '0.5rem' : '0'
  const timelineCol = timelineOpen ? `${store.timelinePanelWidth}px` : '0'
  const gridTemplateColumns = `${explorerCol} ${explorerHandleCol} 1fr ${timelineHandleCol} ${timelineCol}`

  if (terminalOpen && terminalFullscreen) {
    return {
      top: 'var(--ui-header-height)',
      bottom: store.currentProject ? '1.5rem' : '0px',
      gridTemplateColumns: '0px 0px 1fr 0px 0px',
      gridTemplateRows: '0px 0px 1fr',
      gridTemplateAreas:
        '"explorer explorerHandle center timelineHandle timeline" ' +
        '"terminalHandle terminalHandle terminalHandle terminalHandle terminalHandle" ' +
        '"terminal terminal terminal terminal terminal"'
    }
  }

  // Rows: content (1fr) + optional terminal handle + terminal
  const gridTemplateRows = terminalOpen
    ? `1fr 0.5rem ${store.terminalPanelHeight}px`
    : '1fr'

  // Grid areas — terminal handle + terminal placement depends on layout mode
  let gridTemplateAreas: string
  const contentRow = '"explorer explorerHandle center timelineHandle timeline"'

  if (!terminalOpen) {
    gridTemplateAreas = contentRow
  } else {
    const layout = panelLayout.value
    let handleRow: string
    let terminalRow: string
    switch (layout) {
      case 'contain':
        handleRow = '"explorer explorerHandle terminalHandle timelineHandle timeline"'
        terminalRow = '"explorer explorerHandle terminal timelineHandle timeline"'
        break
      case 'push-explorer':
        handleRow = '"terminalHandle terminalHandle terminalHandle timelineHandle timeline"'
        terminalRow = '"terminal terminal terminal timelineHandle timeline"'
        break
      case 'push-timeline':
        handleRow = '"explorer explorerHandle terminalHandle terminalHandle terminalHandle"'
        terminalRow = '"explorer explorerHandle terminal terminal terminal"'
        break
      case 'full-bottom':
      default:
        handleRow = '"terminalHandle terminalHandle terminalHandle terminalHandle terminalHandle"'
        terminalRow = '"terminal terminal terminal terminal terminal"'
        break
    }
    gridTemplateAreas = `${contentRow} ${handleRow} ${terminalRow}`
  }

  return {
    top: 'var(--ui-header-height)',
    bottom: store.currentProject ? '1.5rem' : '0px',
    gridTemplateColumns,
    gridTemplateRows,
    gridTemplateAreas
  }
})

// Tracks whether keyboard shortcuts should target the terminal panel.
// Set to true when the panel opens or is clicked; cleared when clicking the main view or panel closes.
const terminalIsActive = ref(false)
watch(
  () => store.isTerminalPanelOpen,
  (open) => {
    terminalIsActive.value = open
  }
)

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  await store.openProject(project)
  router.push('/')
}
const activeResize = ref<'terminal' | 'explorer' | 'timeline' | null>(null)

function getProjectFolderName(path: string): string {
  const segments = path.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? path
}

watch(
  () => store.currentProject,
  (project) => {
    const title = project ? getProjectFolderName(project.path) : 'allUrBase'
    window.api.setWindowTitle(title)
    if (project) {
      // Load persisted timeline history when project opens
      timelineStore.loadPersistedHistory(project.path)
      // Auto-open timeline panel if the startup setting is enabled
      if (settingsStore.get('startup.openTimeline')) {
        store.isTimelinePanelOpen = true
        settingsStore.set('timeline.panelOpen', true)
      }
    } else {
      // Close timeline on welcome screen
      store.isTimelinePanelOpen = false
    }
  },
  { immediate: true }
)

function onMouseMove(e: MouseEvent): void {
  switch (activeResize.value) {
    case 'terminal':
      store.setTerminalPanelHeight(store.terminalPanelHeight - e.movementY, window.innerHeight * 0.9)
      break
    case 'explorer':
      store.setFileExplorerWidth(store.fileExplorerWidth + e.movementX)
      break
    case 'timeline':
      store.setTimelinePanelWidth(store.timelinePanelWidth - e.movementX)
      break
  }
}

function onMouseUp(): void {
  if (activeResize.value === 'timeline') {
    settingsStore.set('timeline.panelWidth', store.timelinePanelWidth)
  }
  activeResize.value = null
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

const { unsubscribe: unsubscribeReviewBridge } = useReviewBridge()
const editorFontFamily = computed(() => settingsStore.get('editor.fontFamily'))
const editorFontSize = computed(() => settingsStore.get('editor.fontSize'))

watch([editorFontFamily, editorFontSize], ([ff, fs]) => codeStore.applyFontOptions(ff, fs))

// Remote-control QR modal state
const rcModalOpen = ref(false)
const rcModalUrl = ref('')

// Watch for requests from TerminalPanel to re-show the QR modal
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
let unsubscribeCloseTab: (() => void) | null = null
let unsubscribeSettingsOpenFile: (() => void) | null = null
let unsubscribeGitChanged: (() => void) | null = null
let unsubscribeFsChanged: (() => void) | null = null
let unsubscribeRemoteControlUrl: (() => void) | null = null
let fsGitRefreshTimer: ReturnType<typeof setTimeout> | null = null

/** Best-effort flush of timeline persistence on window close.
 *  beforeunload cannot await async operations, so this is fire-and-forget.
 *  The 3s debounce in schedulePersist means events are usually already saved. */
function handleBeforeUnload(): void {
  timelineStore.flushPersist()
}

function handleCloseTab(): void {
  if (store.isTerminalPanelOpen && terminalIsActive.value) {
    const active = terminalStore.activeTabId
    if (active) {
      terminalStore.closeTab(active)
      if (terminalStore.allTabs.length === 0) {
        store.isTerminalPanelOpen = false // watcher will clear terminalIsActive
      }
      // terminalIsActive stays true so subsequent shortcuts keep targeting the terminal
    }
  } else if (route.path === '/code') {
    const active = codeStore.activeTabId
    if (active) codeStore.closeTab(active)
  }
}

onMounted(async () => {
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp)
  window.addEventListener('beforeunload', handleBeforeUnload)
  initStdoutParser()
  await settingsStore.hydrate()
  // Restore timeline panel width only; visibility is driven by the project watcher
  store.timelinePanelWidth = settingsStore.get('timeline.panelWidth') as number
  initSettingsListener()
  useThemeSync()
  // Subscribe to Builder Mode preview lifecycle events from main. Idempotent.
  previewSessionsStore.subscribeEvents()
  unsubscribeProjectReopen = window.api.onProjectReopen((path: string) => {
    const name = basename(path)
    store.openProject({ path, name }).then(() => router.push('/'))
  })
  unsubscribeCloseTab = window.api.onCloseTab(handleCloseTab)
  unsubscribeGitChanged = window.api.onGitChanged(() => gitStore.refresh())
  unsubscribeFsChanged = window.api.onFsChanged(() => {
    // File edits don't touch .git/index so git:changed never fires for them.
    // Debounce a git refresh here so isDirty updates after a save.
    if (fsGitRefreshTimer !== null) clearTimeout(fsGitRefreshTimer)
    fsGitRefreshTimer = setTimeout(() => {
      fsGitRefreshTimer = null
      gitStore.refresh()
    }, 500)
  })
  unsubscribeSettingsOpenFile = window.api.onSettingsOpenFile(
    (filePath: string, content: string) => {
      setSettingsFilePath(filePath)
      codeStore.openFile(filePath, content || '{}', 'json')
      router.push('/code')
    }
  )
  unsubscribeRemoteControlUrl = window.api.onRemoteControlUrl(({ id, url }) => {
    terminalStore.setRemoteControlUrl(id, url)
    rcModalUrl.value = url
    rcModalOpen.value = true
  })
})

onUnmounted(() => {
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  destroyStdoutParser()
  unsubscribeReviewBridge()
  unsubscribeProjectReopen?.()
  unsubscribeCloseTab?.()
  unsubscribeGitChanged?.()
  unsubscribeFsChanged?.()
  if (fsGitRefreshTimer !== null) clearTimeout(fsGitRefreshTimer)
  unsubscribeSettingsOpenFile?.()
  unsubscribeRemoteControlUrl?.()
})

const { resolve } = useShortcuts()

const isCommandPaletteOpen = ref(false)
const commandPaletteMode = ref<'file' | 'command'>('file')

defineShortcuts(
  computed(() => {
    const map: Record<string, () => void> = {}

    const terminalToggle = resolve('terminal.toggle')
    if (terminalToggle)
      map[terminalToggle] = () => {
        const opening = !store.isTerminalPanelOpen
        store.toggleTerminalPanel()
        if (opening) {
          if (terminalStore.allTabs.length === 0) {
            terminalStore.openTab({ cwd: store.currentProject?.path ?? '' })
          } else {
            terminalStore.pendingFocusTabId = terminalStore.activeTabId
          }
        }
      }

    const tlToggle = resolve('timeline.toggle')
    if (tlToggle)
      map[tlToggle] = () => {
        store.toggleTimelinePanel()
        settingsStore.set('timeline.panelOpen', store.isTimelinePanelOpen)
      }

    const feToggle = resolve('fileExplorer.toggle')
    if (feToggle) map[feToggle] = () => store.toggleFileExplorer()

    const feToggleAlt = resolve('fileExplorer.toggleAlt')
    if (feToggleAlt) map[feToggleAlt] = () => store.toggleFileExplorer()

    const projOpen = resolve('project.open')
    if (projOpen) map[projOpen] = () => handleOpenFolder()

    const projOpenAlt = resolve('project.openAlt')
    if (projOpenAlt) map[projOpenAlt] = () => handleOpenFolder()

    const cmdToggle = resolve('commandPalette.toggle')
    if (cmdToggle)
      map[cmdToggle] = () => {
        commandPaletteMode.value = 'command'
        isCommandPaletteOpen.value = true
      }

    const cmdFileSearch = resolve('commandPalette.fileSearch')
    if (cmdFileSearch)
      map[cmdFileSearch] = () => {
        commandPaletteMode.value = 'file'
        isCommandPaletteOpen.value = true
      }

    return map
  })
)
</script>
