<template>
  <div class="flex h-full flex-col gap-3 p-4">
    <!-- Mock controls (not product UI) -->
    <div class="type-supporting flex items-center gap-3 text-muted">
      <span class="font-semibold text-default">Kanban v2: quiet cards</span>
      <UFieldGroup size="xs">
        <UButton
          v-for="w in [900, 1240]"
          :key="w"
          :label="`${w}px`"
          color="neutral"
          :variant="width === w ? 'subtle' : 'outline'"
          @click="width = w"
        />
      </UFieldGroup>
      <span
        >Hover a glyph for its words. Click a card for detail. Right-click for every action.</span
      >
    </div>

    <div
      class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-default ring ring-default"
      :style="{ width: `${width}px` }"
    >
      <div class="flex items-center gap-1.5 px-3 py-2">
        <UInput
          icon="i-lucide-search"
          placeholder="Search"
          size="xs"
          variant="ghost"
          class="w-36"
        />
        <USelectMenu
          v-model="stream"
          :items="streamItems"
          value-key="value"
          size="xs"
          variant="ghost"
          :search-input="false"
          class="w-40"
        />
        <UButton
          label="Filter"
          icon="i-lucide-list-filter"
          color="neutral"
          variant="ghost"
          size="xs"
        />
        <div class="flex-1" />
        <UPopover :content="{ align: 'end' }">
          <UButton
            :label="`${needCount} need you`"
            color="warning"
            variant="soft"
            size="xs"
          />
          <template #content>
            <div class="flex w-72 flex-col p-1">
              <button
                v-for="n in needList"
                :key="n.id"
                type="button"
                class="type-supporting flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-elevated"
                @click="selected = n.id"
              >
                <UIcon
                  :name="n.icon"
                  :class="['size-3.5 shrink-0', n.cls]"
                />
                <span class="min-w-0 flex-1 truncate">{{ n.title }}</span>
              </button>
              <USeparator class="my-1" />
              <span class="type-supporting px-2 py-1 text-muted"
                >{{ TRIAGE.length }} suggestions from your squad</span
              >
            </div>
          </template>
        </UPopover>
        <UDropdownMenu
          :items="viewItems"
          :content="{ align: 'end' }"
          :ui="{ content: 'w-56' }"
        >
          <UButton
            icon="i-lucide-settings-2"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="View options"
          />
        </UDropdownMenu>
        <UButton
          icon="i-lucide-plus"
          size="xs"
          aria-label="New card"
        />
      </div>

      <div class="flex min-h-0 flex-1">
        <div class="flex min-w-0 flex-1 gap-3 overflow-hidden px-3 pb-3">
          <section
            v-for="col in COLUMNS.filter((c) => c.id !== 'agent-todo')"
            :key="col.id"
            class="flex min-w-0 flex-1 flex-col gap-2"
          >
            <header class="type-supporting flex items-center gap-1.5 px-1 text-muted">
              <span class="font-semibold text-default">{{ col.title }}</span>
              <span class="tabular-nums text-dimmed">{{ cards(col.id).length }}</span>
            </header>
            <div class="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
              <QuietCard
                v-for="card in cards(col.id)"
                :key="card.id"
                :card="card"
                :visible="visible"
                :selected="selected === card.id"
                @select="selected = selected === card.id ? null : card.id"
              />
            </div>
          </section>
        </div>
        <QuietPanel
          v-if="selectedCard"
          :card="selectedCard"
          @close="selected = null"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import QuietCard from './QuietCard.vue'
import QuietPanel from './QuietPanel.vue'
import { cardState } from './cardState'
import { CARDS, COLUMNS, PROPERTIES, TRIAGE, WORKSTREAMS, type CardProperty } from './fixtures'

const width = ref(1240)
const selected = ref<string | null>(null)
const stream = ref('all')
const visible = ref(new Set<CardProperty>(['priority', 'workstream', 'id', 'assignee']))

const streamItems = [
  { label: 'All workstreams', value: 'all' },
  ...WORKSTREAMS.map((w) => ({ label: w.name, value: w.tag }))
]

function cards(status: string): typeof CARDS {
  return CARDS.filter(
    (c) => c.status === status && (stream.value === 'all' || c.ws === stream.value)
  )
}

const selectedCard = computed(() => CARDS.find((c) => c.id === selected.value))

const needList = computed(() =>
  CARDS.flatMap((c) => {
    const s = cardState(c)
    return s && s.cls !== 'text-dimmed'
      ? [{ id: c.id, title: c.title, icon: s.icon, cls: s.cls }]
      : []
  })
)
const needCount = computed(() => needList.value.length)

const viewItems = computed<DropdownMenuItem[][]>(() => [
  [{ label: 'Show on cards', type: 'label' }],
  PROPERTIES.filter((p) => !['ship', 'excerpt'].includes(p.id)).map((p) => ({
    label: p.label,
    type: 'checkbox' as const,
    checked: visible.value.has(p.id),
    onUpdateChecked: (on: boolean) => {
      const next = new Set(visible.value)
      if (on) next.add(p.id)
      else next.delete(p.id)
      visible.value = next
    },
    onSelect: (e: Event) => e.preventDefault()
  })),
  [
    { label: 'Columns…', icon: 'i-lucide-columns-3' },
    { label: 'Streams table', icon: 'i-lucide-table-2' },
    { label: 'Timesheet', icon: 'i-lucide-timer' }
  ]
])
</script>
