<template>
  <DockviewProviders>
    <div class="w-full h-full flex flex-col overflow-hidden bg-default">
      <!-- No project open -->
      <div
        v-if="!appStore.currentProject"
        class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-lucide-layout-dashboard"
          class="size-10 text-muted mb-3"
        />
        <p class="text-sm text-muted">No project open</p>
      </div>

      <!-- Loading -->
      <div
        v-else-if="loading"
        class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-8 text-muted animate-spin"
        />
      </div>

      <!-- Error -->
      <div
        v-else-if="error"
        class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-lucide-alert-circle"
          class="size-8 text-error mb-2"
        />
        <p class="text-sm text-error">{{ error }}</p>
        <UButton
          size="sm"
          variant="ghost"
          label="Retry"
          class="mt-2"
          @click="load"
        />
      </div>

      <!-- Board not initialized -->
      <div
        v-else-if="!snapshot"
        class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-lucide-kanban-square"
          class="size-10 text-muted mb-3"
        />
        <p class="text-sm text-muted mb-4">No board found for this project.</p>
        <UButton
          icon="i-lucide-plus"
          label="Initialize Board"
          :loading="initializing"
          @click="initBoard"
        />
      </div>

      <!-- Board loaded -->
      <template v-else>
        <KanbanToolbar
          :filter="filter"
          :density="cardDensity"
          :columns="columns"
          :hidden-column-ids="hiddenColumnIds"
          :view-mode="effectiveView"
          :workstreams-enabled="workstreamsEnabled"
          :refreshing="refreshing"
          :swarm-total="swarmTotalCount"
          :swarm-queued-count="swarmQueuedCount"
          :swarm-active-count="swarmActiveCount"
          :can-fire-todo="todoCards.length > 0 || swarmTotalCount > 0"
          @update:filter="filter = $event"
          @update:density="cardDensity = $event"
          @update:view-mode="viewMode = $event"
          @toggle-column="toggleColumnVisibility"
          @fire-todo="swarm.openDialog()"
          @manage-workstreams="workstreamManager.openManager()"
          @refresh="refresh"
          @open-folder="openFolder"
          @delete-selected="requestDeleteSelected"
        />
        <KanbanTriageSection
          v-if="settingsStore.get('kanban.showTriageSection') && triageCards.length > 0"
          :cards="triageCards"
          :columns="columns"
          @accept="onAcceptTriage"
          @dismiss="onDismissTriage"
        />
        <div class="flex flex-1 min-h-0 overflow-hidden">
          <div class="flex-1 min-w-0 overflow-x-auto">
            <KanbanBoard
              v-if="effectiveView === 'board'"
              class="min-w-[480px]"
              :columns="visibleColumns"
              :cards="filteredBoardCards"
              :density="cardDensity"
              :has-hidden-columns="hiddenColumnIds.length > 0"
              @edit="openEdit"
              @open-file="openFile"
              @pin-to-chat="pinToChat"
              @delete="requestDelete"
              @create="createCard"
              @hide-column="setColumnHidden($event, true)"
              @delete-selected="requestDeleteSelected"
            />
            <KanbanStreamsView
              v-else
              class="min-w-[480px]"
              :workstreams="kanban.workstreams"
              :cards="filteredBoardCards"
              :columns="columns"
              :filter-empty="filter.trim().length > 0"
              @edit="openEdit"
            />
          </div>
          <KanbanSidePanel
            v-if="sidePanel.activePanel.value !== null"
            :title="sidePanelTitle"
            :width="sidePanel.width.value"
            @close="sidePanel.close()"
            @update:width="sidePanel.setWidth($event)"
          >
            <!-- Card detail (placeholder until CP4 card editor) -->
            <template v-if="sidePanel.activePanel.value === 'card' && sidePanel.editingCard.value">
              <div class="p-4 space-y-4">
                <!-- Status + Priority -->
                <div class="flex items-center gap-2 flex-wrap">
                  <UBadge
                    :label="sidePanelColumnTitle"
                    variant="subtle"
                    size="sm"
                  />
                  <UBadge
                    v-if="sidePanel.editingCard.value.priority !== 'none'"
                    :label="sidePanel.editingCard.value.priority"
                    :color="sidePanelPriorityColor"
                    variant="subtle"
                    size="sm"
                  />
                </div>

                <!-- Labels -->
                <div
                  v-if="sidePanel.editingCard.value.labels.length"
                  class="flex items-center gap-1 flex-wrap"
                >
                  <UBadge
                    v-for="label in sidePanel.editingCard.value.labels"
                    :key="label"
                    :label="label"
                    variant="outline"
                    size="xs"
                    color="neutral"
                  />
                </div>

                <!-- Workstream -->
                <div
                  v-if="sidePanel.editingCard.value.workstream"
                  class="flex items-center gap-1.5 text-xs text-muted"
                >
                  <UIcon
                    name="i-lucide-git-branch"
                    class="size-3.5"
                  />
                  <span>{{ sidePanel.editingCard.value.workstream }}</span>
                </div>

                <!-- Body -->
                <div v-if="sidePanel.editingCard.value.body">
                  <div class="border-t border-default pt-3">
                    <MarkdownViewer
                      :content="sidePanel.editingCard.value.body"
                      class="text-sm"
                    />
                  </div>
                </div>
                <p
                  v-else
                  class="text-xs text-muted italic"
                >
                  No description.
                </p>

                <!-- Actions -->
                <div class="border-t border-default pt-3 flex items-center gap-2">
                  <UButton
                    icon="i-lucide-pencil"
                    label="Edit"
                    size="xs"
                    variant="soft"
                    @click="openEdit(sidePanel.editingCard.value!)"
                  />
                  <UButton
                    icon="i-lucide-external-link"
                    label="Open file"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    @click="openFile(sidePanel.editingCard.value!)"
                  />
                  <UButton
                    icon="i-lucide-pin"
                    label="Pin to chat"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    @click="pinToChat(sidePanel.editingCard.value!)"
                  />
                </div>
              </div>
            </template>

            <!-- Empty card state -->
            <template v-else-if="sidePanel.activePanel.value === 'card'">
              <div class="flex-1 flex flex-col items-center justify-center p-6 text-muted">
                <UIcon
                  name="i-lucide-mouse-pointer-click"
                  class="size-8 mb-2"
                />
                <p class="text-xs">Select a card to view details</p>
              </div>
            </template>

            <!-- Workstreams placeholder (CP5) -->
            <template v-else-if="sidePanel.activePanel.value === 'workstreams'">
              <div class="flex-1 flex flex-col items-center justify-center p-6 text-muted">
                <UIcon
                  name="i-lucide-layers"
                  class="size-8 mb-2"
                />
                <p class="text-xs">Workstream manager (CP5)</p>
              </div>
            </template>
          </KanbanSidePanel>
        </div>
      </template>

      <!-- Edit / create modal -->
      <KanbanCardEditModal
        v-if="editingCard !== undefined"
        :card="editingCard"
        :columns="columns"
        @save="saveCard"
        @close="editingCard = undefined"
      />

      <KanbanSwarmDialog
        :open="swarmDialogOpen"
        :cards="todoCards"
        @update:open="onSwarmDialogOpenChange"
      />

      <KanbanWorkstreamManager v-if="workstreamsEnabled" />

      <!-- Delete confirm -->
      <UModal
        :open="!!deletingCard"
        title="Delete card?"
        @update:open="
          (v) => {
            if (!v) deletingCard = null
          }
        "
      >
        <template #body>
          <p class="text-sm text-default">
            Permanently delete <strong>{{ deletingCard?.title }}</strong
            >? This cannot be undone.
          </p>
        </template>
        <template #footer>
          <div class="flex items-center justify-end gap-2">
            <UButton
              variant="ghost"
              label="Cancel"
              @click="deletingCard = null"
            />
            <UButton
              color="error"
              label="Delete"
              @click="confirmDelete"
            />
          </div>
        </template>
      </UModal>

      <!-- Bulk delete confirm -->
      <UModal
        :open="bulkDeleteOpen"
        title="Delete selected cards?"
        @update:open="
          (v) => {
            if (!v) bulkDeleteOpen = false
          }
        "
      >
        <template #body>
          <p class="text-sm text-default">
            Permanently delete <strong>{{ kanban.selectedCount }}</strong>
            {{ kanban.selectedCount === 1 ? 'card' : 'cards' }}? This cannot be undone.
          </p>
        </template>
        <template #footer>
          <div class="flex items-center justify-end gap-2">
            <UButton
              variant="ghost"
              label="Cancel"
              @click="bulkDeleteOpen = false"
            />
            <UButton
              color="error"
              :label="`Delete ${kanban.selectedCount}`"
              @click="doDeleteSelected"
            />
          </div>
        </template>
      </UModal>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { KanbanCard, KanbanColumn, KanbanCardDensity, KanbanViewMode } from '@shared/kanban'
