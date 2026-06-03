<template>
  <div
    v-if="visible"
    class="mb-2 rounded-lg border border-default bg-elevated/40"
  >
    <button
      type="button"
      class="flex w-full items-center gap-2 px-3 py-2 text-left"
      @click="collapsed = !collapsed"
    >
      <UIcon
        name="i-lucide-list-checks"
        class="size-4 shrink-0 text-primary"
      />
      <span class="text-sm font-medium text-highlighted">Tasks</span>
      <span class="text-xs text-muted">{{ completedCount }}/{{ tasks.length }}</span>
      <div class="ml-auto flex items-center gap-2">
        <span
          v-if="activeItem"
          class="max-w-48 truncate text-xs text-muted"
          >{{ activeItem }}</span
        >
        <UIcon
          name="i-lucide-chevron-down"
          class="size-4 shrink-0 text-muted transition-transform"
          :class="collapsed ? '-rotate-90' : ''"
        />
      </div>
    </button>
    <ul
      v-show="!collapsed"
      class="flex flex-col gap-1 px-3 pb-2.5"
    >
      <li
        v-for="task in tasks"
        :key="task.id"
        class="flex items-start gap-2 text-sm"
      >
        <UIcon
          :name="iconFor(task.status)"
          class="mt-0.5 size-4 shrink-0"
          :class="colorFor(task.status)"
        />
        <span
          :class="
            task.status === 'completed'
              ? 'text-muted line-through'
              : task.status === 'in_progress'
                ? 'text-highlighted font-medium'
                : 'text-default'
          "
        >
          {{ task.status === 'in_progress' ? (task.activeForm ?? task.subject) : task.subject }}
        </span>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AgentTask } from '@renderer/types'

const props = defineProps<{
  tasks: AgentTask[]
}>()

const collapsed = ref(false)

const completedCount = computed(() => props.tasks.filter((t) => t.status === 'completed').length)

// Auto-hide once there's nothing to track or every task is done — the checklist
// reappears on the next TaskCreate. Keeps the composer area uncluttered.
const visible = computed(() => props.tasks.length > 0 && completedCount.value < props.tasks.length)

const activeItem = computed(() => {
  const active = props.tasks.find((t) => t.status === 'in_progress')
  return active ? (active.activeForm ?? active.subject) : ''
})

function iconFor(status: AgentTask['status']): string {
  switch (status) {
    case 'completed':
      return 'i-lucide-circle-check'
    case 'in_progress':
      return 'i-lucide-loader-circle'
    default:
      return 'i-lucide-circle'
  }
}

function colorFor(status: AgentTask['status']): string {
  switch (status) {
    case 'completed':
      return 'text-primary'
    case 'in_progress':
      return 'animate-spin text-primary'
    default:
      return 'text-muted'
  }
}
</script>
