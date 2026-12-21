<template>
  <DockviewProviders>
    <div
      ref="panelRootRef"
      class="w-full h-full flex flex-col overflow-hidden"
      tabindex="-1"
      data-tour-id="kanban"
      @keydown="onPanelKeydown"
    >
      <template v-if="hasBeenShown">
        <!-- No project open -->
        <div
          v-if="!appStore.currentProject"
          class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
        >
          <UIcon
            name="i-tabler-layout-kanban"
            class="size-10 text-muted mb-3"
          />
          <p class="text-sm text-muted">No project open</p>
        </div>

        <!-- Loading (or initial frame before first load settles): hold off showing
           the spinner for 150ms so fast local board reads never flash. -->
        <div
          v-else-if="(loading || !hasLoaded) && !snapshot"
          class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
        >
          <UIcon
            v-if="showLoadingSpinner"
            name="i-tabler-loader-2"
            class="size-8 text-muted animate-spin motion-reduce:animate-none"
          />
        </div>

        <!-- Error -->
        <div
          v-else-if="error"
          class="flex-1 flex flex-col items-center justify-center p-8 text-muted"
        >
          <UIcon
            name="i-tabler-alert-circle"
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
            name="i-tabler-layout-kanban"
            class="size-10 text-muted mb-3"
          />
          <p class="text-sm text-muted mb-4">No board found for this project.</p>
          <UFieldGroup>
            <UButton
              icon="i-tabler-plus"
              label="Initialize Board"
              :loading="initializing"
              @click="initBoard(selectedInitStorage)"
            />
            <UDropdownMenu
              :items="initStorageMenuItems"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-tabler-chevron-down"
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
          <DefineBoardCanvas>
            <div class="flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden">
              <KanbanTriageQueue
                v-if="kanban.activeScope === 'triage'"
                :cards="triageCards"
                :columns="columns"
                :active-task-id="sidePanel.editingCard.value?.taskId"
                @accept="onAcceptTriage"
                @dismiss="onDismissTriage"
                @open="(card) => openCardInspector(card.taskId)"
              />
              <KanbanWorkstreamsManager v-else-if="kanban.activeScope === 'workstreams'" />
              <KanbanBoard
                v-else-if="effectiveView === 'board'"
                ref="boardRef"
                :columns="visibleColumns"
                :all-columns="columns"
                :cards="scopedFilteredCards"
                :card-properties="cardProperties"
                :board-group-by="boardGroupBy"
                :has-hidden-columns="hiddenColumnIds.length > 0"
                @edit="(card) => openCardInspector(card.taskId)"
                @pin-to-chat="pinToChat"
                @delete="requestDelete"
                @create="createCard"
                @hide-column="setColumnHidden($event, true)"
                @delete-selected="requestDeleteSelected"
              />
              <KanbanListView
                v-else
                :workstreams="kanban.workstreams"
                :cards="scopedFilteredCards"
                :columns="columns"
                :list-group-by="listGroupBy"
                :workstreams-enabled="workstreamsEnabled"
                :filter-empty="kanban.boardFilterActive"
                :active-task-id="sidePanel.editingCard.value?.taskId"
                @update:list-group-by="listGroupBy = $event"
                @edit="(card) => openCardInspector(card.taskId)"
                @pin-to-chat="pinToChat"
                @delete="requestDelete"
                @delete-selected="requestDeleteSelected"
              />
            </div>
          </DefineBoardCanvas>

          <!-- Canvas Push: inspector expands to fill only the Kanban panel canvas (zero modal backdrop) -->
          <KanbanCardInspector
            v-if="isPushMode && sidePanel.editingCard.value"
            ref="inspectorRef"
            :card="sidePanel.editingCard.value"
            :columns="columns"
            mode="push"
            :card-index="inspectorCardIndex"
            :card-total="inspectorVisibleCards.length"
            :initial-edit-body="openBodyEditOnMount"
            class="flex-1 min-h-0"
            @close="sidePanel.close()"
            @toggle-mode="toggleInspectorMode"
            @step="stepInspectorCard"
            @dock-tab="onDockTab"
            @open-card="openCardInspector"
            @open-file="openFile"
            @pin-to-chat="pinToChat"
            @scope-changed="onPeekScopeChanged"
            @edit-workstream="onPeekEditWorkstream"
          />

          <!-- Board / List (with optional Bottom Split USplitter inspector) -->
          <template v-else>
            <KanbanToolbar
              ref="toolbarRef"
              :cards="scopedBoardCards"
              :shown="scopedFilteredCards.length"
              :card-properties="cardProperties"
              :board-group-by="boardGroupBy"
              :list-group-by="listGroupBy"
              :columns="columns"
              :hidden-column-ids="hiddenColumnIds"
              :view-mode="effectiveView"
              :workstreams-enabled="workstreamsEnabled"
              :refreshing="refreshing"
              @update:card-properties="cardProperties = $event"
              @update:board-group-by="boardGroupBy = $event"
              @update:list-group-by="listGroupBy = $event"
              @update:view-mode="viewMode = $event"
              @toggle-column="toggleColumnVisibility"
              @refresh="refresh"
            />
            <KanbanLocalBoardBanner />
            <KanbanChecksBanner />
            <KanbanActiveFilterStrip
              v-if="!isDedicatedView && kanban.boardFilterActive"
              :shown="scopedFilteredCards.length"
              :total="scopedBoardCards.length"
            />
            <KanbanWorkstreamContextStrip
              v-if="activeScopedWorkstream"
              :workstream="activeScopedWorkstream"
            />

            <USplitter
              v-if="isBottomSplit && sidePanel.editingCard.value"
              orientation="vertical"
              :items="verticalSplitterItems"
              :hit-area-margins="{ coarse: 8, fine: 4 }"
              class="flex-1 min-h-0"
              :ui="{ handle: panelSashClass('vertical') }"
              data-kanban-vertical-splitter
              @layout="onVerticalLayout"
            >
              <template #board>
                <ReuseBoardCanvas />
              </template>
              <template #inspector>
                <KanbanCardInspector
                  ref="inspectorRef"
                  :card="sidePanel.editingCard.value"
                  :columns="columns"
                  mode="bottom"
                  :card-index="inspectorCardIndex"
                  :card-total="inspectorVisibleCards.length"
                  :initial-edit-body="openBodyEditOnMount"
                  @close="sidePanel.close()"
                  @toggle-mode="toggleInspectorMode"
                  @step="stepInspectorCard"
                  @dock-tab="onDockTab"
                  @open-card="openCardInspector"
                  @open-file="openFile"
                  @pin-to-chat="pinToChat"
                  @scope-changed="onPeekScopeChanged"
                  @edit-workstream="onPeekEditWorkstream"
                />
              </template>
            </USplitter>

            <ReuseBoardCanvas v-else />
          </template>
        </template>

        <KanbanCardActionDialogs :actions="cardMenu" />

        <KanbanImportTicketModal
          v-if="kanban.importTicketModalOpen"
          :open="kanban.importTicketModalOpen"
          :target-workstream-tag="kanban.importTicketTargetTag"
          @close="kanban.closeImportTicketModal()"
        />

        <KanbanTicketDriftModal
          v-if="kanban.driftModalTag !== null"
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
      </template>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { notifyError } from '@renderer/utils/notifyError'