import { TRIAGE_STATUS } from '@shared/kanban'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import type { ContextCard } from '@shared/contextCards'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSwarmDispatch } from '@renderer/composables/useSwarmDispatch'
import { useWorkstreamManager } from '@renderer/composables/useWorkstreamManager'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import DockviewProviders from '../DockviewProviders.vue'
import KanbanToolbar from './KanbanToolbar.vue'
import KanbanTriageSection from './KanbanTriageSection.vue'
import KanbanBoard from './KanbanBoard.vue'
import KanbanStreamsView from './KanbanStreamsView.vue'
import KanbanCardEditModal from './KanbanCardEditModal.vue'
import KanbanSwarmDialog from './KanbanSwarmDialog.vue'
import KanbanWorkstreamManager from './KanbanWorkstreamManager.vue'
import KanbanSidePanel from './KanbanSidePanel.vue'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()
const kanban = useKanbanStore()
const swarm = useSwarmDispatch()
const workstreamManager = useWorkstreamManager()
const sidePanel = useKanbanSidePanel()
const toast = useToast()

// The board snapshot, columns, and card groupings all live in the kanban store
// (C3) — the single source of truth shared with the card popovers and worktree
// badges. The panel keeps only view-local state: search, density, hidden
// columns, and the edit/delete modals.
const { snapshot, loading, refreshing, error, triageCards } = storeToRefs(kanban)
const initializing = ref(false)
const filter = ref('')

