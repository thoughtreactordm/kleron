<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <div class="flex shrink-0 items-start gap-2 px-3 pt-3 pb-2">
      <h2 class="type-item-title min-w-0 flex-1 break-words text-default">
        {{ card.title }}
      </h2>
      <UButton
        class="shrink-0"
        size="xs"
        icon="i-lucide-pencil"
        label="Edit"
        @click="emit('edit')"
      />
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-1.5 px-3 pb-2">
      <UTooltip text="Status">
        <USelectMenu
          v-bind="chipMenu"
          :model-value="card.status"
          :items="statusItems"
          value-key="value"
          :search-input="false"
          @update:model-value="onStatus"
        >
          <UBadge
            :icon="statusMeta(card.status).icon"
            :label="statusLabel"
            variant="subtle"
            color="neutral"
            size="xs"
            :ui="{ leadingIcon: statusMeta(card.status).color }"
          />
          <template #item-leading="{ item }">
            <UIcon
              :name="statusMeta(item.value).icon"
              class="size-4"
              :class="statusMeta(item.value).color"
            />
          </template>
        </USelectMenu>
      </UTooltip>

      <UTooltip text="Priority">
        <USelectMenu
          v-bind="chipMenu"
          :model-value="card.priority"
          :items="priorityItems"
          value-key="value"
          :search-input="false"
          @update:model-value="onPriority"
        >
          <UBadge
            :icon="priorityMeta(card.priority).icon"
            :label="priorityMeta(card.priority).label"
            variant="subtle"
            color="neutral"
            size="xs"
            :ui="{ leadingIcon: priorityMeta(card.priority).color }"
          />
          <template #item-leading="{ item }">
            <UIcon
              :name="priorityMeta(item.value).icon"
              class="size-4"
              :class="priorityMeta(item.value).color"
            />
          </template>
        </USelectMenu>
      </UTooltip>

      <UTooltip
        v-if="workstreamsEnabled"
        :text="workstreamTooltip"
      >
        <USelectMenu
          v-bind="chipMenu"
          :model-value="workstreamModel"
          :items="workstreamItems"
          value-key="value"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search…' }"
          @update:model-value="onWorkstream"
        >
          <UBadge
            :color="workstreamBadgeColor(workstreamColor)"
            :label="workstreamChipLabel"
            variant="subtle"
            size="xs"
          />
          <template #item-leading="{ item }">
            <span
              class="size-2.5 rounded-full ring-1 ring-inset ring-default"
              :style="workstreamDotStyle(item.color)"
            />
          </template>
        </USelectMenu>
      </UTooltip>

      <UTooltip text="Labels">
        <USelectMenu
          v-bind="chipMenu"
          :model-value="card.labels"
          :items="labelItems"
          value-key="value"
          multiple
          create-item
          :search-input="{ placeholder: 'Add label…' }"
          @update:model-value="onLabels"
          @create="onCreateLabel"
        >
          <span class="inline-flex max-w-full flex-wrap items-center gap-1">
            <UBadge
              v-for="label in card.labels"
              :key="label"
              :label="label"
              icon="i-lucide-tag"
              variant="subtle"
              color="neutral"
              size="xs"
            />
            <UBadge
              v-if="card.labels.length === 0"
              label="Add label"
              icon="i-lucide-plus"
              variant="subtle"
              color="neutral"
              size="xs"
            />
          </span>
        </USelectMenu>
      </UTooltip>

      <UTooltip :text="card.blocked ? 'Click to unblock card' : 'Flag card as blocked'">
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          :class="chipMenu.ui.base"
          :aria-pressed="!!card.blocked"
          :aria-label="card.blocked ? 'Unblock card' : 'Flag as blocked'"
          @click="onToggleBlocked"
        >
          <UBadge
            icon="i-lucide-octagon-alert"
            :label="card.blocked ? 'Blocked' : 'Block'"
            :color="card.blocked ? 'error' : 'neutral'"
            variant="subtle"
            size="xs"
          />
        </UButton>
      </UTooltip>

      <UTooltip text="Agent">
        <USelectMenu
          v-bind="chipMenu"
          :model-value="agentModel"
          :items="agentItems"
          value-key="value"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search agents…' }"
          @update:model-value="onAgent"
        >
          <UBadge
            :icon="agentIcon"
            :label="agentLabel"
            variant="subtle"
            color="neutral"
            size="xs"
          />
        </USelectMenu>
      </UTooltip>

      <UTooltip
        v-if="effortEnabled"
        text="Effort"
      >
        <USelectMenu
          v-bind="chipMenu"
          :model-value="effortModel"
          :items="effortItems"
          value-key="value"
          :search-input="false"
          @update:model-value="onEffort"
        >
          <UBadge
            icon="i-lucide-brain"
            :label="effortLabel"
            variant="subtle"
            color="neutral"
            size="xs"
          />
        </USelectMenu>
      </UTooltip>

      <UTooltip
        v-if="showRepoField"
        text="Target repo"
      >
        <USelectMenu
          v-bind="chipMenu"
          :model-value="repoModel"
          :items="repoItems"
          value-key="value"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search repos…' }"
          @update:model-value="onRepo"
        >
          <UBadge
            icon="i-lucide-folder-git-2"
            :label="repoChipLabel"
            variant="subtle"
            color="neutral"
            size="xs"
          />
        </USelectMenu>
      </UTooltip>
    </div>

    <!-- Parent-ticket strip (0.27.0 Part B) -->
    <slot name="parent-ticket" />

    <div
      v-if="card.blocked && card.blockedReason"
      class="mx-3 mb-2 flex items-start gap-2 rounded-md border border-error/30 bg-error/5 px-2.5 py-1.5 text-xs text-error"
    >
      <UIcon
        name="i-lucide-octagon-alert"
        class="size-3.5 shrink-0 mt-0.5"
      />
      <span class="min-w-0 flex-1 break-words">{{ card.blockedReason }}</span>
    </div>

    <div
      v-if="dependencies.length"
      class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-2"
    >
      <span class="text-xs text-dimmed">Depends on</span>
      <template
        v-for="dep in dependencies"
        :key="dep.taskId"
      >
        <UButton
          v-if="dep.exists"
          variant="link"
          size="xs"
          :label="dep.label"
          class="max-w-full"
          @click="sidePanel.openCard(dep.taskId)"
        />
        <span
          v-else
          class="font-mono text-xs text-dimmed"
        >
          {{ dep.label }}
        </span>
      </template>
    </div>

    <dl class="shrink-0 space-y-1 px-3 pb-3 text-xs text-dimmed">
      <div
        v-if="card.ticketKey"
        class="flex min-w-0 items-center gap-2"
      >
        <dt class="w-16 shrink-0">Ticket</dt>
        <dd class="min-w-0">
          <UBadge
            :label="card.ticketKey"
            icon="i-lucide-ticket"
            variant="subtle"
            color="neutral"
            size="xs"
            class="font-mono"
          />
        </dd>
      </div>
      <div
        v-if="card.wave"
        class="flex min-w-0 items-center gap-2"
      >
        <dt class="w-16 shrink-0">Wave</dt>
        <dd class="min-w-0">
          <UBadge
            :label="card.wave"
            icon="i-lucide-layers"
            variant="subtle"
            color="neutral"
            size="xs"
          />
        </dd>
      </div>
      <div class="flex min-w-0 items-center gap-2">
        <dt class="w-16 shrink-0">Branch</dt>
        <dd class="flex min-w-0 flex-1 items-center gap-1">
          <template v-if="card.branch">
            <UTooltip :text="card.branch">
              <UBadge
                :label="card.branch"
                icon="i-lucide-git-branch"
                variant="subtle"
                color="neutral"
                size="xs"
                class="max-w-full font-mono"
                :ui="{ label: 'truncate' }"
              />
            </UTooltip>
          </template>
          <UButton
            v-else
            icon="i-lucide-git-branch-plus"
            label="Create branch"
            variant="soft"
            color="neutral"
            size="xs"
            @click="onCreateBranch"
          />
          <UTooltip :text="card.branch ? 'Copy branch name' : 'Copy suggested branch name'">
            <UButton
              icon="i-lucide-copy"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="Copy branch name"
              @click="onCopyBranchName"
            />
          </UTooltip>
        </dd>
      </div>
      <div class="flex min-w-0 items-center gap-2">
        <dt class="w-16 shrink-0">PR</dt>
        <dd class="flex min-w-0 flex-1 items-center gap-1">
          <UTooltip
            v-if="card.prUrl"
            :text="card.prUrl"
          >
            <UButton
              :label="prLabel"
              icon="i-lucide-git-pull-request"
              trailing-icon="i-lucide-external-link"
              color="primary"
              variant="soft"
              size="xs"
              class="max-w-full"
              :ui="{ label: 'truncate' }"
              @click="openPr"
            />
          </UTooltip>
          <UTooltip text="Copy PR title & footer">
            <UButton
              icon="i-lucide-copy"
              :label="card.prUrl ? undefined : 'Copy PR title & footer'"
              size="xs"
              variant="ghost"
              color="neutral"
              aria-label="Copy PR title and footer"
              @click="onCopyPrMeta"
            />
          </UTooltip>
        </dd>
      </div>
      <div class="flex min-w-0 items-baseline gap-2">
        <dt class="w-16 shrink-0">ID</dt>
        <dd class="min-w-0">
          <UTooltip :text="card.taskId">
            <span class="block truncate font-mono">{{ card.taskId }}</span>
          </UTooltip>
        </dd>
      </div>
      <div class="flex items-baseline gap-2">
        <dt class="w-16 shrink-0">Created</dt>
        <dd>{{ createdLabel }}</dd>
      </div>
      <div class="flex items-baseline gap-2">
        <dt class="w-16 shrink-0">Updated</dt>
        <dd>{{ updatedLabel }}</dd>
      </div>
    </dl>

    <div class="flex min-h-0 flex-1 flex-col border-t border-default">
      <MarkdownViewer
        v-if="hasBody"
        :content="card.body"
        class="h-full"
      />
      <div
        v-else
        class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
      >
        <p class="text-sm text-dimmed">No description</p>
        <UButton
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-pencil"
          label="Add description"
          @click="emit('edit')"
        />
      </div>
    </div>

    <div class="group flex shrink-0 items-center gap-1 border-t border-default px-3 py-2">
      <UButton
        icon="i-lucide-external-link"
        size="xs"
        variant="ghost"
        color="neutral"
        label="Open file"
        @click="emit('open-file')"
      />
      <UButton
        icon="i-lucide-pin"
        size="xs"
        variant="ghost"
        color="neutral"
        label="Pin to chat"
        @click="emit('pin-to-chat')"
      />
      <div class="flex-1" />
      <KanbanCardPopover
        :card="card"
        :actions="cardMenu"
        always-show-trigger
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import type { KanbanCard, KanbanCardUpdate, KanbanColumn, KanbanPriority } from '@shared/kanban'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import { errorMessage } from '@shared/errorStrategy'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { KANBAN_CARD_MENU } from '@renderer/composables/useKanbanCardMenu'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { prPillLabel } from '@renderer/utils/kanbanMeta'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import KanbanCardPopover from './KanbanCardPopover.vue'
import {
  NO_AGENT,
  NO_EFFORT,
  NO_REPO,
  NO_WORKSTREAM,
  effortOptionLabel,
  formatKanbanTimestamp,
  useKanbanCardFields
} from '@renderer/composables/useKanbanCardFields'

