<template>
  <section class="flex flex-col h-full overflow-hidden">
    <!-- Pane container. The group tools (new panel, split) ride in the last
         pane's tab strip, so tabs and tools share one bar; the empty state
         has its own New terminal action. -->

    <div class="flex flex-1 min-h-0 overflow-hidden">
      <!-- Empty state -->
      <PanelEmpty
        v-if="panes.length === 0"
        icon="i-lucide-terminal"
        title="No terminal open"
        description="Open a terminal to run commands in your project."
      >
        <template #action>
          <UButton
            label="New terminal"
            icon="i-lucide-plus"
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
        <!-- Drag handle between panes -->
        <div
          v-if="index > 0"
          class="w-1 cursor-col-resize bg-neutral-950/40 hover:bg-primary/30 active:bg-primary/50 shrink-0"
          @mousedown="startResize(index, $event)"
        />
        <!-- Pane -->
        <div
          class="min-w-[200px] overflow-hidden"
          :style="{ width: paneWidths[index] + '%' }"
          @click="terminalStore.setActivePane(groupId, pane.id)"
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
              <UTooltip text="New terminal panel">
                <UButton
                  icon="i-lucide-copy-plus"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click.stop="handleNewPanel"
                />
              </UTooltip>
              <UTooltip :text="panes.length >= 3 ? 'Maximum 3 panes' : 'Split terminal'">
                <UButton
                  icon="i-lucide-columns-2"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="panes.length >= 3"
                  @click.stop="handleSplit"
                />
              </UTooltip>
            </template>
          </TerminalPanel>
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
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from '@renderer/stores/terminal'
import TerminalPanel from './TerminalPanel.vue'
import PanelEmpty from './panels/_shared/PanelEmpty.vue'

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

watch(
  () => panes.value.length,
  (len) => {
    if (len === 0) return
    const equal = 100 / len
    paneWidths.value = Array(len).fill(equal)
  },
  { immediate: true }
)

function handleSplit(): void {
  if (panes.value.length >= 3) return
  terminalStore.addPane(props.groupId)
  // Open a new terminal tab in the newly-added (now active) pane. Opens in the
  // active repo and stays pending until first use (WS19-14).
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
  // Primary group keeps its placeholder by closing the whole panel (today's
  // behavior); duplicated groups are auto-closed by the outer TerminalPanel.
  if (panes.value.length === 0 && props.groupId === PRIMARY_TERMINAL_GROUP_ID) {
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
