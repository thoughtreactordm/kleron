<template>
  <DockviewProviders>
    <div
      class="w-full h-full flex flex-col overflow-hidden"
      tabindex="-1"
      data-tour-id="kanban"
      @keydown="onPanelKeydown"
    >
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
        <UFieldGroup>
          <UButton
            icon="i-lucide-plus"
            label="Initialize Board"
            :loading="initializing"
            @click="initBoard(selectedInitStorage)"
          />
          <UDropdownMenu
            :items="initStorageMenuItems"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-chevron-down"
              color="primary"
              aria-label="Choose board storage mode"
              :disabled="initializing"
            />
          </UDropdownMenu>
        </UFieldGroup>
        <p class="type-micro text-muted mt-2">{{ initStorageCaption }}</p>
      </div>

      <!-- Board loaded -->
      <template v-else>
        <KanbanToolbar
          ref="toolbarRef"
          :cards="boardCards"
          :shown="filteredBoardCards.length"
          :card-properties="cardProperties"
          :board-group-by="boardGroupBy"
          :columns="columns"
          :hidden-column-ids="hiddenColumnIds"
          :view-mode="effectiveView"
          :workstreams-enabled="workstreamsEnabled"
          :refreshing="refreshing"
          @update:card-properties="cardProperties = $event"
          @update:board-group-by="boardGroupBy = $event"
          @update:view-mode="viewMode = $event"
          @toggle-column="toggleColumnVisibility"
          @manage-workstreams="sidePanel.openWorkstreams()"
          @refresh="refresh"
          @delete-selected="requestDeleteSelected"
        />
        <KanbanLocalBoardBanner />
        <KanbanChecksBanner />
        <KanbanTriageSection
          v-if="settingsStore.get('kanban.showTriageSection') && triageCards.length > 0"
          :cards="triageCards"
          :columns="columns"
          :active-task-id="sidePanel.editingCard.value?.taskId"
          @accept="onAcceptTriage"
          @dismiss="onDismissTriage"
          @open="(card) => openCardReadView(card.taskId)"
        />
        <div class="flex flex-1 min-h-0 overflow-hidden">
          <div class="flex flex-col flex-1 min-w-0 overflow-hidden">
            <KanbanBoard
              v-if="effectiveView === 'board'"
              ref="boardRef"
              class="min-w-[480px]"
              :columns="visibleColumns"
              :all-columns="columns"
              :cards="filteredBoardCards"
              :card-properties="cardProperties"
              :board-group-by="boardGroupBy"
              :has-hidden-columns="hiddenColumnIds.length > 0"
              @edit="(card) => openCardReadView(card.taskId)"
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
              :filter-empty="kanban.boardFilterActive"
              @edit="(card) => openCardReadView(card.taskId)"
              @pin-to-chat="pinToChat"
              @delete="requestDelete"
            />
          </div>
          <Transition
            enter-active-class="transition-[transform,opacity] duration-200 ease-out"
            enter-from-class="translate-x-3 opacity-0"
            enter-to-class="translate-x-0 opacity-100"
            leave-active-class="transition-[transform,opacity] duration-150 ease-in"
            leave-from-class="translate-x-0 opacity-100"
            leave-to-class="translate-x-3 opacity-0"
          >
            <KanbanSidePanel
              v-if="sidePanel.activePanel.value !== null"
              :title="sidePanelTitle"
              :width="sidePanel.width.value"
              @close="sidePanel.close()"
              @update:width="sidePanel.setWidth($event)"
            >
              <!-- Card read view; Edit swaps in the form. -->
              <template
                v-if="sidePanel.activePanel.value === 'card' && sidePanel.editingCard.value"
              >
                <KanbanCardView
                  v-if="cardMode === 'view'"
                  :card="sidePanel.editingCard.value"
                  :columns="columns"
                  @edit="cardMode = 'edit'"
                  @open-file="openFile(sidePanel.editingCard.value!)"
                  @pin-to-chat="pinToChat(sidePanel.editingCard.value!)"
                />
                <KanbanCardEditor
                  v-else
                  :card="sidePanel.editingCard.value"
                  :columns="columns"
                  @save="saveCardInline"
                  @cancel="cancelCardEdit"
                  @open-file="openFile(sidePanel.editingCard.value!)"
                  @pin-to-chat="pinToChat(sidePanel.editingCard.value!)"
                />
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

              <!-- Workstream manager (CP5) -->
              <template v-else-if="sidePanel.activePanel.value === 'workstreams'">
                <KanbanWorkstreamPanel />
              </template>
            </KanbanSidePanel>
          </Transition>
        </div>
      </template>

      <KanbanCardActionDialogs :actions="cardMenu" />

      <KanbanImportTicketModal
        :open="kanban.importTicketModalOpen"
        :target-workstream-tag="kanban.importTicketTargetTag"
        @close="kanban.closeImportTicketModal()"
      />

      <KanbanTicketDriftModal
        :open="kanban.driftModalTag !== null"
        :workstream-tag="kanban.driftModalTag"
        @close="kanban.closeDriftModal()"
      />

      <!-- Discard unsaved changes confirm -->
      <UModal
        :open="sidePanel.confirmDiscardOpen.value"
        title="Discard changes?"
        @update:open="
          (v) => {
            if (!v) sidePanel.resolveDiscard(false)
          }
        "
      >
        <template #body>
          <p class="text-sm text-default">You have unsaved changes in this card. Discard them?</p>
        </template>
        <template #footer>
          <div class="flex items-center justify-end gap-2">
            <UButton
              variant="ghost"
              label="Keep editing"
              @click="sidePanel.resolveDiscard(false)"
            />
            <UButton
              color="error"
              label="Discard"
              @click="sidePanel.resolveDiscard(true)"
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
          <p
            v-if="archiveKanban"
            class="text-sm text-default"
          >
            Delete <strong>{{ kanban.selectedCount }}</strong>
            {{ kanban.selectedCount === 1 ? 'card' : 'cards' }}? The card files move to
            <code>.kleron/board/.arch/</code>, so you can restore them from there.
          </p>
          <p
            v-else
            class="text-sm text-default"
          >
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
import { notifyError } from '@renderer/utils/notifyError'
import { ref, computed, watch, onMounted, onBeforeUnmount, provide } from 'vue'
import { storeToRefs } from 'pinia'
import type {
  KanbanBoardGroupBy,
  KanbanBoardStorage,
  KanbanCard,
  KanbanColumn,
  KanbanCardProperties,
  KanbanViewMode
} from '@shared/kanban'
import { AGENT_TODO_STATUS, TRIAGE_STATUS, normalizeKanbanCardProperties } from '@shared/kanban'
import { DEFAULT_TRACKER_REFRESH_TTL_MS } from '@shared/trackers'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import DockviewProviders from '../DockviewProviders.vue'
import KanbanToolbar from './KanbanToolbar.vue'
import KanbanTriageSection from './KanbanTriageSection.vue'
import KanbanLocalBoardBanner from './KanbanLocalBoardBanner.vue'
import KanbanChecksBanner from './KanbanChecksBanner.vue'
import KanbanBoard from './KanbanBoard.vue'
import KanbanStreamsView from './KanbanStreamsView.vue'
import KanbanSidePanel from './KanbanSidePanel.vue'
import KanbanCardView from './KanbanCardView.vue'
import KanbanCardEditor from './KanbanCardEditor.vue'
import KanbanWorkstreamPanel from './KanbanWorkstreamPanel.vue'
import KanbanImportTicketModal from './KanbanImportTicketModal.vue'
import KanbanTicketDriftModal from './KanbanTicketDriftModal.vue'
import KanbanCardActionDialogs from './KanbanCardActionDialogs.vue'
import { KANBAN_CARD_MENU, useKanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const kanban = useKanbanStore()
const sidePanel = useKanbanSidePanel()

// The slideout opens on the read view. Inline quick-add creates cards on the
// board, so this panel never mounts the editor for a new (null) card.
const cardMode = ref<'view' | 'edit'>('view')

function openCardReadView(taskId: string): void {
  const same =
    sidePanel.activePanel.value === 'card' && sidePanel.editingCard.value?.taskId === taskId
  if (same) {
    sidePanel.guardDirty(() => {
      cardMode.value = 'view'
    })
    return
  }
  sidePanel.openCard(taskId)
}

function cancelCardEdit(): void {
  sidePanel.guardDirty(() => {
    cardMode.value = 'view'
  })
}

/** Card the ⋯ menu's Edit asked for; it opens straight into the form. */
let pendingEditTaskId: string | null = null

function openCardEditor(taskId: string): void {
  if (sidePanel.activePanel.value === 'card' && sidePanel.editingCard.value?.taskId === taskId) {
    cardMode.value = 'edit'
    return
  }
  pendingEditTaskId = taskId
  sidePanel.openCard(taskId)
}

watch(
  () => sidePanel.editingCard.value?.taskId,
  (taskId) => {
    cardMode.value = taskId && taskId === pendingEditTaskId ? 'edit' : 'view'
    pendingEditTaskId = null
  }
)

const { pinToChat, requestDelete } = useKanbanCardActions()
// One card-menu instance for every card and Streams row on this board (WS30-3).
const cardMenu = useKanbanCardMenu({
  onEdit: (card) => openCardEditor(card.taskId),
  onPinToChat: pinToChat,
  onDelete: (card) => void requestDelete(card),
  onRename: (card) => kanban.setRenamingCard(card.taskId)
})
provide(KANBAN_CARD_MENU, cardMenu)
const toast = useToast()

// The board snapshot, columns, and card groupings all live in the kanban store
// (C3) — the single source of truth shared with the card popovers and worktree
// badges. The panel keeps only view-local state: search, density, hidden
// columns, and the edit/delete modals.
const { snapshot, loading, refreshing, error, triageCards } = storeToRefs(kanban)
const initializing = ref(false)
const selectedInitStorage = ref<KanbanBoardStorage>(
  settingsStore.get('kanban.defaultBoardStorage') as KanbanBoardStorage
)
watch(
  () => settingsStore.get('kanban.defaultBoardStorage') as KanbanBoardStorage,
  (next) => {
    selectedInitStorage.value = next
  }
)

const initStorageCaption = computed(() => {
  if (selectedInitStorage.value === 'gitignore') {
    return 'Local via .gitignore — ideal for personal repositories'
  }
  if (selectedInitStorage.value === 'tracked') {
    return 'Tracked in git — board files commit with the project'
  }
  return 'Local via .git/info/exclude — keeps git status clean'
})

const initStorageMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Local (.git/info/exclude)',
      description: 'Default — zero diff in company repos',
      type: 'checkbox',
      checked: selectedInitStorage.value === 'exclude',
      onSelect: () => {
        selectedInitStorage.value = 'exclude'
      }
    },
    {
      label: 'Local (.gitignore)',
      description: 'Personal repo — adds rules to .gitignore',
      type: 'checkbox',
      checked: selectedInitStorage.value === 'gitignore',
      onSelect: () => {
        selectedInitStorage.value = 'gitignore'
      }
    },
    {
      label: 'Tracked in git',
      description: 'Commit board files alongside the project',
      type: 'checkbox',
      checked: selectedInitStorage.value === 'tracked',
      onSelect: () => {
        selectedInitStorage.value = 'tracked'
      }
    }
  ]
])
const toolbarRef = ref<InstanceType<typeof KanbanToolbar> | null>(null)