// Density is persisted in settings so the choice sticks across sessions; the
// toolbar control and the Project Management settings tab both write here.
const cardDensity = computed<KanbanCardDensity>({
  get: () => settingsStore.get('kanban.cardDensity') as KanbanCardDensity,
  set: (v: KanbanCardDensity) => settingsStore.set('kanban.cardDensity', v)
})

// undefined = modal closed; null = creating new; KanbanCard = editing existing
const editingCard = ref<KanbanCard | null | undefined>(undefined)
const deletingCard = ref<KanbanCard | null>(null)
const bulkDeleteOpen = ref(false)

// Board ⇄ Streams layout. The chosen mode persists in settings (like density),
// so the palette toggle and the toolbar segmented control share one source. The
// Streams view only exists when workstreams are on, so the effective view falls
// back to the board when that toggle is off.
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const viewMode = computed<KanbanViewMode>({
  get: () => settingsStore.get('kanban.viewMode') as KanbanViewMode,
  set: (v: KanbanViewMode) => settingsStore.set('kanban.viewMode', v)
})
const effectiveView = computed<KanbanViewMode>(() =>
  workstreamsEnabled.value ? viewMode.value : 'board'
)

const columns = computed<KanbanColumn[]>(() => kanban.columns)

const sidePanelTitle = computed(() => {
  if (sidePanel.activePanel.value === 'workstreams') return 'Workstreams'
  return sidePanel.editingCard.value?.title ?? 'Card Detail'
})
const sidePanelColumnTitle = computed(() => {
  const card = sidePanel.editingCard.value
  if (!card) return ''
  return columns.value.find((c) => c.id === card.status)?.title ?? card.status
})
const sidePanelPriorityColor = computed(() => {
  const card = sidePanel.editingCard.value
  if (!card) return 'neutral' as const
  const map: Record<string, 'error' | 'warning' | 'info' | 'neutral'> = {
    urgent: 'error',
    high: 'warning',
    medium: 'info',
    low: 'neutral'
  }
  return map[card.priority] ?? ('neutral' as const)
})

watch(
  () => kanban.selectedCardIds,
  (ids) => {
    if (ids.length === 1) {
      sidePanel.openCard(ids[0])
    }
  }
)

// Hidden columns persist in settings as a local view preference (like density) —
// driven by the toolbar's Columns menu and each column's hide button, not the
// settings tab. The board renders only visible columns; the toolbar, edit modal,
// and triage section still see every column so cards can move anywhere.
const hiddenColumnIds = computed<string[]>({
  get: () => settingsStore.get('kanban.hiddenColumns') as string[],
  set: (v: string[]) => settingsStore.set('kanban.hiddenColumns', v)
})

const visibleColumns = computed<KanbanColumn[]>(() =>
  columns.value.filter((c) => !hiddenColumnIds.value.includes(c.id))
)

function setColumnHidden(columnId: string, hidden: boolean): void {
  const current = hiddenColumnIds.value
  if (hidden) {
    if (!current.includes(columnId)) hiddenColumnIds.value = [...current, columnId]
  } else {
    hiddenColumnIds.value = current.filter((id) => id !== columnId)
  }
}

function toggleColumnVisibility(columnId: string): void {
  setColumnHidden(columnId, !hiddenColumnIds.value.includes(columnId))
}

const boardCards = computed(() => kanban.allCards.filter((c) => c.status !== TRIAGE_STATUS))
const todoCards = computed(() => boardCards.value.filter((card) => card.status === 'todo'))
const swarmDialogOpen = swarm.dialogOpen
const swarmTotalCount = swarm.totalCount
const swarmQueuedCount = swarm.queuedCount
const swarmActiveCount = swarm.activeCount

const filteredBoardCards = computed(() => {
  const q = filter.value.trim().toLowerCase()
  if (!q) return boardCards.value
  return boardCards.value.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.labels.some((l) => l.toLowerCase().includes(q)) ||
      c.body.toLowerCase().includes(q)
  )
})

