<template>
  <UApp>
    <TopMenu />

    <!-- Main layout: file explorer + content, clears BottomBar -->
    <div
      class="fixed inset-x-0 flex overflow-hidden"
      :style="{ top: 'var(--ui-header-height)', bottom: store.currentProject ? '1.5rem' : '0px' }"
    >
      <!-- Left: File Explorer sidebar -->
      <div
        v-if="store.isFileExplorerOpen"
        class="shrink-0 flex flex-col"
        :style="{ width: store.fileExplorerWidth + 'px' }"
      >
        <FileExplorer />
      </div>

      <!-- Explorer resize handle — sibling in flex row, sits right of scrollbar -->
      <div
        v-if="store.isFileExplorerOpen"
        class="w-2 shrink-0 cursor-ew-resize flex items-center justify-center hover:bg-primary/20 active:bg-primary/30 border-x border-default"
        @mousedown="startExplorerResize"
      >
        <div class="h-8 w-0.5 rounded-full bg-muted" />
      </div>

      <!-- Center: main content column -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- Main view -->
        <div
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
          @mousedown="terminalIsActive = false"
        >
          <RouterView />
        </div>

        <!-- Bottom: Terminal panel (vertically resizable) -->
        <div
          v-if="store.isTerminalPanelOpen"
          class="relative shrink-0 flex flex-col"
          :style="{ height: store.terminalPanelHeight + 'px' }"
          @mousedown="terminalIsActive = true"
        >
          <div
            class="absolute top-0 left-0 right-0 h-2 cursor-ns-resize hover:bg-primary/20 active:bg-primary/30 shrink-0 -translate-y-1/2 z-10 flex items-center justify-center"
            @mousedown="startTerminalResize"
          >
            <div class="w-8 h-0.5 rounded-full bg-muted" />
          </div>
          <div class="flex-1 min-h-0 flex flex-col border-t border-default pt-2">
            <TerminalPaneGroup />
          </div>
        </div>
      </div>

      <!-- Timeline resize handle -->
      <div
        v-if="store.isTimelinePanelOpen"
        class="w-2 shrink-0 cursor-ew-resize flex items-center justify-center hover:bg-primary/20 active:bg-primary/30 border-x border-default"
        @mousedown="startTimelineResize"
      >
        <div class="h-8 w-0.5 rounded-full bg-muted" />
      </div>

      <!-- Right: Timeline panel -->
      <div
        v-if="store.isTimelinePanelOpen"
        class="shrink-0 flex flex-col"
        :style="{ width: store.timelinePanelWidth + 'px' }"
      >
        <TimelinePanel />
      </div>
    </div>

    <!-- BottomBar: fixed at window bottom, full width (VSCode-style) -->
    <BottomBar v-if="store.currentProject" />

    <!-- Command Palette (CMND-02) -->
    <CommandPalette v-model="isCommandPaletteOpen" :mode="commandPaletteMode" />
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
import TerminalPaneGroup from './components/TerminalPaneGroup.vue'
import TimelinePanel from './components/timeline/TimelinePanel.vue'

const store = useAppStore()
const gitStore = useGitStore()
const codeStore = useCodeStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const router = useRouter()
const route = useRoute()
const { openFolder } = useDialog()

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
const isResizing = ref(false)
const isExplorerResizing = ref(false)
const isTimelineResizing = ref(false)

function getProjectFolderName(path: string): string {
  const segments = path.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? path
}

watch(
  () => store.currentProject,
  (project) => {
    const title = project ? getProjectFolderName(project.path) : 'allUrBase'
    window.api.setWindowTitle(title)
    // Load persisted timeline history when project opens
    if (project) {
      timelineStore.loadPersistedHistory(project.path)
    }
  },
  { immediate: true }
)

function startTerminalResize(e: MouseEvent): void {
  e.preventDefault()
  isResizing.value = true
  document.body.style.cursor = 'ns-resize'
  document.body.style.userSelect = 'none'
}

function startExplorerResize(e: MouseEvent): void {
  e.preventDefault()
  isExplorerResizing.value = true
  document.body.style.cursor = 'ew-resize'
  document.body.style.userSelect = 'none'
}

function startTimelineResize(e: MouseEvent): void {
  e.preventDefault()
  isTimelineResizing.value = true
  document.body.style.cursor = 'ew-resize'
  document.body.style.userSelect = 'none'
}

function onMouseMove(e: MouseEvent): void {
  if (isResizing.value) {
    store.setTerminalPanelHeight(store.terminalPanelHeight - e.movementY, window.innerHeight * 0.9)
  }
  if (isExplorerResizing.value) {
    store.setFileExplorerWidth(store.fileExplorerWidth + e.movementX)
  }
  if (isTimelineResizing.value) {
    // Dragging the left edge of the panel: moving left = wider, moving right = narrower
    store.setTimelinePanelWidth(store.timelinePanelWidth - e.movementX)
  }
}

function onMouseUp(): void {
  // Persist timeline panel width on resize end
  if (isTimelineResizing.value) {
    settingsStore.set('timeline.panelWidth', store.timelinePanelWidth)
  }
  isResizing.value = false
  isExplorerResizing.value = false
  isTimelineResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

const { unsubscribe: unsubscribeReviewBridge } = useReviewBridge()
const settingsStore = useSettingsStore()
const editorFontFamily = computed(() => settingsStore.get('editor.fontFamily'))
const editorFontSize = computed(() => settingsStore.get('editor.fontSize'))

watch([editorFontFamily, editorFontSize], ([ff, fs]) => codeStore.applyFontOptions(ff, fs))

let unsubscribeProjectReopen: (() => void) | null = null
let unsubscribeCloseTab: (() => void) | null = null
let unsubscribeSettingsOpenFile: (() => void) | null = null
let unsubscribeGitChanged: (() => void) | null = null
let unsubscribeFsChanged: (() => void) | null = null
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
  // Restore timeline panel state from settings
  store.isTimelinePanelOpen = settingsStore.get('timeline.panelOpen') as boolean
  store.timelinePanelWidth = settingsStore.get('timeline.panelWidth') as number
  initSettingsListener()
  useThemeSync()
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
