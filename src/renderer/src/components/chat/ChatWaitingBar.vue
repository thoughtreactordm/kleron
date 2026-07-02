<template>
  <div
    v-if="tasks.length"
    class="mb-2 rounded-lg border border-default bg-elevated/40"
  >
    <button
      type="button"
      class="flex w-full items-center gap-2 px-3 py-2 text-left"
      @click="collapsed = !collapsed"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-4 shrink-0 animate-spin text-primary"
      />
      <span class="type-item-title text-highlighted">{{ headline }}</span>
      <span class="text-xs text-muted">the agent will continue automatically</span>
      <UIcon
        name="i-lucide-chevron-down"
        class="ml-auto size-4 shrink-0 text-muted transition-transform"
        :class="collapsed ? '-rotate-90' : ''"
      />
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
          :name="iconFor(task.taskType)"
          class="mt-0.5 size-4 shrink-0 text-muted"
        />
        <span class="truncate text-default">{{ task.label }}</span>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BackgroundTask } from '@shared/streamEvents'

const props = defineProps<{
  tasks: BackgroundTask[]
}>()

const collapsed = ref(false)

const headline = computed(() =>
  props.tasks.length === 1
    ? 'Waiting on 1 background task'
    : `Waiting on ${props.tasks.length} background tasks`
)

function iconFor(taskType?: string): string {
  if (taskType === 'local_bash') return 'i-lucide-terminal'
  if (taskType?.includes('agent') || taskType?.includes('task')) return 'i-lucide-bot'
  return 'i-lucide-clock'
}
</script>
