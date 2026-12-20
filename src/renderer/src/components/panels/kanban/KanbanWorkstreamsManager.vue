<template>
  <div
    class="flex flex-1 min-h-0 flex-col overflow-hidden"
    data-kanban-workstreams-manager
  >
    <!-- Sub-bar: search + aggregate stats on the left, actions on the right -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/30 px-4 py-1.5 shrink-0"
    >
      <div class="flex flex-wrap items-center gap-2.5 min-w-0">
        <UInput
          v-model="query"
          :aria-label="`Search ${pluralLower}`"
          size="xs"
          icon="i-lucide-search"
          :placeholder="`Search ${pluralLower}…`"
          class="w-56"
          @keydown.escape="query = ''"
        />
        <span class="type-micro text-muted tabular-nums">
          {{ workstreams.length }}
          {{ workstreams.length === 1 ? singularLower : pluralLower }}
          <template v-if="aggregateStats.total > 0">
            · {{ aggregateStats.done }}/{{ aggregateStats.total }} cards done
          </template>
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <UButton
          v-if="trackersEnabled"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-download"
          label="Import ticket"
          @click="kanban.requestImportTicketModal()"
        />
        <UButton
          size="xs"
          variant="soft"
          color="primary"
          icon="i-lucide-plus"
          :label="`New ${singularLower}`"
          data-kanban-new-workstream-btn
          @click="startCreate"
        />
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-arrow-left"
          label="All Work"
          @click="kanban.setActiveScope('all')"
        />
      </div>
    </div>

    <!-- Scrollable canvas -->
    <div class="flex-1 min-h-0 overflow-y-auto p-4">
      <div class="mx-auto flex max-w-5xl flex-col gap-4">
        <!-- Inline Create / Edit form -->
        <UCard
          v-if="formMode !== null"
          variant="soft"
          :ui="{ body: 'p-0 sm:p-0' }"
          data-kanban-workstream-inline-form
        >
          <div class="flex items-center justify-between border-b border-default px-4 py-2.5">
            <span class="type-section-label text-highlighted">
              {{
                formMode === 'create'
                  ? `New ${singularLower}`
                  : `Edit ${editingWorkstream?.tag ?? ''}`
              }}
            </span>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-x"
              aria-label="Close form"
              @click="closeForm"
            />
          </div>
          <KanbanWorkstreamForm
            :mode="formMode"
            :workstream="editingWorkstream"
            @cancel="closeForm"
            @saved="onFormSaved"
          />
        </UCard>

        <!-- Empty states -->
        <div
          v-if="workstreams.length === 0 && formMode === null"
          class="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center"
        >
          <UIcon
            name="i-lucide-layers"
            class="size-9 text-muted mb-3"
          />
          <p class="type-item-title text-highlighted">No {{ pluralLower }} yet</p>
          <p class="type-supporting text-muted mt-1">
            Group related cards under a {{ singularLower }} with its own spec, integration branch,
            and optional external ticket.
          </p>
          <UButton
            size="xs"
            variant="soft"
            color="primary"
            icon="i-lucide-plus"
            :label="`Create first ${singularLower}`"
            class="mt-4"
            @click="startCreate"
          />
        </div>

        <p
          v-else-if="rows.length === 0 && formMode === null"
          class="py-12 text-center type-supporting text-muted"
        >
          No {{ pluralLower }} match “{{ query.trim() }}”.
        </p>

        <!-- Workstreams list -->
        <div
          v-else
          class="grid grid-cols-1 gap-3"
        >
          <UCard
            v-for="row in rows"
            :key="row.ws.tag"
            variant="soft"
            :ui="{ body: 'p-4 sm:p-4' }"
            :data-kanban-workstream-card="row.ws.tag"
          >
            <div class="flex flex-col gap-3">
              <!-- Top row: identity + actions -->
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <span
                    class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
                    :style="workstreamDotStyle(row.ws.color)"
                    aria-hidden="true"
                  />
                  <UBadge
                    :color="workstreamBadgeColor(row.ws.color)"
                    variant="subtle"
                    :label="row.ws.tag"
                    size="sm"
                    class="shrink-0 font-medium"
                  />
                  <button
                    type="button"
                    class="type-item-title text-highlighted hover:text-primary truncate text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-sm"
                    @click="scopeToWorkstream(row.ws.tag)"
                  >
                    {{ row.ws.name }}
                  </button>
                </div>

                <div class="flex flex-wrap items-center gap-1 shrink-0">
                  <UButton
                    size="xs"
                    variant="soft"
                    color="neutral"
                    icon="i-lucide-arrow-up-right"
                    label="Open board"
                    @click="scopeToWorkstream(row.ws.tag)"
                  />
                  <UTooltip
                    v-if="chatAvailable"
                    :text="
                      refineAgent
                        ? 'Refine or break down in chat'
                        : 'Configure an agent in Settings to refine in chat'
                    "
                  >
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="primary"
                      icon="i-lucide-sparkles"
                      label="Refine"
                      :loading="refiningTag === row.ws.tag"
                      :disabled="!refineAgent"
                      @click="void handleRefine(row.ws)"
                    />
                  </UTooltip>
                  <UTooltip text="Copy status summary">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      icon="i-lucide-clipboard-list"
                      aria-label="Copy status summary"
                      @click="void copyWorkstreamStatusSummary(row.ws)"
                    />
                  </UTooltip>
                  <UTooltip text="Edit">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      icon="i-lucide-pencil"
                      :aria-label="`Edit ${row.ws.name}`"
                      @click="startEdit(row.ws.tag)"
                    />
                  </UTooltip>
                  <UTooltip text="Move up">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      icon="i-lucide-chevron-up"
                      :aria-label="`Move ${row.ws.name} up`"
                      :disabled="row.index === 0"
                      @click="void moveWorkstream(row.ws.tag, 'up')"
                    />
                  </UTooltip>
                  <UTooltip text="Move down">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      icon="i-lucide-chevron-down"
                      :aria-label="`Move ${row.ws.name} down`"
                      :disabled="row.index === workstreams.length - 1"
                      @click="void moveWorkstream(row.ws.tag, 'down')"
                    />
                  </UTooltip>
                  <UTooltip text="Retire">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      icon="i-lucide-archive"
                      :aria-label="`Retire ${row.ws.name}`"
                      data-kanban-retire-workstream-btn
                      @click="retireTarget = row.ws"
                    />
                  </UTooltip>
                  <UTooltip text="Delete">
                    <UButton
                      size="xs"
                      variant="ghost"
                      color="error"
                      icon="i-lucide-trash-2"
                      :aria-label="`Delete ${row.ws.name}`"
                      @click="deleteTarget = row.ws"
                    />
                  </UTooltip>
                </div>
              </div>

              <!-- Description snippet -->
              <p
                v-if="row.ws.description"
                class="type-supporting text-muted line-clamp-2"
              >
                {{ row.ws.description }}
              </p>

              <!-- Progress bar -->
              <div class="flex items-center gap-3">
                <UProgress
                  :model-value="row.done"
                  :max="Math.max(row.total, 1)"
                  size="sm"
                  color="primary"
                  class="flex-1"
                />
                <span class="type-micro text-muted tabular-nums shrink-0">
                  {{ row.done }}/{{ row.total }} done
                  <template v-if="row.total > 0">
                    ({{ Math.round((row.done / row.total) * 100) }}%)
                  </template>
                </span>
              </div>

              <!-- Metadata pills: Spec, Branch, Ticket + Drift, Depends on -->
              <div class="flex flex-wrap items-center gap-1.5">
                <UButton
                  v-if="row.ws.spec"
                  size="xs"
                  variant="outline"
                  color="neutral"
                  icon="i-lucide-book-open"
                  :label="row.ws.spec"
                  v-bind="auxOpenListeners((intent) => openDoc(row.ws.spec!, intent))"
                  @click="openDoc(row.ws.spec)"
                />
                <UTooltip
                  v-if="row.ws.integrationBranch"
                  text="Copy integration branch"
                >
                  <UButton
                    size="xs"
                    variant="outline"
                    color="neutral"
                    icon="i-lucide-git-merge"
                    trailing-icon="i-lucide-copy"
                    :label="row.ws.integrationBranch"
                    class="font-mono"
                    @click="void copyBranch(row.ws.integrationBranch)"
                  />
                </UTooltip>
                <UBadge
                  v-if="row.ws.ticket || row.ws.ticketKey"
                  icon="i-lucide-ticket"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  :label="row.ws.ticket?.key ?? row.ws.ticketKey"
                  class="font-mono"
                />
                <UButton
                  v-if="row.ws.ticket?.hasDrift"
                  size="xs"
                  variant="subtle"
                  color="warning"
                  icon="i-lucide-git-compare-arrows"
                  label="Ticket updated"
                  data-testid="workstream-list-drift-badge"
                  @click="kanban.openDriftModal(row.ws.tag)"
                />
                <UButton
                  v-if="trackersEnabled && !row.ws.ticket"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-link"
                  label="Bind ticket"
                  @click="kanban.requestImportTicketModal(row.ws.tag)"
                />
                <template v-if="row.ws.dependsOn?.length">
                  <span class="type-micro text-dimmed ml-1">Depends on:</span>
                  <UBadge
                    v-for="depTag in row.ws.dependsOn"
                    :key="depTag"
                    :label="depTag"
                    :color="workstreamBadgeColor(kanban.workstreamByTag(depTag)?.color)"
                    variant="subtle"
                    size="sm"
                  />
                </template>
              </div>

              <!-- Clickable stage counts -->
              <div
                v-if="row.stages.length > 0"
                class="flex flex-wrap items-center gap-1 pt-1 border-t border-default/60"
              >
                <UButton
                  v-for="stage in row.stages"
                  :key="stage.id"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  class="gap-1.5"
                  @click="scopeToStage(row.ws.tag, stage.id)"
                >
                  <UIcon
                    :name="stage.icon"
                    class="size-3.5 shrink-0"
                    :class="stage.color"
                  />
                  <span class="text-muted">{{ stage.title }}</span>
                  <span class="font-medium text-highlighted tabular-nums">{{ stage.count }}</span>
                </UButton>
              </div>
            </div>
          </UCard>
        </div>
      </div>
    </div>

    <KanbanWorkstreamRetireModal
      :workstream="retireTarget"
      @close="retireTarget = null"
      @retired="onRetired"
    />

    <KanbanWorkstreamDeleteModal
      :workstream="deleteTarget"
      @close="deleteTarget = null"
      @deleted="onDeleted"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DONE_STATUS, TRIAGE_STATUS, type Workstream } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { auxOpenListeners } from '@renderer/utils/auxOpen'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { pluralizeTypeName, reportWorkstreamError } from '@renderer/utils/workstreamLabel'
