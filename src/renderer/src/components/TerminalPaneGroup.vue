<template>
  <section class="flex flex-col h-full overflow-hidden">
    <!-- Shared header bar -->
    <div class="flex items-center justify-end border-b border-default px-2 py-1 shrink-0 gap-1">
      <UButton
        icon="i-lucide-columns-2"
        size="xs"
        variant="ghost"
        color="neutral"
        :title="terminalStore.panes.length >= 3 ? 'Maximum 3 panes' : 'Split terminal'"
        :disabled="terminalStore.panes.length >= 3"
        @click="handleSplit"
      />
      <UDropdownMenu :items="layoutMenuItems">
        <UButton
          icon="i-lucide-panel-bottom"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Terminal panel layout"
        />
      </UDropdownMenu>
      <UButton
        :icon="appStore.terminalFullscreen ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
        size="xs"
        variant="ghost"
        color="neutral"
        :title="appStore.terminalFullscreen ? 'Exit fullscreen' : 'Fullscreen terminal'"
        @click="appStore.toggleTerminalFullscreen()"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        color="neutral"
        title="Close terminal panel"
        @click="appStore.toggleTerminalPanel()"
      />
    </div>

    <!-- Pane container -->
    <div class="flex flex-1 min-h-0 overflow-hidden">
      <template
        v-for="(pane, index) in terminalStore.panes"
        :key="pane.id"
      >
        <!-- Drag handle between panes -->
        <div
          v-if="index > 0"
          class="w-1 cursor-col-resize bg-transparent hover:bg-primary/30 active:bg-primary/50 shrink-0"
          @mousedown="startResize(index, $event)"
        />
        <!-- Pane -->
        <div
          class="min-w-[200px] overflow-hidden"
          :style="{ width: paneWidths[index] + '%' }"
          @click="terminalStore.setActivePane(pane.id)"
        >
          <TerminalPanel
            :pane-id="pane.id"
            @close-pane="handleClosePane(pane.id)"
          />
        </div>
      </template>
    </div>

    <!-- Close pane confirmation -->
    <UModal
      v-model:open="closePaneModalOpen"
      title="Close pane"
    >
      <template #body>
        <p class="text-sm text-muted">
          This will close {{ closePaneTabCount }} terminal{{ closePaneTabCount > 1 ? 's' : '' }}.
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="closePaneModalOpen = false"
          />
          <UButton
            label="Close"
            variant="solid"
            color="error"
            @click="confirmClosePane"
          />
        </div>
      </template>
    </UModal>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useSettingsStore } from '@renderer/stores/settings'
import type { SettingsSchema } from '@shared/settings/schema'
import TerminalPanel from './TerminalPanel.vue'

const appStore = useAppStore()
const terminalStore = useTerminalStore()
const settingsStore = useSettingsStore()

const LAYOUT_OPTIONS: { label: string; value: SettingsSchema['terminal.panelLayout'] }[] = [
  { label: 'Full Bottom', value: 'full-bottom' },
  { label: 'Contain', value: 'contain' },
  { label: 'Push Explorer', value: 'push-explorer' },
  { label: 'Push Timeline', value: 'push-timeline' }
]

const layoutMenuItems = computed<DropdownMenuItem[]>(() => {
  const current = settingsStore.get('terminal.panelLayout')
  return LAYOUT_OPTIONS.map((opt) => ({
    label: opt.label,
    type: 'checkbox' as const,
    checked: current === opt.value,
    onUpdateChecked() {
      settingsStore.set('terminal.panelLayout', opt.value)
    }
  }))
})

// Pane widths as percentages — recalculated when pane count changes
const paneWidths = ref<number[]>([100])

watch(
  () => terminalStore.panes.length,
  (len) => {
    if (len === 0) return
    const equal = 100 / len
    paneWidths.value = Array(len).fill(equal)
  },
  { immediate: true }
)

function handleSplit(): void {
  if (terminalStore.panes.length >= 3) return
  terminalStore.addPane()
  // Open a new terminal tab in the new pane
  const newPane = terminalStore.panes[terminalStore.panes.length - 1]
  if (newPane) {
    terminalStore.openTab({ cwd: appStore.currentProject?.path ?? '' })
  }
}

const closePaneModalOpen = ref(false)
const pendingClosePaneId = ref<string | null>(null)
const closePaneTabCount = ref(0)

function handleClosePane(paneId: string): void {
  const pane = terminalStore.panes.find((p) => p.id === paneId)
  const tabCount = pane?.tabs.length ?? 0
  if (tabCount >= 1) {
    pendingClosePaneId.value = paneId
    closePaneTabCount.value = tabCount
    closePaneModalOpen.value = true
    return
  }
  doClosePane(paneId)
}

function confirmClosePane(): void {
  closePaneModalOpen.value = false
  if (pendingClosePaneId.value) {
    doClosePane(pendingClosePaneId.value)
    pendingClosePaneId.value = null
  }
}

function doClosePane(paneId: string): void {
  terminalStore.closePane(paneId)
  if (terminalStore.panes.length === 0) {
    appStore.isTerminalPanelOpen = false
  }
}

// Drag resize logic — follows App.vue startTerminalResize pattern
function startResize(rightIndex: number, e: MouseEvent): void {
  e.preventDefault()
  const startX = e.clientX
  const startWidths = [...paneWidths.value]
  const leftIndex = rightIndex - 1
  const totalWidth = startWidths[leftIndex] + startWidths[rightIndex]

  const container = (e.target as HTMLElement).parentElement
  const containerWidth = container?.getBoundingClientRect().width ?? 1

  function onMouseMove(ev: MouseEvent): void {
    const delta = ev.clientX - startX
    const deltaPercent = (delta / containerWidth) * 100
    const newLeft = Math.max(10, Math.min(totalWidth - 10, startWidths[leftIndex] + deltaPercent))
    paneWidths.value[leftIndex] = newLeft
    paneWidths.value[rightIndex] = totalWidth - newLeft
  }

  function onMouseUp(): void {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
  }

  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
}
</script>
