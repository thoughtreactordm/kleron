<template>
  <div
    class="flex flex-1 min-h-0 flex-col overflow-hidden"
    data-kanban-triage-queue
  >
    <!-- Sub-bar: kind filters on the left, Back to All Work on the right -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/30 px-4 py-1.5 shrink-0"
    >
      <div class="flex items-center gap-2 min-w-0">
        <UTabs
          v-if="cards.length > 0"
          v-model="kindFilter"
          :items="kindTabItems"
          :content="false"
          variant="link"
          color="primary"
          size="xs"
          aria-label="Filter triage by kind"
          :ui="{ list: 'border-b-0', trigger: 'px-2 py-1' }"
        />
        <span
          v-else
          class="type-micro text-muted"
        >
          0 items awaiting triage
        </span>
      </div>

      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-arrow-left"
        label="All Work"
        @click="kanban.setActiveScope('all')"
      />
    </div>

    <!-- Body -->
    <div class="flex-1 min-h-0 overflow-y-auto p-4">
      <div
        v-if="cards.length === 0"
        class="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center"
      >
        <UIcon
          name="i-lucide-check-circle-2"
          class="size-9 text-muted mb-3"
        />
        <p class="type-item-title text-highlighted">Triage queue is clear</p>
        <p class="type-supporting text-muted mt-1">
          Incoming bugs, verification requests, and suggestions from agents land here before
          entering the board.
        </p>
        <UButton
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-arrow-left"
          label="Return to All Work"
          class="mt-4"
          @click="kanban.setActiveScope('all')"
        />
      </div>

      <div
        v-else-if="visibleCards.length === 0"
        class="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center"
      >
        <p class="type-supporting text-muted">No triage items in this category.</p>
        <UButton
          size="xs"
          variant="link"
          color="neutral"
          label="Show all triage items"
          class="mt-2"
          @click="kindFilter = 'all'"
        />
      </div>

      <div
        v-else
        class="mx-auto flex max-w-4xl flex-col gap-2"
      >
        <UCard
          v-for="card in visibleCards"
          :key="card.taskId"
          variant="soft"
          :ui="{ body: 'p-3 sm:p-3' }"
          :class="card.taskId === activeTaskId ? 'ring-2 ring-inset ring-primary' : ''"
          :data-kanban-triage-item="card.taskId"
        >
          <div class="flex items-start justify-between gap-3">
            <button
              type="button"
              class="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-sm cursor-pointer"
              @click="emit('open', card)"
            >
              <div class="flex flex-wrap items-center gap-1.5 mb-1">
                <UBadge
                  :label="kindLabel(card.triageKind)"
                  :color="kindColor(card.triageKind)"
                  variant="soft"
                  size="sm"
                />
                <UBadge
                  v-if="card.workstream"
                  :label="card.workstreamId ?? card.workstream"
                  :color="workstreamBadgeColor(kanban.workstreamByTag(card.workstream)?.color)"
                  variant="subtle"
                  size="sm"
                />
                <span class="type-item-title text-highlighted truncate">
                  {{ card.title }}
                </span>
              </div>
              <p
                v-if="bodySnippet(card.body)"
                class="type-supporting text-muted line-clamp-2"
              >
                {{ bodySnippet(card.body) }}
              </p>
            </button>

            <div class="flex items-center gap-1.5 shrink-0">
              <USelect
                aria-label="Accept into column"
                :model-value="''"
                :items="acceptItems"
                value-key="value"
                placeholder="Accept →"
                size="xs"
                class="w-32"
                @update:model-value="(v) => v && emit('accept', card, v)"
              />
              <UTooltip text="Dismiss">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-x"
                  :aria-label="`Dismiss ${card.title}`"
                  @click="emit('dismiss', card)"
                />
              </UTooltip>
            </div>
          </div>
        </UCard>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { KanbanCard, KanbanColumn, KanbanTriageKind } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'

const props = defineProps<{
  cards: KanbanCard[]
  columns: KanbanColumn[]
  activeTaskId?: string | null
}>()

const emit = defineEmits<{
  accept: [card: KanbanCard, toStatus: string]
  dismiss: [card: KanbanCard]
  open: [card: KanbanCard]
}>()

const kanban = useKanbanStore()

const kindFilter = ref<'all' | KanbanTriageKind>('all')

const KIND_ORDER: KanbanTriageKind[] = ['bug', 'human-verify', 'suggestion']

const kindCounts = computed(() => {
  const counts: Record<KanbanTriageKind, number> = {
    bug: 0,
    'human-verify': 0,
    suggestion: 0
  }
  for (const c of props.cards) {
    const k = c.triageKind ?? 'suggestion'
    counts[k] = (counts[k] ?? 0) + 1
  }
  return counts
})

const kindTabItems = computed<TabsItem[]>(() => [
  { label: `All (${props.cards.length})`, value: 'all' },
  { label: `Bugs (${kindCounts.value.bug})`, value: 'bug' },
  { label: `Verify (${kindCounts.value['human-verify']})`, value: 'human-verify' },
  { label: `Suggestions (${kindCounts.value.suggestion})`, value: 'suggestion' }
])

const visibleCards = computed(() => {
  const list =
    kindFilter.value === 'all'
      ? props.cards
      : props.cards.filter((c) => (c.triageKind ?? 'suggestion') === kindFilter.value)
  return [...list].sort((a, b) => {
    const ia = KIND_ORDER.indexOf(a.triageKind ?? 'suggestion')
    const ib = KIND_ORDER.indexOf(b.triageKind ?? 'suggestion')
    return ia !== ib ? ia - ib : b.created.localeCompare(a.created)
  })
})

const acceptItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

function kindLabel(kind: KanbanTriageKind | undefined): string {
  switch (kind) {
    case 'bug':
      return 'bug'
    case 'suggestion':
      return 'suggestion'
    case 'human-verify':
      return 'verify'
    default:
      return 'triage'
  }
}

function kindColor(kind: KanbanTriageKind | undefined): 'error' | 'warning' | 'info' | 'neutral' {
  switch (kind) {
    case 'bug':
      return 'error'
    case 'human-verify':
      return 'warning'
    case 'suggestion':
      return 'info'
    default:
      return 'neutral'
  }
}

function bodySnippet(body: string): string {
  return body.replace(/\s+/g, ' ').trim()
}
</script>
