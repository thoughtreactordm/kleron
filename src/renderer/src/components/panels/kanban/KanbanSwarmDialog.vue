<template>
  <UModal
    :open="open"
    title="Fire To-Do cards"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-muted">
          Starts each selected card in its own worktree under a FIFO queue. This queue lives only in
          renderer memory and clears if this window closes.
        </p>

        <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <UFormField label="Agent">
            <USelect
              v-model="selectedAgentId"
              :items="agentOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField
            v-if="selectedAgent?.supportsEffort"
            label="Effort"
          >
            <USelect
              v-model="selectedEffort"
              :items="effortOptions"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <div class="flex flex-col gap-1 justify-end">
            <span class="text-xs text-muted">Concurrency cap</span>
            <UBadge
              :label="String(concurrency)"
              color="neutral"
              variant="soft"
              class="justify-center"
            />
          </div>
        </div>

        <div class="rounded-lg border border-default overflow-hidden">
          <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-2">
            <div>
              <p class="type-section-label text-muted">To Do cards</p>
              <p class="text-xs text-muted">{{ availableCardCount }} dispatchable</p>
            </div>
            <div class="flex items-center gap-1">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                label="Select all"
                :disabled="availableCardCount === 0"
                @click="selectAllAvailable"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                label="Clear"
                :disabled="selectedTaskIds.length === 0"
                @click="selectedTaskIds = []"
              />
            </div>
          </div>

          <div
            v-if="cardRows.length === 0"
            class="px-3 py-6 text-sm text-muted text-center"
          >
            No To Do cards are available.
          </div>

          <div
            v-else
            class="max-h-72 overflow-y-auto"
          >
            <label
              v-for="row in cardRows"
              :key="row.card.taskId"
              class="flex items-start gap-3 px-3 py-2 border-b border-default/70 last:border-b-0"
              :class="row.disabledReason ? 'opacity-70' : ''"
            >
              <UCheckbox
                :model-value="selectedTaskIds.includes(row.card.taskId)"
                :disabled="!!row.disabledReason"
                class="mt-0.5"
                @update:model-value="toggleSelection(row.card.taskId, $event)"
              />

              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 min-w-0">
                  <p class="type-item-title truncate">{{ row.card.title }}</p>
                  <UBadge
                    v-if="row.badgeLabel"
                    :label="row.badgeLabel"
                    :color="row.badgeColor"
                    variant="soft"
                    size="sm"
                  />
                </div>
                <div class="mt-1 flex items-center gap-2 flex-wrap text-xs text-muted">
                  <span class="font-mono">{{ row.card.taskId }}</span>
                  <span v-if="row.card.labels.length">{{ row.card.labels.join(', ') }}</span>
                </div>
              </div>
            </label>
          </div>
        </div>

        <div
          v-if="totalCount > 0"
          class="space-y-3"
        >
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="type-section-label text-muted">Swarm queue</p>
              <p class="text-xs text-muted">
                {{ activeCount }} running or starting, {{ queuedCount }} waiting
              </p>
            </div>
          </div>

          <div
            v-if="activeEntries.length > 0"
            class="space-y-2"
          >
            <p class="text-xs font-medium uppercase tracking-wide text-muted">Active</p>
            <div
              v-for="entry in activeEntries"
              :key="entry.id"
              class="flex items-center gap-3 rounded-md border border-default px-3 py-2"
            >
              <div class="min-w-0 flex-1">
                <p class="type-item-title truncate">{{ entry.card.title }}</p>
                <p class="text-xs text-muted truncate">
                  {{ entry.agent.label }}{{ formatEffort(entry.effort) }}
                </p>
              </div>
              <UBadge
                :label="entry.state === 'starting' ? 'Starting' : 'Running'"
                :color="entry.state === 'starting' ? 'warning' : 'primary'"
                variant="soft"
                size="sm"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="error"
                icon="i-lucide-square"
                label="Cancel"
                @click="cancelEntry(entry.id)"
              />
            </div>
          </div>

          <div
            v-if="queuedEntries.length > 0"
            class="space-y-2"
          >
            <p class="text-xs font-medium uppercase tracking-wide text-muted">Queued</p>
            <div
              v-for="entry in queuedEntries"
              :key="entry.id"
              class="flex items-center gap-3 rounded-md border border-default px-3 py-2"
            >
              <div class="min-w-0 flex-1">
                <p class="type-item-title truncate">{{ entry.card.title }}</p>
                <p class="text-xs text-muted truncate">
                  {{ entry.agent.label }}{{ formatEffort(entry.effort) }}
                </p>
              </div>
              <UBadge
                label="Queued"
                color="neutral"
                variant="soft"
                size="sm"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="warning"
                icon="i-lucide-skip-forward"
                label="Skip"
                @click="skipEntry(entry.id)"
              />
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-between gap-2 w-full">
        <p class="text-xs text-muted">
          {{ selectedDispatchableCards.length }} selected for dispatch
        </p>

        <div class="flex items-center gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            label="Close"
            @click="emit('update:open', false)"
          />
          <UButton
            color="primary"
            icon="i-lucide-rocket"
            :label="totalCount > 0 ? 'Add to queue' : 'Dispatch selected'"
            :disabled="!selectedAgent || selectedDispatchableCards.length === 0"
            @click="dispatchSelected"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import type { AgentConfig, EffortLevel } from '@renderer/types'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSwarmDispatch } from '@renderer/composables/useSwarmDispatch'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useChatStore } from '@renderer/stores/chat'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { BRAND_CAPABILITY } from '@shared/capabilities'

