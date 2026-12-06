<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <UButton
        class="shrink-0"
        label="Back"
        icon="i-lucide-arrow-left"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="emit('back')"
      />
      <p class="type-section-label min-w-0 flex-1 truncate text-muted">{{ heading }}</p>
      <div
        v-if="workstream"
        class="flex shrink-0 items-center gap-1"
      >
        <UButton
          v-if="mode === 'read' && trackersEnabled && !workstream.ticket"
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-link"
          label="Bind ticket"
          @click="kanban.requestImportTicketModal(workstream.tag)"
        />
        <UButton
          v-if="mode === 'read'"
          size="xs"
          icon="i-lucide-pencil"
          label="Edit"
          @click="emit('edit')"
        />
        <UTooltip text="Delete">
          <UButton
            size="xs"
            variant="ghost"
            color="error"
            icon="i-lucide-trash-2"
            :aria-label="`Delete ${workstream.name}`"
            @click="emit('delete', workstream)"
          />
        </UTooltip>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <KanbanWorkstreamForm
        v-if="mode === 'create' || (mode === 'edit' && workstream)"
        :mode="mode === 'create' ? 'create' : 'edit'"
        :workstream="workstream ?? null"
        @cancel="emit('cancel')"
        @saved="emit('saved', $event)"
      />
      <div
        v-else-if="workstream"
        class="space-y-4 p-3"
      >
        <div class="flex items-start gap-2">
          <span
            class="mt-1.5 size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
            :style="workstreamDotStyle(workstream.color)"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <p class="type-item-title text-default">{{ workstream.name }}</p>
            <p class="text-xs text-muted">{{ workstreamColorName(workstream.color) }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <UBadge
              v-if="workstream.ticketKey"
              icon="i-lucide-ticket"
              color="neutral"
              variant="outline"
              :label="workstream.ticketKey"
              class="rounded-sm px-1.5 py-0.5 text-xs font-mono font-medium"
            />
            <UBadge
              :color="workstreamBadgeColor(workstream.color)"
              variant="subtle"
              :label="workstream.tag"
              class="rounded-sm px-1.5 py-0.5 text-xs font-medium"
            />
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <UTooltip
            v-if="chatAvailable"
            :text="
              refineAgent
                ? 'Open a chat seeded with this workstream and its cards to sharpen scope and break down tasks'
                : 'Configure an agent in Settings to refine in chat'
            "
          >
            <UButton
              size="xs"
              variant="soft"
              color="primary"
              icon="i-lucide-sparkles"
              label="Refine / Break down in chat"
              :loading="refining"
              :disabled="!refineAgent"
              data-testid="refine-workstream-chat-btn"
              @click="void handleRefineInChat()"
            />
          </UTooltip>
          <UButton
            size="xs"
            variant="soft"
            color="neutral"
            icon="i-lucide-clipboard-list"
            label="Copy status summary"
            data-testid="copy-workstream-summary-btn"
            @click="void copyWorkstreamStatusSummary(workstream)"
          />
        </div>

        <KanbanWorkstreamTicketSection
          v-if="workstream.ticket"
          :workstream="workstream"
        />

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Description</p>
          <MarkdownViewer
            v-if="workstream.description"
            :content="workstream.description"
            class="max-h-64 rounded-lg ring-1 ring-default"
          />
          <p
            v-else
            class="text-sm text-muted"
          >
            No description.
          </p>
        </div>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Depends on</p>
          <div
            v-if="dependencies.length"
            class="flex flex-wrap gap-1.5"
          >
            <UBadge
              v-for="dep in dependencies"
              :key="dep.tag"
              :color="workstreamBadgeColor(dep.color)"
              variant="subtle"
              :label="dep.name ? `${dep.tag} · ${dep.name}` : dep.tag"
            />
          </div>
          <p
            v-else
            class="text-sm text-muted"
          >
            None
          </p>
        </div>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Cards</p>
          <p
            v-if="statusCounts.length === 0"
            class="text-sm text-muted"
          >
            No cards yet.
          </p>
          <dl
            v-else
            class="space-y-1"
          >
            <div
              v-for="row in statusCounts"
              :key="row.id"
              class="flex items-center gap-2 text-sm"
            >
              <UIcon
                :name="row.icon"
                class="size-3.5 shrink-0"
                :class="row.color"
              />
              <dt class="min-w-0 flex-1 truncate text-muted">{{ row.title }}</dt>
              <dd class="shrink-0 tabular-nums text-default">{{ row.count }}</dd>
            </div>
            <div class="flex items-center gap-2 pt-1 text-sm">
              <dt class="min-w-0 flex-1 text-default">Total</dt>
              <dd class="shrink-0 tabular-nums text-default">{{ cardTotal }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <p
        v-else
        class="p-3 text-sm text-muted"
      >
        This {{ singularLower }} is no longer available.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
import { TRIAGE_STATUS } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { workstreamColorName } from '@renderer/utils/workstreamLabel'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import KanbanWorkstreamForm from './KanbanWorkstreamForm.vue'
import KanbanWorkstreamTicketSection from './KanbanWorkstreamTicketSection.vue'

const props = defineProps<{
  mode: 'read' | 'edit' | 'create'
  tag: string | null
}>()

const emit = defineEmits<{
  back: []
  edit: []
  cancel: []
  saved: [workstream: Workstream]
  delete: [workstream: Workstream]
  missing: []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const { availableAgents } = useAgentConfig()
const { refineWorkstreamInChat } = useKickoff()
const { copyWorkstreamStatusSummary } = useKanbanCardActions()
const trackersEnabled = computed(() => settingsStore.get('trackers.enabled'))
const chatAvailable = computed(() => layoutStore.isPanelAvailable('chat'))
const refineAgent = computed(() => chatStore.selectedAgent ?? availableAgents.value[0] ?? null)
const refining = ref(false)

async function handleRefineInChat(): Promise<void> {
  if (!workstream.value || refining.value) return
  refining.value = true
  try {
    await refineWorkstreamInChat({
      workstream: workstream.value,
      agent: refineAgent.value
    })
  } finally {
    refining.value = false
  }
}

const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const singularLower = computed(() => typeName.value.toLowerCase())
const workstream = computed(() => (props.tag ? kanban.workstreamByTag(props.tag) : undefined))

const heading = computed(() => {
  if (props.mode === 'create') return `New ${singularLower.value}`
  if (props.mode === 'edit') return `Edit ${props.tag ?? ''}`.trim()
  return typeName.value
})

const dependencies = computed(() =>
  (workstream.value?.dependsOn ?? []).map((tag) => {
    const dep = kanban.workstreamByTag(tag)
    return { tag, name: dep?.name, color: dep?.color }
  })
)

const statusCounts = computed(() => {
  const tag = props.tag
  if (!tag) return []
  const counts = new Map<string, number>()
  for (const card of kanban.allCards) {
    if (card.workstream !== tag) continue
    counts.set(card.status, (counts.get(card.status) ?? 0) + 1)
  }
  const ordered = kanban.columns.map((col) => col.id)
  if (!ordered.includes(TRIAGE_STATUS)) ordered.push(TRIAGE_STATUS)
  for (const id of counts.keys()) {
    if (!ordered.includes(id)) ordered.push(id)
  }
  return ordered
    .filter((id) => (counts.get(id) ?? 0) > 0)
    .map((id) => {
      const meta = kanbanStatusMeta(id)
      return {
        id,
        title: kanban.columnTitle(id),
        count: counts.get(id) ?? 0,
        icon: meta.icon,
        color: meta.color
      }
    })
})

const cardTotal = computed(() => statusCounts.value.reduce((sum, row) => sum + row.count, 0))

watch(
  () => [props.mode, props.tag, kanban.workstreamSnapshot] as const,
  () => {
    if (props.mode === 'create' || !props.tag || !kanban.workstreamSnapshot) return
    if (!kanban.workstreamByTag(props.tag)) emit('missing')
  }
)
</script>
