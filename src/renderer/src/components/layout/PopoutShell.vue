<template>
  <UApp>
    <UTheme :ui="{}">
      <!-- Spaced mode: no Dockview here, so the shell carries the same rules itself: canvas behind
           the titlebar, and the panel as one outlined card inset by the gap, with no tab strip. -->
      <div class="popout-shell flex flex-col h-screen bg-default spaced:bg-canvas">
        <div
          class="popout-titlebar titlebar-inset h-[34px] bg-elevated select-none shrink-0 spaced:bg-canvas"
          style="-webkit-app-region: drag"
        >
          <div class="flex items-center h-full px-3 gap-2">
            <UIcon
              v-if="panelMeta?.icon"
              :name="panelMeta.icon"
              class="size-3.5 text-muted shrink-0"
            />
            <span class="text-xs font-medium text-default truncate">{{
              panelMeta?.title ?? panelId
            }}</span>

            <div
              class="ml-auto flex items-center gap-1"
              style="-webkit-app-region: no-drag"
            >
              <IconButton
                label="Dock back into the main window"
                icon="i-tabler-arrow-bar-to-left"
                size="xs"
                variant="ghost"
                color="neutral"
                :ui="{ base: 'opacity-60 hover:opacity-100' }"
                @click="dockBack"
              />
              <IconButton
                label="Close window"
                icon="i-tabler-x"
                size="xs"
                variant="ghost"
                color="neutral"
                :ui="{ base: 'opacity-60 hover:opacity-100' }"
                @click="closeWindow"
              />
            </div>
          </div>
        </div>

        <div
          class="flex-1 min-h-0 overflow-hidden spaced:mx-(--kleron-panel-gap-px) spaced:mb-(--kleron-panel-gap-px) spaced:rounded-xl spaced:border spaced:border-default spaced:bg-default"
        >
          <component
            :is="panelComponent"
            v-if="ready && panelComponent"
            :params="panelComponentParams"
          />
          <div
            v-else-if="ready"
            class="flex items-center justify-center h-full text-muted text-sm"
          >
            Unknown panel: {{ panelId }}
          </div>
        </div>
      </div>

      <CommandPalette
        v-model="commandPalette.isOpen"
        :mode="commandPalette.mode"
      />

      <GlobalContextMenu />

      <GlobalTooltip />
    </UTheme>
  </UApp>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { PANEL_METADATA } from '@shared/panels'
import { panelKind } from '@shared/panelId'
import type { Component } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore, initSettingsListener } from '@renderer/stores/settings'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useGitStore } from '@renderer/stores/git'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useCommandPaletteShortcuts } from '@renderer/composables/useCommandPaletteShortcuts'
import { useThemeSync } from '@renderer/composables/useThemeSync'
import { useDialogTrace } from '@renderer/composables/useDialogTrace'
import { useCatalogSync } from '@renderer/composables/useCatalogModels'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import CommandPalette from '../CommandPalette.vue'
import GlobalContextMenu from '../GlobalContextMenu.vue'
import GlobalTooltip from '../GlobalTooltip.vue'

import ChatPanel from '../panels/ChatPanel.vue'
import TerminalPanel from '../panels/TerminalPanel.vue'
import ChecksPanel from '../panels/checks/ChecksPanel.vue'
import { AgentsPanel, FileExplorerPanel, GitPanel } from './panelBody'
import HistoryPanel from '../panels/HistoryPanel.vue'
import EditorPanel from '../panels/EditorPanel.vue'
import ProsePanel from '../panels/ProsePanel.vue'
import WikiPanel from '../panels/wiki/WikiPanel.vue'
import PreviewPanel from '../panels/PreviewPanel.vue'
import InsightsPanel from '../panels/InsightsPanel.vue'
import WellbeingPanel from '../panels/WellbeingPanel.vue'
import SettingsPanel from '../panels/SettingsPanel.vue'
import KanbanPanel from '../panels/kanban/KanbanPanel.vue'
import KanbanCardPanel from '../panels/kanban/KanbanCardPanel.vue'
import { adoptVisibleSpace, isShown } from '@renderer/composables/spaceScope'

