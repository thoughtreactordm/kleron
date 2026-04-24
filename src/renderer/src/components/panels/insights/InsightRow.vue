<template>
  <button
    class="w-full flex items-start gap-2 px-3 py-2 text-left transition-colors cursor-pointer group"
    :class="rowClass"
    @click="feedStore.select(event.id)"
  >
    <!-- Category icon -->
    <div class="mt-0.5 shrink-0">
      <UIcon
        :name="categoryIcon"
        class="size-3.5"
        :class="iconClass"
      />
    </div>

    <!-- Summary -->
    <div class="flex-1 min-w-0">
      <p
        class="text-xs leading-snug truncate"
        :class="summaryClass"
      >
        {{ event.summary }}
      </p>
    </div>

    <!-- Severity badge + timestamp -->
    <div class="shrink-0 flex items-center gap-1.5 ml-1">
      <UBadge
        v-if="event.severity !== 'info'"
        :label="event.severity"
        size="xs"
        :color="severityBadgeColor"
        variant="subtle"
      />
      <span class="text-[10px] text-neutral-500 tabular-nums whitespace-nowrap">
        {{ relativeTime }}
      </span>
    </div>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import type { InsightEvent, InsightCategory, InsightSeverity } from '@shared/builder/insights'

const props = defineProps<{ event: InsightEvent }>()

const feedStore = useInsightsFeedStore()

const isSelected = computed(() => feedStore.selectedEventId === props.event.id)

const rowClass = computed(() => {
  if (isSelected.value) {
    return 'bg-neutral-700/60 border-l-2 border-l-primary-500'
  }
  return 'border-l-2 border-l-transparent hover:bg-neutral-800/60'
})

const categoryIcon: Record<InsightCategory, string> = {
  error: 'i-lucide-circle-x',
  network: 'i-lucide-globe',
  console: 'i-lucide-terminal',
  a11y: 'i-lucide-accessibility'
}

const categoryIconMap: Record<InsightCategory, string> = {
  error: 'text-red-400',
  network: 'text-blue-400',
  console: 'text-amber-400',
  a11y: 'text-purple-400'
}

const iconClass = computed(() => categoryIconMap[props.event.category])

const summaryColorMap: Record<InsightSeverity, string> = {
  info: 'text-neutral-300',
  warn: 'text-amber-300',
  error: 'text-red-300'
}

const summaryClass = computed(() => summaryColorMap[props.event.severity])

const severityBadgeColorMap: Record<InsightSeverity, 'warning' | 'error' | 'neutral'> = {
  info: 'neutral',
  warn: 'warning',
  error: 'error'
}

const severityBadgeColor = computed(() => severityBadgeColorMap[props.event.severity])

const relativeTime = computed(() => {
  const diffMs = Date.now() - props.event.timestamp
  const diffSec = Math.floor(diffMs / 1000)
  if (diffSec < 5) return 'just now'
  if (diffSec < 60) return `${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  return `${diffHr}h ago`
})
</script>