const props = defineProps<{
  card: KanbanCard
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  edit: []
  'open-file': []
  'pin-to-chat': []
}>()

const kanban = useKanbanStore()
const sidePanel = useKanbanSidePanel()
const cardMenu = inject(KANBAN_CARD_MENU)!

const {
  statusItems,
  statusMeta,
  priorityItems,
  priorityMeta,
  workstreamsEnabled,
  workstreamConfig,
  workstreamItems,
  agentItems,
  selectedAgent,
  effortItems,
  effortEnabled,
  labelItems,
  isMultiRoot,
  repoItems,
  resolveRepoLabel,
  acceptsStoredEffort
} = useKanbanCardFields({
  columns: () => props.columns,
  taskId: () => props.card.taskId,
  workstream: () => props.card.workstream ?? '',
  agentId: () => props.card.agent ?? '',
  repo: () => props.card.repo ?? ''
})

const chipMenu = {
  variant: 'ghost' as const,
  color: 'neutral' as const,
  size: 'xs' as const,
  trailing: false,
  ui: {
    // The chips stay compact; `hit-target` widens what the pointer can hit to 24px.
    base: 'relative hit-target inline-flex h-auto w-auto max-w-full flex-wrap items-center bg-transparent p-0 ring-0 hover:bg-transparent',
    content: 'min-w-52'
  }
}