// Card properties are persisted in settings so the choice sticks across sessions;
// the toolbar control and the Kanban settings tab both write here.
const cardProperties = computed<KanbanCardProperties>({
  get: () => normalizeKanbanCardProperties(settingsStore.get('kanban.cardProperties')),
  set: (v: KanbanCardProperties) => settingsStore.set('kanban.cardProperties', v)
})

const boardGroupBy = computed<KanbanBoardGroupBy>({
  get: () => (settingsStore.get('kanban.boardGroupBy') as KanbanBoardGroupBy) ?? 'none',
  set: (v: KanbanBoardGroupBy) => settingsStore.set('kanban.boardGroupBy', v)
})

const boardRef = ref<InstanceType<typeof KanbanBoard> | null>(null)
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

// Agent To Do appears only when Familiar Squad is enabled or cards already live in it (V3).
const showAgentTodo = computed(
  () =>
    Boolean(settingsStore.get('familiar.enabled')) ||
    kanban.allCards.some((c) => c.status === AGENT_TODO_STATUS)
)

const columns = computed<KanbanColumn[]>(() =>
  showAgentTodo.value ? kanban.columns : kanban.columns.filter((c) => c.id !== AGENT_TODO_STATUS)
)

const sidePanelTitle = computed(() => {
  if (sidePanel.activePanel.value === 'workstreams') return 'Workstreams'
  return sidePanel.editingCard.value?.title ?? 'Card Detail'
})

