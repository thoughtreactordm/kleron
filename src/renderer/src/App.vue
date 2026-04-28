<template>
  <UApp :toaster="toasterConfig">
    <UTheme :ui="appearanceTheme">
      <template v-if="appReady">
        <TopMenu />

        <!-- Panel-based layout when a project is open -->
        <div
          v-if="store.currentProject && route.path !== '/settings'"
          class="fixed inset-x-0 overflow-hidden"
          :style="contentStyle"
        >
          <PanelHost />
        </div>

        <!-- Route-based views (welcome, settings) -->
        <div
          v-else
          class="fixed inset-x-0 overflow-hidden"
          :style="contentStyle"
        >
          <RouterView />
        </div>

        <BottomBar v-if="store.currentProject" />

        <CommandPalette
          v-model="isCommandPaletteOpen"
          :mode="commandPaletteMode"
        />

        <RemoteControlModal
          v-model:open="rcModalOpen"
          :url="rcModalUrl"
        />

        <BrutalOverlay />
      </template>
    </UTheme>
  </UApp>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useGitStore } from '@renderer/stores/git'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useTimelineStore } from '@renderer/stores/timeline'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useDialog } from '@renderer/composables/useDialog'
import { useSettingsStore, initSettingsListener } from '@renderer/stores/settings'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useThemeSync } from '@renderer/composables/useThemeSync'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { usePanelCommands } from '@renderer/composables/usePanelCommands'
import { useContextCommands } from '@renderer/composables/useContextCommands'
import { usePreviewCommands } from '@renderer/composables/usePreviewCommands'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import CommandPalette from './components/CommandPalette.vue'
import TopMenu from './components/TopMenu.vue'
import PanelHost from './components/layout/PanelHost.vue'
import BottomBar from './components/layout/BottomBar.vue'
import RemoteControlModal from './components/RemoteControlModal.vue'
import BrutalOverlay from './components/BrutalOverlay.vue'
import { UI_DRESSINGS } from './theme/appearanceDressings'
import { registerBuiltinWidgets } from './widgets/builtins'
import { useWidgetStore } from '@renderer/stores/widgets'

const appReady = ref(false)
const store = useAppStore()
const chatStore = useChatStore()
const gitStore = useGitStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const layoutStore = useLayoutStore()
const previewSessionsStore = usePreviewSessionsStore()
const settingsStore = useSettingsStore()
const wellbeingStore = useWellbeingStore()
const contextCardsStore = useContextCardsStore()
const router = useRouter()
const route = useRoute()
const { openFolder } = useDialog()

const contentStyle = computed(() => ({
  top: 'var(--ui-header-height)',
  bottom: store.currentProject ? '1.5rem' : '0px'
}))

const appearanceTheme = computed(() => UI_DRESSINGS[settingsStore.get('appearance.visualStyle')])

const toasterConfig = computed(() => ({
  position: settingsStore.get('wellbeing.toastPosition')
}))

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  await store.openProject(project)
  router.push('/welcome')
}

function getProjectFolderName(path: string): string {
  const segments = path.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? path
}