const statusLabel = computed(() => kanban.columnTitle(props.card.status))
const hasBody = computed(() => props.card.body.trim().length > 0)
const createdLabel = computed(() => formatKanbanTimestamp(props.card.created))
const updatedLabel = computed(() => formatKanbanTimestamp(props.card.updated))

const workstreamModel = computed(() => props.card.workstream || NO_WORKSTREAM)
const workstreamColor = computed(() => kanban.workstreamByTag(props.card.workstream)?.color)
const workstreamChipLabel = computed(() => {
  if (props.card.workstreamId) return props.card.workstreamId
  if (props.card.workstream) return props.card.workstream
  return `No ${workstreamConfig.value.typeName.toLowerCase()}`
})
const workstreamTooltip = computed(() => {
  const entry = kanban.workstreamByTag(props.card.workstream)
  return entry?.name ?? workstreamConfig.value.typeName
})

const agentModel = computed(() => props.card.agent || NO_AGENT)
const agentLabel = computed(() => {
  if (!props.card.agent) return 'Default'
  return selectedAgent.value?.label ?? props.card.agent
})
const agentIcon = computed(
  () => selectedAgent.value?.icon ?? (props.card.agent ? 'i-lucide-bot' : 'i-lucide-sparkles')
)

const effortModel = computed(() => props.card.effort || NO_EFFORT)
const effortLabel = computed(() =>
  props.card.effort ? effortOptionLabel(props.card.effort) : 'Default'
)