watch(
  () => sidePanel.activePanel.value,
  (panel, oldPanel) => {
    if (!panel || oldPanel) return
    const col = sidePanel.editingCard.value?.status ?? kanban.selectedColumnId
    if (col) boardRef.value?.setScrollTarget(col)
  }
)

// Escape closes the open side panel (card editor / workstream manager). Scoped
// to the panel root so it only fires while the kanban panel has focus — and we
// bail when an overlay (select menu, popover, or any confirm modal) is open so
// Escape dismisses that first. `close()` runs the dirty-guard, prompting before
// discarding unsaved edits. When no side panel is open this is a no-op and the
// board's own Escape (clear selection) handles it.
function onPanelKeydown(e: KeyboardEvent): void {
  // Ctrl/Cmd+F in the panel jumps to the board filter; an editor in the side
  // panel keeps it for its own find.
  const inEditor = e.target instanceof Element && !!e.target.closest('.cm-editor')
  if (
    e.key.toLowerCase() === 'f' &&
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    !e.altKey &&
    !inEditor &&
    !e.defaultPrevented
  ) {
    e.preventDefault()
    toolbarRef.value?.focusFilter()
    return
  }
  if (e.key !== 'Escape' || sidePanel.activePanel.value === null) return
  if (document.querySelector('[role="listbox"],[role="menu"],[role="dialog"]')) return
  e.preventDefault()
  e.stopPropagation()
  sidePanel.close()
}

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

