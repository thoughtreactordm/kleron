<template>
  <aside class="flex w-80 shrink-0 flex-col border-l border-default bg-default">
    <div class="type-micro flex items-center gap-1.5 px-4 pt-3 text-dimmed">
      <span
        v-if="ws"
        class="size-1.5 rounded-full"
        :style="workstreamDotStyle(ws.color)"
      />
      <span v-if="ws">{{ ws.name }}</span>
      <span class="tabular-nums">{{ card.id }}</span>
      <div class="flex-1" />
      <UDropdownMenu
        :items="menu"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="More actions"
        />
      </UDropdownMenu>
      <UButton
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        size="xs"
        aria-label="Close"
        @click="emit('close')"
      />
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pt-1 pb-4">
      <h2 class="type-panel-title leading-snug text-highlighted">
        {{ card.title }}
      </h2>

      <!-- Where it is, and the one thing to do next -->
      <div class="flex flex-col gap-2.5">
        <p
          class="type-supporting flex items-start gap-2"
          :class="state ? state.cls.replace('text-dimmed', 'text-muted') : 'text-muted'"
        >
          <UIcon
            :name="state?.icon ?? 'i-lucide-circle-dashed'"
            :class="['mt-0.5 size-3.5 shrink-0', state?.spin && 'animate-spin']"
          />
          {{ state?.text ?? 'Not started.' }}
        </p>
        <div class="flex gap-1.5">
          <UButton
            :label="primary"
            size="sm"
          />
          <UDropdownMenu
            :items="startWith"
            :content="{ align: 'start' }"
          >
            <UButton
              label="Work with"
              trailing-icon="i-lucide-chevron-down"
              color="neutral"
              variant="ghost"
              size="sm"
            />
          </UDropdownMenu>
        </div>
      </div>

      <!-- Only the properties that have a value; click a value to change it -->
      <dl class="type-supporting grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2">
        <template
          v-for="row in rows"
          :key="row.label"
        >
          <dt class="text-muted">
            {{ row.label }}
          </dt>
          <dd class="min-w-0 truncate text-default">
            {{ row.value }}
          </dd>
        </template>
      </dl>

      <div class="type-supporting flex flex-col gap-1.5 leading-relaxed">
        <p class="text-default">
          {{ card.excerpt ?? 'No description.' }}
        </p>
        <UButton
          label="Edit description"
          color="neutral"
          variant="link"
          size="xs"
          class="self-start px-0 text-dimmed"
        />
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { cardMenu } from './cardMenu'
import { cardState } from './cardState'
import { COLUMNS, WORKSTREAMS, type MockCard } from './fixtures'

const props = defineProps<{ card: MockCard }>()
const emit = defineEmits<{ close: [] }>()

const ws = computed(() => WORKSTREAMS.find((w) => w.tag === props.card.ws))
const state = computed(() => cardState(props.card))
const menu = computed(() => cardMenu(!!props.card.track) as DropdownMenuItem[][])

const primary = computed(() => {
  const c = props.card
  if (c.live?.kind === 'ask') return 'Take it myself'
  if (c.needs?.includes('failed')) return 'Send back with the log'
  if (c.needs?.includes('review')) return 'Review changes'
  if (c.track) return 'Open chat'
  return 'Start work'
})

const startWith: DropdownMenuItem[][] = [
  [
    { label: 'Vivi', icon: 'i-lucide-paw-print' },
    { label: 'Cid', icon: 'i-lucide-paw-print' }
  ],
  [
    { label: 'Claude Code', icon: 'i-lucide-bot' },
    { label: 'Codex', icon: 'i-lucide-bot' },
    { label: 'Kiro', icon: 'i-lucide-bot' }
  ]
]

const rows = computed(() => {
  const c = props.card
  const who = (c.assignees ?? [])
    .map((a) => (a.kind === 'familiar' ? a.familiar.name : a.kind === 'agent' ? a.name : 'You'))
    .join(', ')
  const all: { label: string; value?: string }[] = [
    { label: 'Status', value: COLUMNS.find((x) => x.id === c.status)?.title },
    { label: 'Assignee', value: who },
    {
      label: 'Priority',
      value: c.priority === 'none' ? '' : c.priority[0].toUpperCase() + c.priority.slice(1)
    },
    { label: 'Ticket', value: c.ticket },
    { label: 'Branch', value: c.track?.branch },
    { label: 'Pull request', value: c.track?.pr },
    { label: 'Labels', value: c.labels?.join(', ') },
    { label: 'Waits on', value: c.dependsOn?.join(', ') }
  ]
  return all.filter((r) => r.value)
})
</script>
