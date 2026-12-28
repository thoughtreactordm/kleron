<template>
  <section class="flex flex-col h-full overflow-hidden">
    <!-- Pane container. The group tools (new panel, split) ride in the last
         pane's tab strip, so tabs and tools share one bar; the empty state
         has its own New terminal action. -->

    <div
      class="flex flex-1 min-h-0 overflow-hidden"
      :class="panes.length > 0 ? 'bg-elevated dark:bg-neutral-950/40' : ''"
    >
      <PanelEmpty
        v-if="panes.length === 0"
        icon="i-tabler-terminal-2"
        title="No terminal open"
        description="Open a terminal to run commands in your project."
      >
        <template #action>
          <UButton
            label="New terminal"
            icon="i-tabler-plus"
            size="sm"
            variant="soft"
            color="neutral"
            @click="handleSplit"
          />
        </template>
      </PanelEmpty>

      <template
        v-for="(pane, index) in panes"
        :key="pane.id"
      >
        <!-- Drag handle between panes; focus it and use the arrow keys too.
             Its value is the left pane's share of the group, in percent. -->
        <div
          v-if="index > 0"
          role="separator"
          tabindex="0"
          aria-label="Resize terminal panes"
          aria-orientation="vertical"
          :aria-valuenow="Math.round(paneWidths[index - 1])"
          :aria-valuemin="PANE_MIN_PERCENT"
          :aria-valuemax="Math.round(pairWidth(index) - PANE_MIN_PERCENT)"
          :class="panelSashClass('horizontal', { mode: 'native-view' })"
          :data-sash-active="draggingSashIndex === index || undefined"
          @mousedown="startResize(index, $event)"
          @keydown="onResizeKey(index, $event)"
        />
        <!-- Pane. Focus landing anywhere inside (Tab into the terminal) makes it
             the active pane, as a click does. -->
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- @focusin is the keyboard path -->
        <div
          class="min-w-[200px] overflow-hidden"
          :style="{ width: paneWidths[index] + '%' }"
          @click="terminalStore.setActivePane(groupId, pane.id)"
          @focusin="terminalStore.setActivePane(groupId, pane.id)"
        >
          <TerminalPanel
            :group-id="groupId"
            :pane-id="pane.id"
            @close-pane="handleClosePane(pane.id)"
          >
            <template
              v-if="index === panes.length - 1"
              #tools
            >
              <IconButton
                label="New terminal panel"
                icon="i-tabler-copy-plus"
                size="xs"
                variant="ghost"
                color="neutral"
                @click.stop="handleNewPanel"
              />
              <IconButton
                :label="panes.length >= 3 ? 'Maximum 3 panes' : 'Split terminal'"
                icon="i-tabler-columns-2"
                size="xs"
                variant="ghost"
                color="neutral"
                :disabled="panes.length >= 3"
                @click.stop="handleSplit"
              />
            </template>
          </TerminalPanel>
        </div>
      </template>
    </div>

    <div
      v-if="draggingSashIndex !== null"
      class="fixed inset-0 z-50 cursor-ew-resize"
    />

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
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, computed, watch, onUnmounted } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from '@renderer/stores/terminal'
import TerminalPanel from './TerminalPanel.vue'
import PanelEmpty from './panels/_shared/PanelEmpty.vue'
import { panelSashClass } from './panels/_shared/panelSash'
import { separatorKeyValue } from '@renderer/utils/separatorKeys'

const props = defineProps<{
  groupId: string
}>()

const appStore = useAppStore()
const layoutStore = useLayoutStore()
const terminalStore = useTerminalStore()

// This group's split panes (empty array before the group is created)
const panes = computed(() => terminalStore.getGroup(props.groupId)?.panes ?? [])

// Pane widths as percentages — recalculated when pane count changes
const paneWidths = ref<number[]>([100])
const draggingSashIndex = ref<number | null>(null)
let releaseDragListeners: (() => void) | null = null

function stopResize(): void {
  releaseDragListeners?.()
  releaseDragListeners = null
  draggingSashIndex.value = null
}

onUnmounted(stopResize)

watch(
  () => panes.value.length,
  (len) => {
    stopResize()
    if (len === 0) return
    const equal = 100 / len
    paneWidths.value = Array(len).fill(equal)
  },
  { immediate: true }
)

function handleSplit(): void {
  if (panes.value.length >= 3) return
  terminalStore.addPane(props.groupId)
  // Open a new terminal tab in the newly-added (now active) pane. Opens in the active repo and
  // stays pending until first use.
  terminalStore.openTab({
    cwd: terminalStore.resolveNewTerminalCwd(),
    groupId: props.groupId,
    pending: true
  })
}

function handleNewPanel(): void {
  // Dock a fresh terminal panel to the right of this one (opens its own tab)
  layoutStore.addTerminalGroupPanel({ referenceId: props.groupId })
}

const closePaneModalOpen = ref(false)
const pendingClosePaneId = ref<string | null>(null)
const closePaneTabCount = ref(0)

function handleClosePane(paneId: string): void {
  const pane = panes.value.find((p) => p.id === paneId)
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
  terminalStore.closePane(props.groupId, paneId)
  // Primary group keeps its placeholder by closing the whole panel; duplicated groups are
  // auto-closed by the outer TerminalPanel.
  if (panes.value.length === 0 && props.groupId === PRIMARY_TERMINAL_GROUP_ID) {
    appStore.isTerminalPanelOpen = false
  }
}

/** The narrowest a pane can be resized to, as a percentage of the group. */
const PANE_MIN_PERCENT = 10

function pairWidth(rightIndex: number): number {
  return paneWidths.value[rightIndex - 1] + paneWidths.value[rightIndex]
}

function onResizeKey(rightIndex: number, e: KeyboardEvent): void {
  const leftIndex = rightIndex - 1
  const total = pairWidth(rightIndex)
  const next = separatorKeyValue(e, paneWidths.value[leftIndex], {
    min: PANE_MIN_PERCENT,
    max: total - PANE_MIN_PERCENT,
    step: 5
  })
  if (next === null) return
  e.preventDefault()
  paneWidths.value[leftIndex] = next
  paneWidths.value[rightIndex] = total - next
}

function startResize(rightIndex: number, e: MouseEvent): void {
  if (e.button !== 0) return
  e.preventDefault()
  stopResize()
  const startX = e.clientX
  const startWidths = [...paneWidths.value]
  const leftIndex = rightIndex - 1
  const totalWidth = startWidths[leftIndex] + startWidths[rightIndex]

  const container = (e.currentTarget as HTMLElement | null)?.parentElement
  const containerWidth = container?.getBoundingClientRect().width ?? 1
  if (containerWidth <= 0) return

  draggingSashIndex.value = rightIndex

  function onMouseMove(ev: MouseEvent): void {
    const delta = ev.clientX - startX
    const deltaPercent = (delta / containerWidth) * 100
    const newLeft = Math.max(
      PANE_MIN_PERCENT,
      Math.min(totalWidth - PANE_MIN_PERCENT, startWidths[leftIndex] + deltaPercent)
    )
    paneWidths.value[leftIndex] = newLeft
    paneWidths.value[rightIndex] = totalWidth - newLeft
  }

  function onMouseUp(): void {
    stopResize()
  }

  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
  releaseDragListeners = () => {
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
  }
}
</script>