const load = (): Promise<void> => kanban.load()
const refresh = (): Promise<void> => kanban.refresh()

async function initBoard(): Promise<void> {
  initializing.value = true
  try {
    await kanban.initBoard()
  } catch (e) {
    toast.add({
      title: 'Could not initialize board',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } finally {
    initializing.value = false
  }
}

async function openFolder(): Promise<void> {
  try {
    await window.api.kanbanOpenBoardFolder()
  } catch {
    // ignore
  }
}

function openEdit(card: KanbanCard): void {
  editingCard.value = card
}

function openNew(): void {
  editingCard.value = null
}

function onSwarmDialogOpenChange(next: boolean): void {
  if (next) swarm.openDialog()
  else swarm.closeDialog()
}

async function saveCard(
  taskId: string | null,
  data: KanbanCardCreate | KanbanCardUpdate
): Promise<void> {
  editingCard.value = undefined
  try {
    if (taskId === null) {
      await kanban.createCard(data as KanbanCardCreate)
    } else {
      await kanban.updateCard(taskId, data as KanbanCardUpdate)
    }
  } catch (e) {
    toast.add({
      title: 'Could not save card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function createCard(status: string, title: string, workstream?: string): Promise<void> {
  try {
    const input: KanbanCardCreate = { title, status }
    if (workstream) {
      input.workstream = workstream
      kanban.setLastUsedWorkstream(workstream)
    }
    await kanban.createCard(input)
  } catch (e) {
    toast.add({
      title: 'Could not create card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

function requestDelete(card: KanbanCard): void {
  if (settingsStore.get('kanban.confirmCardDelete')) {
    deletingCard.value = card
  } else {
    void doDelete(card)
  }
}

async function confirmDelete(): Promise<void> {
  if (!deletingCard.value) return
  const card = deletingCard.value
  deletingCard.value = null
  await doDelete(card)
}

async function doDelete(card: KanbanCard): Promise<void> {
  try {
    await kanban.deleteCard(card.taskId)
    toast.add({
      title: 'Card deleted',
      description: card.title,
      icon: 'i-lucide-trash-2',
      color: 'neutral'
    })
  } catch (e) {
    toast.add({
      title: 'Could not delete card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

function requestDeleteSelected(): void {
  if (!kanban.hasCardSelection) return
  if (settingsStore.get('kanban.confirmCardDelete')) {
    bulkDeleteOpen.value = true
  } else {
    void doDeleteSelected()
  }
}

async function doDeleteSelected(): Promise<void> {
  const cards = kanban.selectedCards
  bulkDeleteOpen.value = false
  if (cards.length === 0) return
  let failures = 0
  for (const card of cards) {
    try {
      await kanban.deleteCard(card.taskId)
    } catch {
      failures++
    }
  }
  kanban.clearSelection()
  if (failures > 0) {
    toast.add({
      title: `Could not delete ${failures} of ${cards.length} cards`,
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } else {
    toast.add({
      title: `Deleted ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`,
      icon: 'i-lucide-trash-2',
      color: 'neutral'
    })
  }
}

async function openFile(card: KanbanCard): Promise<void> {
  try {
    const path = await window.api.kanbanGetCardPath(card.taskId)
    if (path) {
      await window.api.editorOpenExternal(path)
    }
  } catch {
    // ignore
  }
}

function pinToChat(card: KanbanCard): void {
  const col = columns.value.find((c) => c.id === card.status)
  const contextCard: ContextCard = {
    id: `kanban-${card.taskId}`,
    type: 'kanban-card',
    title: card.title,
    summary: `${col?.title ?? card.status} · ${card.priority}`,
    content: card.body,
    preview: [
      `**${card.title}**`,
      `Status: ${col?.title ?? card.status}`,
      `Priority: ${card.priority}`,
      card.labels.length ? `Labels: ${card.labels.join(', ')}` : '',
      card.body ? `\n${card.body.slice(0, 400)}` : ''
    ]
      .filter(Boolean)
      .join('\n'),
    source: { panelId: 'kanban', metadata: { taskId: card.taskId } },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(contextCard)
  toast.add({
    title: 'Pinned to chat',
    description: card.title,
    icon: 'i-lucide-pin',
    color: 'success'
  })
}

async function onAcceptTriage(card: KanbanCard, toStatus: string): Promise<void> {
  try {
    await kanban.moveCard(card.taskId, toStatus)
  } catch (e) {
    toast.add({
      title: 'Could not accept card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function onDismissTriage(card: KanbanCard): Promise<void> {
  requestDelete(card)
}

onMounted(() => {
  void kanban.init()
})

onBeforeUnmount(() => {
  kanban.teardown()
})

// Expose openNew for toolbar (future: palette-triggered new-card while panel open)
defineExpose({ openNew })
</script>