const filteredBoardCards = computed(() => kanban.filterBoardCards(boardCards.value))

const load = (): Promise<void> => kanban.load()
const refresh = (): Promise<void> => kanban.refresh()

async function initBoard(storage?: KanbanBoardStorage): Promise<void> {
  initializing.value = true
  try {
    await kanban.initBoard(storage ? { storage } : undefined)
  } catch (e) {
    notifyError({ title: 'Could not initialize board', error: e })
  } finally {
    initializing.value = false
  }
}

async function saveCardInline(
  taskId: string | null,
  data: KanbanCardCreate | KanbanCardUpdate
): Promise<void> {
  try {
    if (taskId === null) {
      await kanban.createCard(data as KanbanCardCreate)
    } else {
      await kanban.updateCard(taskId, data as KanbanCardUpdate)
    }
    if (taskId !== null) cardMode.value = 'view'
    toast.add({
      title: 'Card saved',
      icon: 'i-lucide-check',
      color: 'success'
    })
  } catch (e) {
    notifyError({ title: 'Could not save card', error: e })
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
    notifyError({ title: 'Could not create card', error: e })
  }
}

const archiveKanban = computed(() => settingsStore.get('archive.kanban'))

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
    notifyError({ title: `Could not delete ${failures} of ${cards.length} cards` })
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

async function onAcceptTriage(card: KanbanCard, toStatus: string): Promise<void> {
  try {
    await kanban.moveCard(card.taskId, toStatus)
  } catch (e) {
    notifyError({ title: 'Could not accept card', error: e })
  }
}

async function onDismissTriage(card: KanbanCard): Promise<void> {
  await requestDelete(card)
}

function passiveRefreshTickets(): void {
  if (!appStore.currentProject || !settingsStore.get('trackers.enabled')) return
  void kanban.refreshAllBoundWorkstreams({
    passive: true,
    minTtlMs: DEFAULT_TRACKER_REFRESH_TTL_MS
  })
}

function onWindowFocus(): void {
  passiveRefreshTickets()
}

onMounted(() => {
  window.addEventListener('focus', onWindowFocus)
  void kanban.init().then(() => {
    passiveRefreshTickets()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('focus', onWindowFocus)
  kanban.teardown()
})
</script>