const props = defineProps<{
  open: boolean
  cards: KanbanCard[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const toast = useToast()
const chatStore = useChatStore()
const capStore = useCapabilitiesStore()
const taskBindingsStore = useTaskBindingsStore()
const { agents } = useAgentConfig()
const swarm = useSwarmDispatch()
const { concurrency, activeEntries, queuedEntries, activeCount, queuedCount, totalCount } = swarm

const selectedTaskIds = ref<string[]>([])
const selectedAgentId = ref<string | undefined>(undefined)
const selectedEffort = ref<EffortLevel | null>(null)

const BRAND_LABELS: Record<string, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  openai: 'OpenAI',
  pi: 'Pi'
}

const EFFORT_OPTIONS: Array<{ label: string; value: EffortLevel | null }> = [
  { label: 'Default', value: null },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' }
]

const availableAgents = computed(() =>
  agents.value.filter((agent) => {
    const cap = agent.brand ? BRAND_CAPABILITY[agent.brand as keyof typeof BRAND_CAPABILITY] : null
    return !cap || capStore.isAvailable(cap)
  })
)

const agentOptions = computed(() =>
  availableAgents.value.map((agent) => ({
    label: `${BRAND_LABELS[agent.brand ?? ''] ?? agent.brand ?? 'Agent'} · ${agent.label}`,
    value: agent.id
  }))
)

const selectedAgent = computed<AgentConfig | undefined>(
  () =>
    availableAgents.value.find((agent) => agent.id === selectedAgentId.value) ??
    availableAgents.value[0]
)

const effortOptions = computed(() => {
  const options =
    selectedAgent.value?.brand === 'claude'
      ? EFFORT_OPTIONS
      : EFFORT_OPTIONS.filter((opt) => opt.value !== 'max' && opt.value !== 'ultracode')
  return options.map((opt) => ({
    label: opt.label,
    value: opt.value
  }))
})

const cardRows = computed(() =>
  props.cards.map((card) => {
    const active = activeEntries.value.find((entry) => entry.card.taskId === card.taskId)
    const queued = queuedEntries.value.find((entry) => entry.card.taskId === card.taskId)
    const bound = taskBindingsStore.bindingForTask(card.taskId)

    if (active) {
      return {
        card,
        disabledReason: active.state === 'starting' ? 'Starting' : 'Running',
        badgeLabel: active.state === 'starting' ? 'Starting' : 'Running',
        badgeColor: active.state === 'starting' ? 'warning' : 'primary'
      }
    }
    if (queued) {
      return {
        card,
        disabledReason: 'Queued',
        badgeLabel: 'Queued',
        badgeColor: 'neutral'
      }
    }
    if (bound) {
      return {
        card,
        disabledReason: 'Bound elsewhere',
        badgeLabel: 'Bound elsewhere',
        badgeColor: 'warning'
      }
    }
    return {
      card,
      disabledReason: null,
      badgeLabel: null,
      badgeColor: 'neutral'
    }
  })
)

const availableTaskIds = computed(() =>
  cardRows.value.filter((row) => row.disabledReason == null).map((row) => row.card.taskId)
)

const availableCardCount = computed(() => availableTaskIds.value.length)

const cardsById = computed(() => new Map(props.cards.map((card) => [card.taskId, card])))

const selectedDispatchableCards = computed(() =>
  selectedTaskIds.value
    .filter((taskId) => availableTaskIds.value.includes(taskId))
    .map((taskId) => cardsById.value.get(taskId))
    .filter((card): card is KanbanCard => !!card)
)

function primeDialogState(): void {
  selectedAgentId.value = chatStore.selectedAgent?.id ?? availableAgents.value[0]?.id
  selectedEffort.value = chatStore.selectedEffort ?? null
  selectedTaskIds.value = [...availableTaskIds.value]
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    primeDialogState()
  }
)