watch(
  () => store.currentProject,
  (project) => {
    const title = project ? getProjectFolderName(project.path) : 'allUrBase'
    window.api.setWindowTitle(title)
  },
  { immediate: true }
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
let unsubscribeFsChanged: (() => void) | null = null
let unsubscribeRemoteControlUrl: (() => void) | null = null
let fsGitRefreshTimer: ReturnType<typeof setTimeout> | null = null

function handleBeforeUnload(): void {
  timelineStore.flushPersist()
  wellbeingStore.flushPersist()
}

onMounted(async () => {
  document.addEventListener('keydown', handleCaptureKeydown, { capture: true })
  window.addEventListener('beforeunload', handleBeforeUnload)

  unsubscribeProjectReopen = window.api.onProjectReopen((path: string) => {
    if (store.currentProject?.path === path) return
    const name = getProjectFolderName(path)
    store.openProject({ path, name }).then(() => router.push('/welcome'))
  })
  unsubscribeGitChanged = window.api.onGitChanged(() => gitStore.refresh())
  unsubscribeFsChanged = window.api.onFsChanged(() => {
    if (fsGitRefreshTimer !== null) clearTimeout(fsGitRefreshTimer)
    fsGitRefreshTimer = setTimeout(() => {
      fsGitRefreshTimer = null
      gitStore.refresh()
    }, 500)
  })
  unsubscribeRemoteControlUrl = window.api.onRemoteControlUrl(({ id, url }) => {
    terminalStore.setRemoteControlUrl(id, url)
    rcModalUrl.value = url
    rcModalOpen.value = true
  })

  try {
    const startupPath = await window.api.getStartupProject()
    if (startupPath) {
      const name = getProjectFolderName(startupPath)
      await store.openProject({ path: startupPath, name })
    }
  } catch {
    // Startup project failed to load — fall through to welcome view
  }

  initStdoutParser()
  await settingsStore.hydrate()
  await wellbeingStore.hydrate()
  await layoutStore.hydrate()
  initSettingsListener()
  useThemeSync()
  chatStore.init()
  registerBuiltinWidgets()
  useWidgetStore().loadExternalWidgets()
  usePanelCommands()
  useContextCommands()
  usePreviewCommands()
  previewSessionsStore.subscribeEvents()

  appReady.value = true
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleCaptureKeydown, { capture: true })
  window.removeEventListener('beforeunload', handleBeforeUnload)
  destroyStdoutParser()
  wellbeingStore.dispose()
  unsubscribeProjectReopen?.()
  unsubscribeGitChanged?.()
  unsubscribeFsChanged?.()
  if (fsGitRefreshTimer !== null) clearTimeout(fsGitRefreshTimer)
  unsubscribeRemoteControlUrl?.()
})

const { resolve } = useShortcuts()

const isCommandPaletteOpen = ref(false)
const commandPaletteMode = ref<'file' | 'command' | 'terminal' | 'chat'>('file')

// ── Capture-phase shortcut listener ───────────────────────────────────────
// Nuxt UI's defineShortcuts uses bubble-phase document listeners, so embedded
// widgets (Monaco, xterm) consume keydown events before the app sees them.
// This capture-phase listener intercepts command palette shortcuts before any
// child element can swallow them.

function matchesNuxtShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (!shortcut) return false
  const parts = shortcut.toLowerCase().split('_')
  const key = parts.pop()!
  const mods = new Set(parts)
  const isMac = /Mac/.test(navigator.platform)
  if ((isMac ? e.metaKey : e.ctrlKey) !== mods.has('ctrl')) return false
  if (e.shiftKey !== mods.has('shift')) return false
  if (e.altKey !== mods.has('alt')) return false
  return e.key.toLowerCase() === key
}