const showRepoField = computed(() => isMultiRoot.value || !!props.card.repo)
const repoModel = computed(() => props.card.repo || NO_REPO)
const repoChipLabel = computed(() => resolveRepoLabel(props.card.repo) || 'No repo')
const prLabel = computed(() => (props.card.prUrl ? prPillLabel(props.card.prUrl) : ''))

function openPr(): void {
  if (props.card.prUrl) void openExternal(props.card.prUrl)
}

function onCreateBranch(): void {
  void cardMenu.createBranch(props.card)
}

function onCopyBranchName(): void {
  void cardMenu.copyBranchName(props.card)
}

function onCopyPrMeta(): void {
  void cardMenu.copyPrMeta(props.card)
}

const dependencies = computed(() =>
  (props.card.dependsOn ?? []).map((id) => {
    const dep = kanban.cardByTaskId(id)
    if (!dep) return { taskId: id, label: id, exists: false }
    const label = dep.workstreamId ? `${dep.workstreamId} · ${dep.title}` : dep.title
    return { taskId: id, label, exists: true }
  })
)

let queue: Promise<void> = Promise.resolve()

function commit(title: string, run: () => Promise<unknown>): void {
  queue = queue.then(async () => {
    try {
      await run()
    } catch (error) {
      notifyError({
        title,
        error,
        description: `${errorMessage(error)} Try again, or use Edit.`
      })
    }
  })
}

function onStatus(value: unknown): void {
  if (typeof value !== 'string' || !value || value === props.card.status) return
  const taskId = props.card.taskId
  commit('Could not update status', () => kanban.moveCard(taskId, value))
}