watch(
  availableAgents,
  (next) => {
    if (!next.some((agent) => agent.id === selectedAgentId.value)) {
      selectedAgentId.value = next[0]?.id
    }
  },
  { immediate: true }
)

watch(selectedAgent, () => {
  if (!selectedAgent.value?.supportsEffort) {
    selectedEffort.value = null
    return
  }
  if (!effortOptions.value.some((opt) => opt.value === selectedEffort.value)) {
    selectedEffort.value = null
  }
})

watch(
  availableTaskIds,
  (next) => {
    selectedTaskIds.value = selectedTaskIds.value.filter((taskId) => next.includes(taskId))
  },
  { immediate: true }
)

function toggleSelection(taskId: string, value: boolean | 'indeterminate'): void {
  if (value !== true) {
    selectedTaskIds.value = selectedTaskIds.value.filter((id) => id !== taskId)
    return
  }
  if (!selectedTaskIds.value.includes(taskId)) {
    selectedTaskIds.value = [...selectedTaskIds.value, taskId]
  }
}

function selectAllAvailable(): void {
  selectedTaskIds.value = [...availableTaskIds.value]
}

function formatEffort(value: EffortLevel | null): string {
  if (!value) return ''
  const label = EFFORT_OPTIONS.find((opt) => opt.value === value)?.label ?? value
  return ` · ${label}`
}

function dispatchSelected(): void {
  const agent = selectedAgent.value
  if (!agent || selectedDispatchableCards.value.length === 0) return
  const dispatchedTaskIds = selectedDispatchableCards.value.map((card) => card.taskId)
  const added = swarm.enqueueCards(selectedDispatchableCards.value, agent, selectedEffort.value)
  if (added > 0) {
    toast.add({
      title: added === 1 ? 'Queued 1 card' : `Queued ${added} cards`,
      description: `${activeCount.value} active · ${queuedCount.value} waiting`,
      color: 'success',
      icon: 'i-lucide-rocket'
    })
  }
  selectedTaskIds.value = selectedTaskIds.value.filter(
    (taskId) => !dispatchedTaskIds.includes(taskId)
  )
}

function cancelEntry(entryId: string): void {
  swarm.cancelEntry(entryId)
}

function skipEntry(entryId: string): void {
  swarm.skipEntry(entryId)
}
</script>