function handleCaptureKeydown(e: KeyboardEvent): void {
  const cmdToggleKey = resolve('commandPalette.toggle')
  if (cmdToggleKey && matchesNuxtShortcut(e, cmdToggleKey)) {
    e.preventDefault()
    e.stopPropagation()
    commandPaletteMode.value = 'command'
    isCommandPaletteOpen.value = true
    return
  }

  const cmdFileKey = resolve('commandPalette.fileSearch')
  if (cmdFileKey && matchesNuxtShortcut(e, cmdFileKey)) {
    e.preventDefault()
    e.stopPropagation()
    commandPaletteMode.value = 'file'
    isCommandPaletteOpen.value = true
    return
  }

  const cmdTerminalKey = resolve('commandPalette.terminalRun')
  if (cmdTerminalKey && matchesNuxtShortcut(e, cmdTerminalKey)) {
    e.preventDefault()
    e.stopPropagation()
    commandPaletteMode.value = 'terminal'
    isCommandPaletteOpen.value = true
    return
  }

  const cmdChatKey = resolve('commandPalette.chatRun')
  if (cmdChatKey && matchesNuxtShortcut(e, cmdChatKey)) {
    e.preventDefault()
    e.stopPropagation()
    commandPaletteMode.value = 'chat'
    isCommandPaletteOpen.value = true
    return
  }

  const f1Key = resolve('commandPalette.f1')
  if (f1Key && matchesNuxtShortcut(e, f1Key)) {
    e.preventDefault()
    e.stopPropagation()
    commandPaletteMode.value = 'command'
    isCommandPaletteOpen.value = true
    return
  }

  // Panel navigation — capture phase so Monaco/xterm don't consume these
  const api = dockviewApi.value
  if (!api) return

  const nextTabKey = resolve('panel.nextTab')
  if (nextTabKey && matchesNuxtShortcut(e, nextTabKey)) {
    e.preventDefault()
    e.stopPropagation()
    const group = api.activeGroup
    if (group && group.panels.length > 1 && group.activePanel) {
      const idx = group.panels.indexOf(group.activePanel)
      group.panels[(idx + 1) % group.panels.length].api.setActive()
    }
    return
  }

  const prevTabKey = resolve('panel.previousTab')
  if (prevTabKey && matchesNuxtShortcut(e, prevTabKey)) {
    e.preventDefault()
    e.stopPropagation()
    const group = api.activeGroup
    if (group && group.panels.length > 1 && group.activePanel) {
      const idx = group.panels.indexOf(group.activePanel)
      group.panels[(idx - 1 + group.panels.length) % group.panels.length].api.setActive()
    }
    return
  }

  const nextGroupKey = resolve('panel.nextGroup')
  if (nextGroupKey && matchesNuxtShortcut(e, nextGroupKey)) {
    e.preventDefault()
    e.stopPropagation()
    api.moveToNext()
    return
  }

  const prevGroupKey = resolve('panel.previousGroup')
  if (prevGroupKey && matchesNuxtShortcut(e, prevGroupKey)) {
    e.preventDefault()
    e.stopPropagation()
    api.moveToPrevious()
    return
  }
}

// ── Bubble-phase shortcuts (non-palette) ──────────────────────────────────

defineShortcuts(
  computed(() => {
    const map: Record<string, () => void> = {}

    const terminalToggle = resolve('terminal.toggle')
    if (terminalToggle)
      map[terminalToggle] = () => {
        const opening = !layoutStore.isPanelOpen('terminal')
        layoutStore.togglePanel('terminal')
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
        layoutStore.togglePanel('timeline')
      }

    const feToggle = resolve('fileExplorer.toggle')
    if (feToggle) map[feToggle] = () => layoutStore.togglePanel('explorer')

    const feToggleAlt = resolve('fileExplorer.toggleAlt')
    if (feToggleAlt) map[feToggleAlt] = () => layoutStore.togglePanel('explorer')

    const gitToggle = resolve('git.toggle')
    if (gitToggle) map[gitToggle] = () => layoutStore.togglePanel('git')

    const mdToggle = resolve('markdown.toggle')
    if (mdToggle) map[mdToggle] = () => layoutStore.togglePanel('markdown')

    const editorToggle = resolve('editor.toggle')
    if (editorToggle) map[editorToggle] = () => layoutStore.togglePanel('editor')

    const previewToggle = resolve('preview.toggle')
    if (previewToggle) map[previewToggle] = () => layoutStore.togglePanel('preview')

    const insightsToggle = resolve('insights.toggle')
    if (insightsToggle) map[insightsToggle] = () => layoutStore.togglePanel('insights')

    const projOpen = resolve('project.open')
    if (projOpen) map[projOpen] = () => handleOpenFolder()

    const projOpenAlt = resolve('project.openAlt')
    if (projOpenAlt) map[projOpenAlt] = () => handleOpenFolder()

    const ccClearAll = resolve('contextCards.clearAll')
    if (ccClearAll) map[ccClearAll] = () => contextCardsStore.clearAll()

    const presetPlanning = resolve('preset.planning')
    if (presetPlanning) map[presetPlanning] = () => layoutStore.applyPreset('Planning')

    const presetBuilding = resolve('preset.building')
    if (presetBuilding) map[presetBuilding] = () => layoutStore.applyPreset('Building')

    const presetDebugging = resolve('preset.debugging')
    if (presetDebugging) map[presetDebugging] = () => layoutStore.applyPreset('Debugging')

    const presetReview = resolve('preset.review')
    if (presetReview) map[presetReview] = () => layoutStore.applyPreset('Review')

    return map
  })
)
</script>