const PANEL_COMPONENTS: Record<string, Component> = {
  explorer: FileExplorerPanel,
  chat: ChatPanel,
  terminal: TerminalPanel,
  checks: ChecksPanel,
  agents: AgentsPanel,
  git: GitPanel,
  history: HistoryPanel,
  prose: ProsePanel,
  wiki: WikiPanel,
  editor: EditorPanel,
  preview: PreviewPanel,
  insights: InsightsPanel,
  wellbeing: WellbeingPanel,
  settings: SettingsPanel,
  kanban: KanbanPanel,
  kanbanCard: KanbanCardPanel
}

const props = defineProps<{ panelId: string }>()

// Command palette — its own per-window store instance keeps this pop-out's
// palette state independent of the main window's. Shortcuts register via the
// shared composable so the bindings never drift from the main window's.
const commandPalette = useCommandPaletteStore()
useCatalogSync()
const { handleKeydown: handlePaletteKeydown } = useCommandPaletteShortcuts()

const metaId = computed(() => {
  const base = panelKind(props.panelId)
  return PANEL_METADATA[base] ? base : props.panelId
})
const panelMeta = computed(() => PANEL_METADATA[metaId.value])
const panelComponent = computed(() => PANEL_COMPONENTS[metaId.value])

const popoutParams = ref<Record<string, unknown> | null>(null)
const panelComponentParams = computed(() => {
  if (!popoutParams.value) return undefined
  return { params: popoutParams.value }
})

const ready = ref(false)
let unsubSettings: (() => void) | null = null
let unsubGitChanged: (() => void) | null = null

onMounted(async () => {
  // Capture-phase so the palette shortcut fires before an embedded widget
  // (CodeMirror, xterm) can swallow it — matches the main window's listener.
  document.addEventListener('keydown', handlePaletteKeydown, { capture: true })

  // A popout opens no spaces itself: its stores show the space main shows.
  await adoptVisibleSpace()

  // Hydrate app store with current project so panels can access the working directory
  const appStore = useAppStore()
  const projectPath = await window.api.getStartupProject()
  if (projectPath) {
    const name = projectPath.split(/[/\\]/).filter(Boolean).pop() ?? projectPath
    appStore.currentProject = { path: projectPath, name }
  }

  const settingsStore = useSettingsStore()
  await settingsStore.hydrate()
  unsubSettings = initSettingsListener()
  useThemeSync()
  useDialogTrace()

  // Init stdout parser for terminal data buffering and agent event routing
  initStdoutParser()

  // Init agent runs store so popped-out AgentsPanel can show live and historical runs
  const agentRunsStore = useAgentRunsStore()
  agentRunsStore.init()
  await agentRunsStore.loadPersisted()

  // Init git store so GitPanel can show branch/status/log
  useGitStore().refresh()

  // Hydrate wellbeing stats so WellbeingPanel has data
  await useWellbeingStore().hydrate()

  // Populate agent availability so the palette's chat mode can list agents.
  useCapabilitiesStore().hydrate()

  // Subscribe to git change broadcasts. Working-tree edits arrive here too: the
  // main-process watcher follows each one with a root-tagged git:changed.
  unsubGitChanged = window.api.onGitChanged((change) => {
    if (isShown(change)) void useGitStore().refresh(change)
  })

  // Fetch panel params stored by the parent window during pop-out
  popoutParams.value = await window.api.popoutGetParams(props.panelId)

  ready.value = true
})

onUnmounted(() => {
  document.removeEventListener('keydown', handlePaletteKeydown, { capture: true })
  unsubSettings?.()
  unsubGitChanged?.()
  destroyStdoutParser()
  useAgentRunsStore().destroy()
  useWellbeingStore().dispose()
})

function dockBack(): void {
  window.api.popoutDockBack(props.panelId)
}

function closeWindow(): void {
  window.api.popoutClose(props.panelId)
}
</script>