function onPriority(value: unknown): void {
  const match = priorityItems.find((item) => item.value === value)
  if (!match || match.value === props.card.priority) return
  const taskId = props.card.taskId
  const priority: KanbanPriority = match.value
  commit('Could not update priority', () => kanban.updateCard(taskId, { priority }))
}

function onWorkstream(value: unknown): void {
  if (typeof value !== 'string') return
  const tag = value === NO_WORKSTREAM ? '' : value
  if (tag === (props.card.workstream ?? '')) return
  const patch: KanbanCardUpdate = { workstream: tag }
  if (tag && props.card.workstreamDependsOn?.includes(tag)) {
    patch.workstreamDependsOn = props.card.workstreamDependsOn.filter((entry) => entry !== tag)
  }
  const taskId = props.card.taskId
  const typeName = workstreamConfig.value.typeName.toLowerCase()
  commit(`Could not update ${typeName}`, async () => {
    await kanban.updateCard(taskId, patch)
    if (tag) kanban.setLastUsedWorkstream(tag)
  })
}

function onAgent(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_AGENT ? '' : value
  if (next === (props.card.agent ?? '')) return
  const patch: KanbanCardUpdate = { agent: next }
  if (props.card.effort && !acceptsStoredEffort(next, props.card.effort)) {
    // Empty string is present on the patch so the service clears the field.
    patch.effort = '' as ReasoningEffort
  }
  const taskId = props.card.taskId
  commit('Could not update agent', () => kanban.updateCard(taskId, patch))
}

function onEffort(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_EFFORT ? '' : value
  if (next === (props.card.effort ?? '')) return
  if (next && !effortItems.value.some((item) => item.value === next)) return
  const taskId = props.card.taskId
  const patch: KanbanCardUpdate = { effort: (next || '') as ReasoningEffort }
  commit('Could not update effort', () => kanban.updateCard(taskId, patch))
}

function onRepo(value: unknown): void {
  if (typeof value !== 'string') return
  const next = value === NO_REPO ? '' : value
  if (next === (props.card.repo ?? '')) return
  const taskId = props.card.taskId
  commit('Could not update repo', () => kanban.updateCard(taskId, { repo: next }))
}

function onToggleBlocked(): void {
  const taskId = props.card.taskId
  const next = !props.card.blocked
  commit(next ? 'Could not flag card as blocked' : 'Could not unblock card', () =>
    kanban.updateCard(taskId, { blocked: next })
  )
}

/**
 * Latest label list waiting to be written. A create that lands before the
 * previous write finishes appends to this instead of the still-stale card.
 */
let desiredLabels: string[] | null = null
/** Set when Create fires, so a following model update keeps the new label. */
let pendingLabel = ''

function normalizeLabels(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : []
  const seen = new Set<string>()
  const labels: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const label = entry.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    labels.push(label)
  }
  return labels
}

function sameLabels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((label, index) => label === b[index])
}

function saveLabels(next: string[]): void {
  const labels = normalizeLabels(next)
  const baseline = desiredLabels ?? props.card.labels
  if (sameLabels(labels, baseline)) return
  desiredLabels = labels
  const taskId = props.card.taskId
  commit('Could not update labels', async () => {
    if (desiredLabels !== labels) return
    try {
      await kanban.updateCard(taskId, { labels })
    } finally {
      if (desiredLabels === labels) desiredLabels = null
    }
  })
}

function onLabels(value: unknown): void {
  const labels = normalizeLabels(value)
  if (pendingLabel && !labels.includes(pendingLabel)) labels.push(pendingLabel)
  pendingLabel = ''
  saveLabels(labels)
}

function onCreateLabel(term: string): void {
  const label = term.trim()
  if (!label) return
  pendingLabel = label
  queueMicrotask(() => {
    if (pendingLabel !== label) return
    pendingLabel = ''
    const base = desiredLabels ?? props.card.labels
    if (base.includes(label)) return
    saveLabels([...base, label])
  })
}
</script>
