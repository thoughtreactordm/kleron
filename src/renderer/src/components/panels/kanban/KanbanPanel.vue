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
          :refreshing="refreshing"
          @update:filter="filter = $event"
          @update:density="cardDensity = $event"
          @toggle-column="toggleColumnVisibility"
          @refresh="refresh"
          @open-folder="openFolder"
        />
        <KanbanTriageSection
          v-if="settingsStore.get('kanban.showTriageSection') && triageCards.length > 0"
          :cards="triageCards"
          :columns="columns"
          @accept="onAcceptTriage"
          @dismiss="onDismissTriage"
        />
        <KanbanBoard
          :columns="visibleColumns"
          :cards="filteredBoardCards"
          :density="cardDensity"
          :has-hidden-columns="hiddenColumnIds.length > 0"
          @edit="openEdit"
          @open-file="openFile"
          @pin-to-chat="pinToChat"
          @delete="requestDelete"
          @move="moveCard"
          @create="createCard"
          @hide-column="setColumnHidden($event, true)"
        />
      </template>

      <!-- Edit / create modal -->
      <KanbanCardEditModal
        v-if="editingCard !== undefined"
        :card="editingCard"
        :columns="columns"
        @save="saveCard"
        @close="editingCard = undefined"
      />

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
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import type {
  KanbanCard,
  KanbanBoardSnapshot,
  KanbanColumn,
  KanbanCardDensity
} from '@shared/kanban'
import { TRIAGE_STATUS } from '@shared/kanban'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import type { ContextCard } from '@shared/contextCards'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import DockviewProviders from '../DockviewProviders.vue'
import KanbanToolbar from './KanbanToolbar.vue'
import KanbanTriageSection from './KanbanTriageSection.vue'
import KanbanBoard from './KanbanBoard.vue'
import KanbanCardEditModal from './KanbanCardEditModal.vue'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()
const toast = useToast()

const snapshot = ref<KanbanBoardSnapshot | null>(null)
const loading = ref(false)
const refreshing = ref(false)
const initializing = ref(false)
const error = ref<string | null>(null)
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

let unsubscribeWatcher: (() => void) | null = null

const columns = computed<KanbanColumn[]>(() =>
  [...(snapshot.value?.board.columns ?? [])].sort((a, b) => a.order - b.order)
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

const allCards = computed<KanbanCard[]>(() => snapshot.value?.cards ?? [])

const triageCards = computed(() => allCards.value.filter((c) => c.status === TRIAGE_STATUS))

const boardCards = computed(() => allCards.value.filter((c) => c.status !== TRIAGE_STATUS))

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

async function load(): Promise<void> {
  if (!appStore.currentProject) return
  loading.value = true
  error.value = null
  try {
    snapshot.value = await window.api.kanbanGetBoard()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function refresh(): Promise<void> {
  refreshing.value = true
  try {
    snapshot.value = await window.api.kanbanGetBoard()
  } catch {
    // silent — watcher will retry
  } finally {
    refreshing.value = false
  }
}

async function initBoard(): Promise<void> {
  initializing.value = true
  try {
    await window.api.kanbanInit()
    snapshot.value = await window.api.kanbanGetBoard()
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

async function saveCard(
  taskId: string | null,
  data: KanbanCardCreate | KanbanCardUpdate
): Promise<void> {
  editingCard.value = undefined
  try {
    if (taskId === null) {
      await window.api.kanbanCreateCard(data as KanbanCardCreate)
    } else {
      await window.api.kanbanUpdateCard(taskId, data as KanbanCardUpdate)
    }
    snapshot.value = await window.api.kanbanGetBoard()
  } catch (e) {
    toast.add({
      title: 'Could not save card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function createCard(status: string, title: string): Promise<void> {
  try {
    await window.api.kanbanCreateCard({ title, status })
    snapshot.value = await window.api.kanbanGetBoard()
  } catch (e) {
    toast.add({
      title: 'Could not create card',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function moveCard(
  taskId: string,
  fromStatus: string,
  toStatus: string,
  order: number
): Promise<void> {
  if (fromStatus === toStatus) {
    // reorder within column — optimistic update
    const card = allCards.value.find((c) => c.taskId === taskId)
    if (!card) return
  }
  try {
    await window.api.kanbanMoveCard(taskId, toStatus, order)
    snapshot.value = await window.api.kanbanGetBoard()
  } catch (e) {
    toast.add({
      title: 'Could not move card',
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
    await window.api.kanbanDeleteCard(card.taskId)
    snapshot.value = await window.api.kanbanGetBoard()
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
    await window.api.kanbanMoveCard(card.taskId, toStatus)
    snapshot.value = await window.api.kanbanGetBoard()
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

onMounted(async () => {
  await load()
  unsubscribeWatcher = window.api.onKanbanChanged(() => {
    void refresh()
  })
})

onBeforeUnmount(() => {
  unsubscribeWatcher?.()
})

// Expose openNew for toolbar (future: palette-triggered new-card while panel open)
defineExpose({ openNew })
</script>
