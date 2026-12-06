<template>
  <div class="flex h-full min-h-0 flex-col">
    <KanbanWorkstreamList
      v-show="view === 'list'"
      class="min-h-0 flex-1"
      :selected-tag="selectedTag"
      @select="openRead"
      @create="startCreate"
    >
      <template #badge="slotProps">
        <UBadge
          v-if="slotProps.workstream.ticket?.hasDrift"
          color="warning"
          variant="subtle"
          size="sm"
          icon="i-lucide-git-compare-arrows"
          label="Ticket updated"
          role="button"
          tabindex="0"
          class="cursor-pointer"
          data-testid="workstream-list-drift-badge"
          @click.stop.prevent="kanban.openDriftModal(slotProps.workstream.tag)"
          @keydown.enter.stop.prevent="kanban.openDriftModal(slotProps.workstream.tag)"
          @keydown.space.stop.prevent="kanban.openDriftModal(slotProps.workstream.tag)"
        />
        <slot
          name="badge"
          v-bind="slotProps"
        />
      </template>
    </KanbanWorkstreamList>

    <KanbanWorkstreamDetail
      v-if="view === 'detail'"
      :key="detailMode === 'create' ? 'create' : (selectedTag ?? '')"
      class="min-h-0 flex-1"
      :mode="detailMode"
      :tag="selectedTag"
      @back="backToList"
      @edit="detailMode = 'edit'"
      @cancel="cancelDetail"
      @saved="onSaved"
      @delete="requestDelete"
      @missing="backToList"
    />

    <KanbanWorkstreamDeleteModal
      :workstream="deleteTarget"
      @close="deleteTarget = null"
      @deleted="onDeleted"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useKanbanStore } from '@renderer/stores/kanban'
import KanbanWorkstreamList from './KanbanWorkstreamList.vue'
import KanbanWorkstreamDetail from './KanbanWorkstreamDetail.vue'
import KanbanWorkstreamDeleteModal from './KanbanWorkstreamDeleteModal.vue'

type PanelView = 'list' | 'detail'
type DetailMode = 'read' | 'edit' | 'create'

const sidePanel = useKanbanSidePanel()
const kanban = useKanbanStore()

const view = ref<PanelView>('list')
const detailMode = ref<DetailMode>('read')
const selectedTag = ref<string | null>(null)
const deleteTarget = ref<Workstream | null>(null)

const dirty = computed(() => view.value === 'detail' && detailMode.value !== 'read')

function openRead(tag: string): void {
  selectedTag.value = tag
  detailMode.value = 'read'
  view.value = 'detail'
}

function startCreate(): void {
  selectedTag.value = null
  detailMode.value = 'create'
  view.value = 'detail'
}

function backToList(): void {
  detailMode.value = 'read'
  view.value = 'list'
}

function cancelDetail(): void {
  if (detailMode.value === 'edit' && selectedTag.value) {
    detailMode.value = 'read'
    return
  }
  backToList()
}

function onSaved(ws: Workstream): void {
  selectedTag.value = ws.tag
  detailMode.value = 'read'
  view.value = 'detail'
}

function requestDelete(ws: Workstream): void {
  deleteTarget.value = ws
}

function onDeleted(tag: string): void {
  deleteTarget.value = null
  if (selectedTag.value === tag) backToList()
}

watch(
  () => sidePanel.workstreamCreateOnOpen.value,
  (pending) => {
    if (!pending) return
    sidePanel.workstreamCreateOnOpen.value = false
    startCreate()
  },
  { immediate: true }
)

watch(
  () => [view.value, selectedTag.value] as const,
  ([currentView, tag]) => {
    sidePanel.setActiveWorkstreamTag(currentView === 'detail' ? tag : null)
  },
  { immediate: true }
)

onMounted(() => {
  sidePanel.registerDirty(dirty)
})

onUnmounted(() => {
  sidePanel.registerDirty(ref(false))
  sidePanel.setActiveWorkstreamTag(null)
})
</script>
