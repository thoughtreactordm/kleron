<template>
  <div
    class="flex min-w-0 flex-1 gap-3 overflow-x-auto rounded-xl border border-default bg-default p-3"
  >
    <div
      v-for="col in columns"
      :key="col.id"
      class="flex max-h-full min-w-66 flex-1 flex-col"
    >
      <!-- KanbanColumn's header -->
      <div class="group mb-1 flex shrink-0 items-center gap-1.5 rounded-md p-1">
        <UButton
          icon="i-tabler-chevron-down"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Collapse column"
        />
        <UIcon
          v-if="col.id === 'agent-todo'"
          name="i-tabler-paw"
          class="size-3.5 text-primary"
        />
        <span class="type-section-label min-w-0 flex-1 truncate text-highlighted">{{
          col.title
        }}</span>
        <span class="type-micro text-dimmed">{{ col.cards.length }}</span>
      </div>
      <p
        v-if="col.hint"
        class="type-supporting mb-2 px-1.5 text-dimmed"
      >
        {{ col.hint }}
      </p>
      <div class="flex flex-col gap-2 overflow-y-auto">
        <MockCard
          v-for="(card, i) in col.cards"
          :key="i"
          v-bind="card"
        />
        <div
          v-if="col.id === 'agent-todo'"
          class="type-supporting rounded-lg border border-dashed border-default p-3 text-center text-dimmed"
        >
          Drop a card here, or onto a Familiar in the strip
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import MockCard from './MockCard.vue'
import { CID, VIVI } from './fixtures'

const columns = [
  {
    id: 'todo',
    title: 'To Do',
    hint: 'Yours',
    cards: [
      { ws: 'WS36-4', wsColor: 'teal', title: 'Wiki import keeps Prose drafts', labels: ['wiki'] },
      {
        ws: 'WS35-30',
        wsColor: 'violet',
        title: 'SSH space: reconnect banner',
        priority: 'high',
        labels: ['hub']
      }
    ]
  },
  {
    id: 'agent-todo',
    title: 'Agent To Do',
    hint: 'The squad picks from here',
    cards: [
      {
        ws: 'WS9-7',
        wsColor: 'sky',
        title: 'Folder tabs: overflow menu',
        labels: ['ui'],
        familiar: VIVI,
        chip: 'Vivi · next up',
        reason: 'Routed to Vivi: UI code in the dock layer'
      },
      {
        ws: 'WS30-12',
        wsColor: 'emerald',
        title: 'Board: stale In Progress nudge copy',
        priority: 'low',
        labels: ['kanban'],
        familiar: CID,
        chip: 'Cid · next up',
        reason: 'Routed to Cid: board hygiene'
      },
      {
        ws: 'WS9-8',
        wsColor: 'sky',
        title: 'Acceptance criteria for dock tab overflow',
        familiar: CID,
        chip: 'Cid · next up',
        reason: 'Routed to Cid: card grooming',
        from: { familiar: VIVI, job: 'from WS9-4' }
      },
      {
        ws: 'WS29-9',
        wsColor: 'amber',
        title: 'Rewrite onboarding copy',
        priority: 'low',
        chip: 'Asked you: Cid or Vivi',
        chipColor: 'warning',
        chipIcon: 'i-tabler-layout-board-split'
      },
      {
        ws: 'WS29-10',
        wsColor: 'amber',
        title: 'Explorer: remember collapsed folders',
        dim: true,
        chip: 'Routing…',
        chipIcon: 'i-tabler-loader-2'
      }
    ]
  },
  {
    id: 'in-progress',
    title: 'In Progress',
    cards: [
      {
        ws: 'WS9-4',
        wsColor: 'sky',
        title: 'Dock tabs keep their width',
        priority: 'high',
        labels: ['ui'],
        familiar: VIVI,
        state: 'working',
        chip: 'Vivi · running 14m',
        chipColor: 'success'
      },
      { ws: 'WS35-28', wsColor: 'violet', title: 'Strip: drag to reorder pins', labels: ['hub'] }
    ]
  },
  {
    id: 'in-review',
    title: 'In Review',
    cards: [
      {
        ws: 'WS9-3',
        wsColor: 'sky',
        title: 'Spaced panels: 1px joins',
        labels: ['ui'],
        familiar: VIVI,
        state: 'done',
        chip: 'Vivi · PR #411, waiting for your merge',
        chipColor: 'info'
      }
    ]
  },
  {
    id: 'done',
    title: 'Done',
    cards: [
      {
        ws: 'WS9-2',
        wsColor: 'sky',
        title: 'Folder tab scoops',
        familiar: VIVI,
        chip: 'Vivi · merged'
      }
    ]
  }
]
</script>
