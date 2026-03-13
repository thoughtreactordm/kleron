<template>
  <UApp>
    <TopMenu />

    <UDashboardGroup
      :ui="{
        base: [
          'fixed top-[var(--ui-header-height)] inset-x-0 flex overflow-hidden',
          store.currentProject ? 'bottom-6' : 'bottom-0'
        ].join(' ')
      }"
      unit="px"
    >
      <!-- Left: File Explorer sidebar -->
      <UDashboardPanel
        v-if="store.isFileExplorerOpen"
        id="file-explorer"
        :default-size="260"
        :min-size="180"
        :max-size="480"
        resizable
      >
        <FileExplorer />
      </UDashboardPanel>

      <!-- Center+Bottom: main content column -->
      <UDashboardPanel id="main-content" class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- Main view -->
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <RouterView />
        </div>

        <!-- Bottom: Terminal panel (vertically resizable) -->
        <div
          v-if="store.isTerminalPanelOpen"
          class="relative shrink-0 flex flex-col"
          :style="{ height: store.terminalPanelHeight + 'px' }"
        >
          <div
            class="absolute top-0 left-0 right-0 h-2 cursor-ns-resize hover:bg-primary/20 active:bg-primary/30 shrink-0 -translate-y-1/2 z-10 flex items-center justify-center"
            @mousedown="startTerminalResize"
          >
            <div class="w-8 h-0.5 rounded-full bg-muted" />
          </div>
          <div class="flex-1 min-h-0 flex flex-col border-t border-default pt-2">
            <TerminalPanel />
          </div>
        </div>
      </UDashboardPanel>
    </UDashboardGroup>

    <!-- BottomBar: fixed at window bottom, full width (VSCode-style) -->
    <BottomBar v-if="store.currentProject" />
  </UApp>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import { initStdoutParser, destroyStdoutParser } from '@renderer/utils/stdoutParser'
import { basename } from 'path-browserify'
import TopMenu from './components/TopMenu.vue'
import FileExplorer from './components/FileExplorer.vue'
import BottomBar from './components/layout/BottomBar.vue'
import TerminalPanel from './components/TerminalPanel.vue'

const store = useAppStore()
const router = useRouter()
const { openFolder } = useDialog()

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  await store.openProject(project)
  router.push('/')
}
const isResizing = ref(false)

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

function startTerminalResize(e: MouseEvent): void {
  e.preventDefault()
  isResizing.value = true
  document.body.style.cursor = 'ns-resize'
  document.body.style.userSelect = 'none'
}

function onMouseMove(e: MouseEvent): void {
  if (!isResizing.value) return
  store.setTerminalPanelHeight(store.terminalPanelHeight - e.movementY)
}

function onMouseUp(): void {
  isResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

let unsubscribeProjectReopen: (() => void) | null = null

onMounted(() => {
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp)
  initStdoutParser()
  unsubscribeProjectReopen = window.api.onProjectReopen((path: string) => {
    const name = basename(path)
    store.openProject({ path, name }).then(() => router.push('/'))
  })
})

onUnmounted(() => {
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
  destroyStdoutParser()
  unsubscribeProjectReopen?.()
})

defineShortcuts({
  'ctrl_`': () => store.toggleTerminalPanel(),
  ctrl_b: () => store.toggleFileExplorer(),
  ctrl_shift_e: () => store.toggleFileExplorer(),
  ctrl_o: () => handleOpenFolder(),
  ctrl_shift_n: () => handleOpenFolder()
})
</script>