import { panelSashClass } from '../_shared/panelSash'
import {
  ref,
  computed,
  defineAsyncComponent,
  watch,
  onMounted,
  onBeforeUnmount,
  provide
} from 'vue'
import { storeToRefs } from 'pinia'
import { createReusableTemplate } from '@vueuse/core'
import type {
  KanbanBoardGroupBy,
  KanbanBoardStorage,
  KanbanCard,
  KanbanCardCreate,
  KanbanColumn,
  KanbanCardProperties,
  KanbanInspectorMode,
  KanbanListGroupBy,
  KanbanViewMode
} from '@shared/kanban'
import { AGENT_TODO_STATUS, TRIAGE_STATUS, normalizeKanbanCardProperties } from '@shared/kanban'
import { DEFAULT_TRACKER_REFRESH_TTL_MS } from '@shared/trackers'
import type { DropdownMenuItem, SplitterItem } from '@nuxt/ui'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import {
  usePanelFirstShown,
  type PanelVisibilityApi
} from '@renderer/composables/usePanelFirstShown'
import DockviewProviders from '../DockviewProviders.vue'
import KanbanToolbar from './KanbanToolbar.vue'
import KanbanActiveFilterStrip from './KanbanActiveFilterStrip.vue'
import KanbanWorkstreamContextStrip from './KanbanWorkstreamContextStrip.vue'
import KanbanTriageQueue from './KanbanTriageQueue.vue'
import KanbanWorkstreamsManager from './KanbanWorkstreamsManager.vue'
import KanbanLocalBoardBanner from './KanbanLocalBoardBanner.vue'
import KanbanChecksBanner from './KanbanChecksBanner.vue'
import KanbanBoard from './KanbanBoard.vue'
import KanbanListView from './KanbanListView.vue'
import KanbanCardInspector from './KanbanCardInspector.vue'
import KanbanCardActionDialogs from './KanbanCardActionDialogs.vue'
import { KANBAN_CARD_MENU, useKanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { isMac, isPrimaryModifier } from '@shared/platform'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'

// Rare external-tracker modals: lazy-loaded on open so their forms/USelect
// dependencies stay out of the KanbanPanel initial chunk.
const KanbanImportTicketModal = defineAsyncComponent(() => import('./KanbanImportTicketModal.vue'))
const KanbanTicketDriftModal = defineAsyncComponent(() => import('./KanbanTicketDriftModal.vue'))

const MIN_BOTTOM_SIZE = 20
const MAX_BOTTOM_SIZE = 75

const [DefineBoardCanvas, ReuseBoardCanvas] = createReusableTemplate()

const props = defineProps<{
  params?: {
    api?: PanelVisibilityApi
    params?: Record<string, unknown>
  }
}>()

const hasBeenShown = usePanelFirstShown(props.params?.api)

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const kanban = useKanbanStore()
const layoutStore = useLayoutStore()
const sidePanel = useKanbanSidePanel()

const inspectorRef = ref<InstanceType<typeof KanbanCardInspector> | null>(null)
const openBodyEditOnMount = ref(false)

const inspectorMode = computed<KanbanInspectorMode>({
  get: () => (settingsStore.get('kanban.inspectorMode') as KanbanInspectorMode) || 'bottom',
  set: (v: KanbanInspectorMode) => void settingsStore.set('kanban.inspectorMode', v)
})

const isInspectorOpen = computed(
  () => sidePanel.activePanel.value === 'card' && Boolean(sidePanel.editingCard.value)
)
const isPushMode = computed(() => isInspectorOpen.value && inspectorMode.value === 'push')
const isBottomSplit = computed(() => isInspectorOpen.value && inspectorMode.value === 'bottom')

function clampBottomSize(value: number): number {
  return Math.min(MAX_BOTTOM_SIZE, Math.max(MIN_BOTTOM_SIZE, Math.round(value)))
}

const storedBottomSize = clampBottomSize(
  Number(settingsStore.get('kanban.inspectorBottomSize')) || 42
)

const verticalSplitterItems = computed<SplitterItem[]>(() => {
  const bottomSize = clampBottomSize(
    Number(settingsStore.get('kanban.inspectorBottomSize')) || storedBottomSize
  )
  return [
    {
      id: 'board',
      slot: 'board',
      order: 1,
      defaultSize: 100 - bottomSize,
      minSize: 100 - MAX_BOTTOM_SIZE,
      maxSize: 100 - MIN_BOTTOM_SIZE,
      class: 'flex flex-col min-w-0 min-h-0 overflow-hidden'
    },
    {
      id: 'inspector',
      slot: 'inspector',
      order: 2,
      defaultSize: bottomSize,
      minSize: MIN_BOTTOM_SIZE,
      maxSize: MAX_BOTTOM_SIZE,
      class: 'flex flex-col min-w-0 min-h-0 overflow-hidden'
    }
  ]
})

let bottomSplitTimer: ReturnType<typeof setTimeout> | null = null
let lastPersistedBottomSize = storedBottomSize

function onVerticalLayout(sizes: number[]): void {
  const bottom = sizes[1]
  if (typeof bottom !== 'number' || !Number.isFinite(bottom)) return
  const next = clampBottomSize(bottom)
  if (next === lastPersistedBottomSize) return
  if (bottomSplitTimer) clearTimeout(bottomSplitTimer)
  bottomSplitTimer = setTimeout(() => {
    bottomSplitTimer = null
    lastPersistedBottomSize = next
    void settingsStore.set('kanban.inspectorBottomSize', next)
  }, 200)
}

function toggleInspectorMode(): void {
  inspectorMode.value = inspectorMode.value === 'push' ? 'bottom' : 'push'
}

function openCardInspector(taskId: string): void {
  openBodyEditOnMount.value = false
  sidePanel.openCard(taskId)
}

function openCardEditor(taskId: string): void {
  if (sidePanel.activePanel.value === 'card' && sidePanel.editingCard.value?.taskId === taskId) {
    inspectorRef.value?.startBodyEdit()
    return
  }
  openBodyEditOnMount.value = true
  sidePanel.openCard(taskId)
}

// Clear one-shot body-edit flag once the newly opened card mounts.
watch(
  () => sidePanel.editingCard.value?.taskId,
  (taskId) => {
    if (!taskId) {
      openBodyEditOnMount.value = false
      return
    }
    if (openBodyEditOnMount.value) {
      queueMicrotask(() => {
        openBodyEditOnMount.value = false
      })
    }
  }
)

// Single-clicking another card while Bottom Split is open live-syncs the inspector
// cleanly, while Cmd/Ctrl-click and Shift-click continue multi-selecting.
watch(
  () => kanban.selectedCardIds,
  (ids) => {
    if (!isBottomSplit.value) return
    if (kanban.lastSelectionMode !== 'replace' || ids.size !== 1) return
    const [taskId] = ids
    if (!taskId || taskId === sidePanel.editingCard.value?.taskId) return
    openCardInspector(taskId)
  }
)

// If the inspected card is deleted externally, close the empty inspector cleanly.
watch(
  () => [sidePanel.activePanel.value, sidePanel.editingCard.value] as const,
  ([panel, card]) => {
    if (panel === 'card' && !card && kanban.snapshot) {
      sidePanel.close()
    }
  }
)

const inspectorVisibleCards = computed(() => kanban.visibleCards)
const inspectorCardIndex = computed(() => {
  const currentId = sidePanel.editingCard.value?.taskId
  if (!currentId) return -1
  return inspectorVisibleCards.value.findIndex((c) => c.taskId === currentId)
})

function stepInspectorCard(delta: -1 | 1): void {
  const visible = inspectorVisibleCards.value
  if (visible.length === 0) return
  const currentId =
    sidePanel.editingCard.value?.taskId ??
    (kanban.selectedCards.length === 1 ? kanban.selectedCards[0].taskId : null)
  const idx = currentId ? visible.findIndex((c) => c.taskId === currentId) : -1
  const nextIdx =
    idx === -1
      ? delta > 0
        ? 0
        : visible.length - 1
      : (idx + delta + visible.length) % visible.length
  const target = visible[nextIdx]
  if (!target) return
  sidePanel.guardDirty(() => {
    kanban.selectCard(target.taskId, 'replace')
    if (isInspectorOpen.value) {
      openCardInspector(target.taskId)
    }
  })
}

function onDockTab(card: KanbanCard): void {
  const title = card.workstreamId ? `${card.workstreamId} · ${card.title}` : card.title
  layoutStore.openKanbanCardPanel(card.taskId, title)
}

function onPeekScopeChanged(): void {
  if (isPushMode.value) {
    inspectorMode.value = 'bottom'
  }
}

function onPeekEditWorkstream(): void {
  if (isPushMode.value) {
    sidePanel.close()
  }
}

const { pinToChat, requestDelete } = useKanbanCardActions()
// One card-menu instance for every card and List row on this board (WS30-3).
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
const { snapshot, loading, hasLoaded, refreshing, error, triageCards } = storeToRefs(kanban)

// Delay the loading spinner so fast local disk reads (~5-15ms) never flash.
const SPINNER_DELAY_MS = 150
const showLoadingSpinner = ref(false)
let spinnerTimer: ReturnType<typeof setTimeout> | null = null

function clearSpinnerTimer(): void {
  if (spinnerTimer) {
    clearTimeout(spinnerTimer)
    spinnerTimer = null
  }
}

watch(
  () => hasBeenShown.value && (loading.value || !hasLoaded.value) && !snapshot.value,
  (waiting) => {
    clearSpinnerTimer()
    if (!waiting) {
      showLoadingSpinner.value = false
      return
    }
    spinnerTimer = setTimeout(() => {
      spinnerTimer = null
      showLoadingSpinner.value = true
    }, SPINNER_DELAY_MS)
  },
  { immediate: true }
)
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

const listGroupBy = computed<KanbanListGroupBy>({
  get: () => (settingsStore.get('kanban.listGroupBy') as KanbanListGroupBy) ?? 'status',
  set: (v: KanbanListGroupBy) => settingsStore.set('kanban.listGroupBy', v)
})

const boardRef = ref<InstanceType<typeof KanbanBoard> | null>(null)
const bulkDeleteOpen = ref(false)

// Board ⇄ List layout. The chosen mode persists in settings so the palette
// toggle and the toolbar tabs share one source.
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const viewMode = computed<KanbanViewMode>({
  get: () => settingsStore.get('kanban.viewMode') as KanbanViewMode,
  set: (v: KanbanViewMode) => settingsStore.set('kanban.viewMode', v)
})
const effectiveView = computed<KanbanViewMode>(() => viewMode.value)

// Agent To Do appears only when Familiar Squad is enabled or cards already live in it (V3).
const showAgentTodo = computed(
  () =>
    Boolean(settingsStore.get('familiar.enabled')) ||
    kanban.allCards.some((c) => c.status === AGENT_TODO_STATUS)
)

const columns = computed<KanbanColumn[]>(() =>
  showAgentTodo.value ? kanban.columns : kanban.columns.filter((c) => c.id !== AGENT_TODO_STATUS)
)

watch(
  () => sidePanel.activePanel.value,
  (panel, oldPanel) => {
    if (!panel || oldPanel) return
    const col = sidePanel.editingCard.value?.status ?? kanban.selectedColumnId
    if (col) boardRef.value?.setScrollTarget(col)
  }
)

// Panel-scoped keyboard handling:
// - Ctrl/Cmd+F jumps to board filter (when not in CodeMirror or Canvas Push)
// - G opens Scope Deck (when not typing or in Canvas Push)
// - [ / ] step through visible cards in the inspector / board selection
// - Escape closes the card inspector (running dirty-edit guard first)
const { resolve: resolveShortcut } = useShortcuts()

function isTextEntry(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null
  return (
    !!node &&
    (node.tagName === 'INPUT' ||
      node.tagName === 'TEXTAREA' ||
      node.isContentEditable === true ||
      Boolean(node.closest('.cm-editor')))
  )
}

const OVERLAY_ROLE_SELECTOR = '[role="listbox"],[role="menu"],[role="dialog"]'
const panelRootRef = ref<HTMLElement | null>(null)

function hasOpenOverlay(): boolean {
  if (
    sidePanel.confirmDiscardOpen.value ||
    bulkDeleteOpen.value ||
    kanban.importTicketModalOpen ||
    kanban.driftModalTag !== null ||
    cardMenu.orphanOpen.value ||
    cardMenu.discardDialogOpen.value ||
    cardMenu.pickerState.value !== null
  ) {
    return true
  }

  const root = panelRootRef.value
  if (!root) return false

  if (root.querySelector(OVERLAY_ROLE_SELECTOR)) return true

  const triggers = root.querySelectorAll('[aria-expanded="true"][aria-haspopup], [aria-controls]')
  for (const trigger of triggers) {
    if (trigger.getAttribute('aria-expanded') === 'true' && trigger.hasAttribute('aria-haspopup')) {
      return true
    }
    const controls = trigger.getAttribute('aria-controls')
    if (!controls) continue
    for (const id of controls.trim().split(/\s+/)) {
      if (!id) continue
      const target = document.getElementById(id)
      if (
        target &&
        (target.matches(OVERLAY_ROLE_SELECTOR) || target.querySelector(OVERLAY_ROLE_SELECTOR))
      ) {
        return true
      }
    }
  }

  return false
}

function onPanelKeydown(e: KeyboardEvent): void {
  const inEditor = e.target instanceof Element && !!e.target.closest('.cm-editor')
  if (
    e.key.toLowerCase() === 'f' &&
    isPrimaryModifier(e) &&
    !(isMac() ? e.ctrlKey : e.metaKey) &&
    !e.shiftKey &&
    !e.altKey &&
    !inEditor &&
    !isPushMode.value &&
    !e.defaultPrevented
  ) {
    e.preventDefault()
    toolbarRef.value?.focusFilter()
    return
  }

  if (!e.defaultPrevented && !isTextEntry(e.target) && !hasOpenOverlay()) {
    const scopeDeckKey = resolveShortcut('kanban.openScopeDeck')
    if (scopeDeckKey && !isPushMode.value && matchesNuxtShortcut(e, scopeDeckKey)) {
      e.preventDefault()
      kanban.requestScopeDeckOpen()
      return
    }

    const prevKey = resolveShortcut('kanban.prevCard')
    if (prevKey && matchesNuxtShortcut(e, prevKey)) {
      e.preventDefault()
      stepInspectorCard(-1)
      return
    }

    const nextKey = resolveShortcut('kanban.nextCard')
    if (nextKey && matchesNuxtShortcut(e, nextKey)) {
      e.preventDefault()
      stepInspectorCard(1)
      return
    }

    const toggleModeKey = resolveShortcut('kanban.toggleInspectorMode')
    if (toggleModeKey && isInspectorOpen.value && matchesNuxtShortcut(e, toggleModeKey)) {
      e.preventDefault()
      toggleInspectorMode()
      return
    }
  }

  if (e.key !== 'Escape' || e.defaultPrevented || sidePanel.activePanel.value === null) return
  if (hasOpenOverlay()) return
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

const BUILT_IN_SCOPES = new Set(['all', 'live', 'triage', 'workstreams'])

const isDedicatedView = computed(
  () => kanban.activeScope === 'triage' || kanban.activeScope === 'workstreams'
)

const activeScopedWorkstream = computed(() => {
  if (!workstreamsEnabled.value || BUILT_IN_SCOPES.has(kanban.activeScope)) return undefined
  return kanban.workstreamByTag(kanban.activeScope)
})

// If the currently scoped workstream is deleted, fall back to All Work.
watch(
  () => [kanban.activeScope, kanban.workstreamSnapshot] as const,
  ([scope, snap]) => {
    if (!snap || BUILT_IN_SCOPES.has(scope)) return
    if (!kanban.workstreamByTag(scope)) {
      kanban.setActiveScope('all')
    }
  }
)

const boardCards = computed(() => kanban.allCards.filter((c) => c.status !== TRIAGE_STATUS))

const scopedBoardCards = computed(() => {
  const scope = kanban.activeScope
  if (scope === 'all') return boardCards.value
  if (scope === 'live') return kanban.liveCards
  if (scope === 'triage' || scope === 'workstreams') return []
  return kanban.cardsByWorkstream[scope] ?? []
})

const scopedFilteredCards = computed(() => kanban.visibleCards)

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
      icon: 'i-tabler-trash',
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

const isMounted = ref(false)
let didInit = false

function activateKanban(): void {
  if (didInit || !isMounted.value || !hasBeenShown.value) return
  didInit = true
  window.addEventListener('focus', onWindowFocus)
  void kanban.init().then(() => {
    passiveRefreshTickets()
  })
}

watch(hasBeenShown, () => {
  activateKanban()
})

onMounted(() => {
  isMounted.value = true
  activateKanban()
})

onBeforeUnmount(() => {
  clearSpinnerTimer()
  if (bottomSplitTimer) clearTimeout(bottomSplitTimer)
  if (didInit) {
    window.removeEventListener('focus', onWindowFocus)
    kanban.teardown()
  }
})
</script>
