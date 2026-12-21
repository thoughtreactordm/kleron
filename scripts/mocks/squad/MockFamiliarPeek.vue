<template>
  <!-- SpacePeek's layout for a Familiar: header and status, what waits on you,
       the running job, what's next, a three-up tally, then the footer actions. -->
  <div class="flex flex-col gap-3 p-3">
    <div class="flex items-start justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <FamiliarAvatar
          :look="familiar.look"
          :expression="data.banner ? 'asleep' : data.job ? 'working' : 'idle'"
          :size="28"
          :badge="false"
        />
        <div class="min-w-0">
          <div class="type-item-title truncate">{{ familiar.name }}</div>
          <div class="type-supporting truncate text-muted">{{ familiar.domain }}</div>
        </div>
      </div>
      <UBadge
        :label="data.status"
        :color="data.statusColor"
        variant="soft"
        size="sm"
        class="shrink-0"
      />
    </div>
    <div
      v-if="data.banner"
      class="flex items-center gap-2 rounded-md border px-2 py-1.5"
      :class="TONE[data.banner.tone]"
    >
      <UIcon
        :name="data.banner.icon"
        class="size-3.5 shrink-0"
      />
      <span class="type-supporting min-w-0 flex-1 text-default">{{ data.banner.text }}</span>
      <UButton
        v-if="data.banner.action"
        :label="data.banner.action"
        size="xs"
        color="neutral"
        variant="soft"
      />
    </div>
    <ul
      v-if="data.attention.length"
      class="flex flex-col gap-1"
    >
      <li
        v-for="item in data.attention"
        :key="item"
        class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
      >
        <UIcon
          name="i-tabler-alert-circle"
          class="mt-0.5 size-3.5 shrink-0 text-warning"
        />
        <span class="type-supporting min-w-0 flex-1">{{ item }}</span>
      </li>
    </ul>
    <div
      v-if="data.job"
      class="flex items-center gap-2"
    >
      <UIcon
        name="i-tabler-loader-2"
        class="size-3.5 shrink-0 animate-spin text-success motion-reduce:animate-none"
      />
      <span class="type-supporting min-w-0 flex-1 truncate">{{ data.job.title }}</span>
      <span class="type-micro max-w-1/2 shrink-0 truncate text-muted">{{ data.job.step }}</span>
    </div>
    <div
      v-for="card in data.nextUp"
      :key="card"
      class="type-supporting flex items-center gap-2 text-toned"
    >
      <UIcon
        name="i-tabler-corner-down-right"
        class="size-3.5 shrink-0 text-dimmed"
      />
      <span class="min-w-0 truncate">Next: {{ card }}</span>
    </div>
    <div class="grid grid-cols-3 gap-1.5">
      <div
        v-for="t in data.tally"
        :key="t.label"
        class="flex flex-col items-center rounded-md bg-elevated px-1 py-1.5"
      >
        <span class="type-item-title tabular-nums">{{ t.count }}</span>
        <span class="type-micro truncate text-muted">{{ t.label }}</span>
      </div>
    </div>
    <p class="type-supporting text-muted">{{ data.note }}</p>
    <div class="flex items-center justify-between gap-2 border-t border-default pt-2">
      <span class="type-micro text-dimmed">Click the tile to open the thread</span>
      <div class="flex items-center gap-1">
        <UTooltip
          v-for="action in actions"
          :key="action.label"
          :text="action.label"
        >
          <UButton
            :icon="action.icon"
            :aria-label="action.label"
            color="neutral"
            variant="ghost"
            size="xs"
          />
        </UTooltip>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { PEEK, type MockFamiliar, type PeekData } from './fixtures'

const props = defineProps<{ familiar: MockFamiliar; data?: PeekData }>()
const data = computed(() => props.data ?? PEEK[props.familiar.id])
const TONE = {
  warning: 'border-warning/30 bg-warning/5 text-warning',
  info: 'border-info/30 bg-info/5 text-info',
  neutral: 'border-default bg-elevated text-muted'
} as const
const actions = [
  { label: 'Pause', icon: 'i-tabler-player-pause' },
  { label: 'Domain file', icon: 'i-tabler-file-pencil' },
  { label: 'Switch off', icon: 'i-tabler-power' }
]
</script>