import { fuzzyMatchTerms } from '@renderer/utils/fuzzyScore'
import { notifyError } from '@renderer/utils/notifyError'
import KanbanWorkstreamForm from './KanbanWorkstreamForm.vue'
import KanbanWorkstreamDeleteModal from './KanbanWorkstreamDeleteModal.vue'
import KanbanWorkstreamRetireModal from './KanbanWorkstreamRetireModal.vue'

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const { availableAgents } = useAgentConfig()
const { refineWorkstreamInChat } = useKickoff()
const { copyWorkstreamStatusSummary } = useKanbanCardActions()
const { openDoc } = useWikiPanel()
const toast = useToast()

const query = ref('')
const formMode = ref<'create' | 'edit' | null>(null)
const editingTag = ref<string | null>(null)
const deleteTarget = ref<Workstream | null>(null)
const retireTarget = ref<Workstream | null>(null)
const refiningTag = ref<string | null>(null)

const trackersEnabled = computed(() => Boolean(settingsStore.get('trackers.enabled')))
const chatAvailable = computed(() => layoutStore.isPanelAvailable('chat'))
const refineAgent = computed(() => chatStore.selectedAgent ?? availableAgents.value[0] ?? null)

const workstreams = computed(() => kanban.workstreams)
const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const pluralName = computed(() => pluralizeTypeName(typeName.value))
const pluralLower = computed(() => pluralName.value.toLowerCase())
const singularLower = computed(() => typeName.value.toLowerCase())

