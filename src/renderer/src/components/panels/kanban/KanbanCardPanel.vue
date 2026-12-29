<template>
  <DockviewProviders>
    <div
      class="flex h-full w-full min-h-0 flex-col overflow-hidden bg-default"
      data-kanban-card-panel
    >
      <div
        v-if="!appStore.currentProject"
        class="flex flex-1 flex-col items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-tabler-layout-kanban"
          class="size-8 mb-2"
        />
        <p class="text-sm">No project open</p>
      </div>

      <div
        v-else-if="kanban.loading && !card"
        class="flex flex-1 items-center justify-center p-8 text-muted"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-6 animate-spin motion-reduce:animate-none"
        />
      </div>

      <KanbanCardInspector
        v-else-if="card"
        ref="inspectorRef"
        :card="card"
        :columns="columns"
        docked
        @open-card="onOpenCard"
        @open-file="openFile"
        @pin-to-chat="pinToChat"
      />

      <UEmpty
        v-else
        class="h-full"
        variant="naked"
        icon="i-tabler-layout-kanban"
        title="Card not found"
        description="This card may have been deleted or belongs to a different project."
      />

      <KanbanCardActionDialogs :actions="cardMenu" />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, provide, ref, watch } from 'vue'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import { AGENT_TODO_STATUS } from '@shared/kanban'
import { parsePanelId } from '@shared/panelId'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { KANBAN_CARD_MENU, useKanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { notifyError } from '@renderer/utils/notifyError'
import { openFileExternally } from '@renderer/utils/openFileExternally'
import DockviewProviders from '../DockviewProviders.vue'
import KanbanCardInspector from './KanbanCardInspector.vue'
import KanbanCardActionDialogs from './KanbanCardActionDialogs.vue'

const props = defineProps<{
  params?: {
    api?: {
      id: string
      title: string
      setTitle?: (title: string) => void
    }
    params?: { taskId?: string }
  }
}>()

const appStore = useAppStore()
const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()
const { pinToChat, requestDelete } = useKanbanCardActions()

const inspectorRef = ref<InstanceType<typeof KanbanCardInspector> | null>(null)

const taskId = computed(
  () =>
    props.params?.params?.taskId ??
    (props.params?.api ? parsePanelId(props.params.api.id).taskId : undefined) ??
    ''
)

const card = computed<KanbanCard | null>(() =>
  taskId.value ? (kanban.cardByTaskId(taskId.value) ?? null) : null
)

const showAgentTodo = computed(
  () =>
    Boolean(settingsStore.get('familiar.enabled')) ||
    kanban.allCards.some((c) => c.status === AGENT_TODO_STATUS)
)

const columns = computed<KanbanColumn[]>(() =>
  showAgentTodo.value ? kanban.columns : kanban.columns.filter((c) => c.id !== AGENT_TODO_STATUS)
)

const tabTitle = computed(() => {
  if (!card.value) return 'Card'
  return card.value.workstreamId
    ? `${card.value.workstreamId} · ${card.value.title}`
    : card.value.title
})

watch(
  tabTitle,
  (next) => {
    if (next && props.params?.api?.setTitle) {
      props.params.api.setTitle(next)
    }
  },
  { immediate: true }
)

const cardMenu = useKanbanCardMenu({
  onEdit: () => inspectorRef.value?.startBodyEdit(),
  onPinToChat: pinToChat,
  onDelete: (target) => void requestDelete(target)
})
provide(KANBAN_CARD_MENU, cardMenu)

function onOpenCard(targetTaskId: string): void {
  const target = kanban.cardByTaskId(targetTaskId)
  const title = target
    ? target.workstreamId
      ? `${target.workstreamId} · ${target.title}`
      : target.title
    : undefined
  layoutStore.openKanbanCardPanel(targetTaskId, title)
}

async function openFile(target: KanbanCard): Promise<void> {
  try {
    const path = await window.api.kanbanGetCardPath(target.taskId)
    if (path) {
      await openFileExternally(path, 'Could not open card file')
    }
  } catch (error) {
    notifyError({ title: 'Could not open card file', error })
  }
}

onMounted(() => {
  if (appStore.currentProject) {
    void kanban.ensureLoaded()
  }
})
</script>
