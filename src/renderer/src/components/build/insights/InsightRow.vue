<template>
  <button
    class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-elevated/50"
    :class="{ 'bg-elevated': selected }"
    @click="$emit('select', event.id)"
  >
    <!-- Category icon -->
    <UIcon :name="categoryIcon" class="size-3.5 shrink-0" :class="severityColor" />

    <!-- Timestamp -->
    <span class="shrink-0 font-mono text-dimmed">{{ formattedTime }}</span>

    <!-- Summary -->
    <span class="min-w-0 flex-1 truncate text-default">{{ event.summary }}</span>

    <!-- Status badge for network events -->
    <UBadge
      v-if="event.detail.category === 'network' && event.detail.status"
      :color="networkStatusColor"
      variant="subtle"
      size="xs"
    >
      {{ event.detail.status }}
    </UBadge>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { InsightEvent } from '@shared/builder/insights'

const props = defineProps<{
  event: InsightEvent
  selected: boolean
}>()

defineEmits<{
  select: [id: string]
}>()

const categoryIcon = computed(() => {
  switch (props.event.category) {
    case 'error':
      return 'i-lucide-circle-x'
    case 'network':
      return 'i-lucide-globe'
    case 'console':
      return 'i-lucide-terminal'
    case 'a11y':
      return 'i-lucide-accessibility'
    default:
      return 'i-lucide-circle'
  }
})

const severityColor = computed(() => {
  switch (props.event.severity) {
    case 'error':
      return 'text-error'
    case 'warn':
      return 'text-warning'
    case 'info':
    default:
      return 'text-muted'
  }
})

const networkStatusColor = computed(() => {
  const detail = props.event.detail
  if (detail.category !== 'network') return 'neutral'
  if (detail.failed) return 'error'
  if (detail.status && detail.status >= 400) return 'error'
  if (detail.status && detail.status >= 300) return 'warning'
  return 'success'
})

const formattedTime = computed(() => {
  const d = new Date(props.event.timestamp)
  return d.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3
  })
})
</script>