const editingWorkstream = computed(() =>
  editingTag.value ? (kanban.workstreamByTag(editingTag.value) ?? null) : null
)

function startCreate(): void {
  editingTag.value = null
  formMode.value = 'create'
}

function startEdit(tag: string): void {
  editingTag.value = tag
  formMode.value = 'edit'
}

function closeForm(): void {
  formMode.value = null
  editingTag.value = null
}

function onFormSaved(): void {
  closeForm()
}

function onDeleted(tag: string): void {
  deleteTarget.value = null
  if (editingTag.value === tag) closeForm()
}

function onRetired(tag: string): void {
  retireTarget.value = null
  if (editingTag.value === tag) closeForm()
}

watch(
  () => kanban.workstreamCreateRequested,
  (requested) => {
    if (!requested) return
    kanban.workstreamCreateRequested = false
    startCreate()
  },
  { immediate: true }
)

watch(
  () => kanban.workstreamEditRequestedTag,
  (tag) => {
    if (!tag) return
    kanban.workstreamEditRequestedTag = null
    startEdit(tag)
  },
  { immediate: true }
)

interface StageRow {
  id: string
  title: string
  count: number
  icon: string
  color: string
}

const aggregateStats = computed(() => {
  let done = 0
  let total = 0
  for (const ws of workstreams.value) {
    const cards = kanban.cardsByWorkstream[ws.tag] ?? []
    total += cards.length
    for (const c of cards) {
      if (c.status === DONE_STATUS) done++
    }
  }
  return { done, total }
})

