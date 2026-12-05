<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="shrink-0 space-y-2 px-3 pb-2 pt-3">
      <div class="flex items-center justify-between gap-2">
        <p class="type-section-label text-muted min-w-0 truncate">{{ pluralName }}</p>
        <div
          v-if="tab === 'active'"
          class="flex shrink-0 items-center gap-1"
        >
          <UButton
            v-if="trackersEnabled"
            class="shrink-0"
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-download"
            label="Import ticket"
            @click="kanban.requestImportTicketModal()"
          />
          <UButton
            class="shrink-0"
            size="xs"
            variant="soft"
            icon="i-lucide-plus"
            :label="`New ${singularLower}`"
            @click="emit('create')"
          />
        </div>
      </div>
      <UInput
        v-if="tab === 'active'"
        v-model="query"
        :aria-label="`Search ${pluralLower}`"
        size="sm"
        icon="i-lucide-search"
        :placeholder="`Search ${pluralLower}`"
        class="w-full"
        @keydown.escape="query = ''"
      />
      <UFieldGroup
        size="xs"
        aria-label="Workstream status"
      >
        <UButton
          label="Active"
          :variant="tab === 'active' ? 'subtle' : 'outline'"
          :color="tab === 'active' ? 'primary' : 'neutral'"
          @click="tab = 'active'"
        />
        <UButton
          label="Archived"
          :variant="tab === 'archived' ? 'subtle' : 'outline'"
          :color="tab === 'archived' ? 'primary' : 'neutral'"
          @click="tab = 'archived'"
        />
      </UFieldGroup>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <p
        v-if="tab === 'archived'"
        class="py-4 text-center text-sm text-muted"
      >
        Archived workstreams appear here.
      </p>
      <p
        v-else-if="workstreams.length === 0"
        class="py-4 text-center text-sm text-muted"
      >
        No {{ pluralLower }} yet. Create one to start grouping cards.
      </p>
      <p
        v-else-if="rows.length === 0"
        class="py-4 text-center text-sm text-muted"
      >
        No {{ pluralLower }} match “{{ query.trim() }}”.
      </p>
      <div
        v-else
        class="flex flex-col divide-y divide-default rounded-lg ring-1 ring-default"
      >
        <div
          v-for="row in rows"
          :key="row.ws.tag"
          class="flex items-center gap-0.5 pr-1"
          :class="row.ws.tag === selectedTag ? 'bg-elevated' : ''"
        >
          <UButton
            :variant="row.ws.tag === selectedTag ? 'soft' : 'ghost'"
            :color="row.ws.tag === selectedTag ? 'primary' : 'neutral'"
            size="sm"
            class="min-w-0 flex-1"
            :ui="{ base: 'justify-start gap-2 px-2.5 py-2' }"
            :aria-current="row.ws.tag === selectedTag ? 'true' : undefined"
            :aria-label="rowLabel(row)"
            @click="emit('select', row.ws.tag)"
          >
            <span
              class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
              :style="workstreamDotStyle(row.ws.color)"
              aria-hidden="true"
            />
            <UBadge
              :color="workstreamBadgeColor(row.ws.color)"
              variant="subtle"
              :label="row.ws.tag"
              class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
            />
            <UBadge
              v-if="row.ws.ticketKey"
              icon="i-lucide-ticket"
              color="neutral"
              variant="outline"
              :label="row.ws.ticketKey"
              class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-mono font-medium"
            />
            <span class="type-item-title min-w-0 flex-1 truncate text-left text-default">
              {{ row.ws.name }}
            </span>
            <!-- Bound-ticket badge renders here once external linking lands. -->
            <span class="inline-flex shrink-0 empty:hidden">
              <slot
                name="badge"
                :workstream="row.ws"
              />
            </span>
            <UBadge
              :label="countLabel(row.count)"
              color="neutral"
              variant="soft"
              size="sm"
              class="shrink-0"
            />
          </UButton>
          <div class="flex shrink-0 items-center">
            <UTooltip text="Move up">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-chevron-up"
                :aria-label="`Move ${row.ws.name} up`"
                :disabled="row.index === 0"
                @click="moveWorkstream(row.ws.tag, 'up')"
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
                @click="moveWorkstream(row.ws.tag, 'down')"
              />
            </UTooltip>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Workstream } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { pluralizeTypeName, reportWorkstreamError } from '@renderer/utils/workstreamLabel'

defineProps<{
  selectedTag?: string | null
}>()

const emit = defineEmits<{
  select: [tag: string]
  create: []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const trackersEnabled = computed(() => settingsStore.get('trackers.enabled'))

/** Archived streams arrive with external-ticket archive. This tab is the placeholder. */
const tab = ref<'active' | 'archived'>('active')
const query = ref('')

const workstreams = computed(() => kanban.workstreams)
const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const pluralName = computed(() => pluralizeTypeName(typeName.value))
const pluralLower = computed(() => pluralName.value.toLowerCase())
const singularLower = computed(() => typeName.value.toLowerCase())

const countsByTag = computed(() => {
  const counts = new Map<string, number>()
  for (const card of kanban.allCards) {
    if (card.workstream) counts.set(card.workstream, (counts.get(card.workstream) ?? 0) + 1)
  }
  return counts
})

const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return workstreams.value
    .map((ws, index) => ({ ws, index, count: countsByTag.value.get(ws.tag) ?? 0 }))
    .filter((row) => {
      if (!q) return true
      const hay =
        `${row.ws.tag} ${row.ws.name} ${row.ws.ticketKey ?? ''} ${row.ws.description ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
})

function countLabel(count: number): string {
  return `${count} ${count === 1 ? 'card' : 'cards'}`
}

function rowLabel(row: { ws: Workstream; count: number }): string {
  const key = row.ws.ticketKey ? `, ticket ${row.ws.ticketKey}` : ''
  return `${row.ws.name}, tag ${row.ws.tag}${key}, ${countLabel(row.count)}`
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