const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return workstreams.value
    .map((ws, index) => {
      const cards = kanban.cardsByWorkstream[ws.tag] ?? []
      let done = 0
      const counts = new Map<string, number>()
      for (const c of cards) {
        if (c.status === DONE_STATUS) done++
        counts.set(c.status, (counts.get(c.status) ?? 0) + 1)
      }
      const ordered = kanban.columns.map((col) => col.id)
      for (const id of counts.keys()) {
        if (id !== TRIAGE_STATUS && !ordered.includes(id)) ordered.push(id)
      }
      const stages: StageRow[] = ordered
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
      return { ws, index, done, total: cards.length, stages }
    })
    .filter((row) => {
      if (!q) return true
      return (
        fuzzyMatchTerms(
          q,
          [
            row.ws.tag,
            row.ws.name,
            row.ws.spec,
            row.ws.ticketKey,
            row.ws.ticket?.key,
            row.ws.integrationBranch
          ],
          [row.ws.description]
        ) > 0
      )
    })
})

function scopeToWorkstream(tag: string): void {
  kanban.setActiveScope(tag)
}

function scopeToStage(tag: string, columnId: string): void {
  kanban.setActiveScope(tag)
  kanban.selectColumn(columnId)
}

async function copyBranch(branch: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(branch)
    toast.add({
      title: 'Branch copied',
      description: branch,
      icon: 'i-lucide-copy',
      color: 'success'
    })
  } catch (error) {
    notifyError({ title: 'Could not copy branch name', error })
  }
}

async function handleRefine(ws: Workstream): Promise<void> {
  if (refiningTag.value) return
  refiningTag.value = ws.tag
  try {
    await refineWorkstreamInChat({
      workstream: ws,
      agent: refineAgent.value
    })
  } finally {
    refiningTag.value = null
  }
}

async function moveWorkstream(tag: string, dir: 'up' | 'down'): Promise<void> {
  const list = workstreams.value
  const idx = list.findIndex((ws) => ws.tag === tag)
  const swapIdx = dir === 'up' ? idx - 1 : idx + 1
  if (idx === -1 || swapIdx < 0 || swapIdx >= list.length) return
  const current = list[idx]
  const neighbor = list[swapIdx]
  if (!current || !neighbor) return
  try {
    if (current.order === neighbor.order) {
      await window.api.workstreamUpdate(current.tag, {
        order: dir === 'up' ? neighbor.order - 1 : neighbor.order + 1
      })
    } else {
      await window.api.workstreamUpdate(current.tag, { order: neighbor.order })
      await window.api.workstreamUpdate(neighbor.tag, { order: current.order })
    }
    await kanban.loadWorkstreams()
  } catch (error) {
    reportWorkstreamError('Could not reorder', error, 'The list order is unchanged. Try again.')
  }
}
</script>
