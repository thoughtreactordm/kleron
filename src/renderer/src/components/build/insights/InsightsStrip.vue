<template>
  <div class="flex flex-col border-t border-default" :style="{ height: `${stripHeight}px` }">
    <!-- Toolbar: category chips + search -->
    <div class="flex shrink-0 items-center gap-3 border-b border-default px-3 py-1.5">
      <CategoryChips
        :active-categories="store.activeCategories"
        :counts="store.categoryCounts"
        @toggle="store.toggleCategory"
      />

      <div class="ml-auto flex items-center gap-2">
        <UInput
          v-model="localSearchQuery"
          icon="i-lucide-search"
          placeholder="Search insights..."
          size="xs"
          class="w-48"
          @update:model-value="debouncedSearch"
        />
      </div>
    </div>

    <!-- Feed: virtualized list or standard list depending on count -->
    <div class="min-h-0 flex-1">
      <UScrollArea
        v-if="store.filteredEvents.length > 0"
        v-slot="{ item }"
        :items="store.filteredEvents"
        class="h-full"
        :virtualize="virtualizeConfig"
      >
        <InsightRow
          :event="item as InsightEvent"
          :selected="item.id === store.selectedEventId"
          @select="store.select"
        />
      </UScrollArea>
      <div v-else class="flex h-full items-center justify-center text-xs text-dimmed">
        {{ store.events.length === 0 ? 'No insight events yet' : 'No events match filters' }}
      </div>
    </div>

    <!-- Drill-down panel for selected event -->
    <div v-if="store.selectedEvent" class="shrink-0 border-t border-default bg-elevated/30 p-3">
      <div class="mb-2 flex items-center justify-between">
        <span class="text-xs font-medium text-default">
          {{ drilldownTitle }}
        </span>
        <UButton
          icon="i-lucide-x"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click="store.select(null)"
        />
      </div>
      <div class="max-h-40 overflow-y-auto text-xs">
        <!-- Error detail -->
        <div v-if="store.selectedEvent.detail.category === 'error'" class="space-y-1.5">
          <div class="font-mono text-error">
            {{ store.selectedEvent.detail.errorType }}: {{ store.selectedEvent.detail.message }}
          </div>
          <div v-if="store.selectedEvent.detail.sourceUrl" class="text-dimmed">
            {{ store.selectedEvent.detail.sourceUrl }}:{{
              store.selectedEvent.detail.lineNumber
            }}:{{ store.selectedEvent.detail.columnNumber }}
          </div>
          <div
            v-if="store.selectedEvent.detail.stackTrace"
            class="mt-1 space-y-0.5 font-mono text-dimmed"
          >
            <div
              v-for="(frame, i) in store.selectedEvent.detail.stackTrace.callFrames"
              :key="i"
              class="truncate"
            >
              at {{ frame.functionName || '(anonymous)' }} ({{ frame.url }}:{{
                frame.lineNumber
              }}:{{ frame.columnNumber }})
            </div>
          </div>
        </div>

        <!-- Network detail -->
        <div v-else-if="store.selectedEvent.detail.category === 'network'" class="space-y-1.5">
          <div class="flex items-center gap-2">
            <UBadge variant="subtle" size="xs">{{ store.selectedEvent.detail.method }}</UBadge>
            <span class="min-w-0 flex-1 truncate font-mono">{{
              store.selectedEvent.detail.url
            }}</span>
          </div>
          <div class="flex gap-4 text-dimmed">
            <span v-if="store.selectedEvent.detail.status">
              Status: {{ store.selectedEvent.detail.status }}
            </span>
            <span v-if="store.selectedEvent.detail.durationMs != null">
              {{ store.selectedEvent.detail.durationMs }}ms
            </span>
            <span v-if="store.selectedEvent.detail.sizeBytes != null">
              {{ formatBytes(store.selectedEvent.detail.sizeBytes) }}
            </span>
            <span v-if="store.selectedEvent.detail.mimeType" class="truncate">
              {{ store.selectedEvent.detail.mimeType }}
            </span>
          </div>
          <div v-if="store.selectedEvent.detail.failed" class="text-error">
            {{ store.selectedEvent.detail.failureText || 'Request failed' }}
          </div>
        </div>

        <!-- Console detail -->
        <div v-else-if="store.selectedEvent.detail.category === 'console'" class="space-y-1.5">
          <UBadge :color="consoleLevelColor" variant="subtle" size="xs">
            {{ store.selectedEvent.detail.level }}
          </UBadge>
          <div class="whitespace-pre-wrap font-mono">
            {{ store.selectedEvent.detail.args.join(' ') }}
          </div>
          <div v-if="store.selectedEvent.detail.sourceUrl" class="text-dimmed">
            {{ store.selectedEvent.detail.sourceUrl }}:{{ store.selectedEvent.detail.lineNumber }}
          </div>
        </div>

        <!-- A11y detail -->
        <div v-else-if="store.selectedEvent.detail.category === 'a11y'" class="space-y-1.5">
          <div class="flex items-center gap-2">
            <UBadge :color="a11yImpactColor" variant="subtle" size="xs">
              {{ store.selectedEvent.detail.impact }}
            </UBadge>
            <span class="font-mono">{{ store.selectedEvent.detail.ruleId }}</span>
          </div>
          <div>{{ store.selectedEvent.detail.help }}</div>
          <div class="font-mono text-dimmed">{{ store.selectedEvent.detail.targetSelector }}</div>
          <a
            v-if="store.selectedEvent.detail.helpUrl"
            :href="store.selectedEvent.detail.helpUrl"
            class="text-primary hover:underline"
            target="_blank"
          >
            Learn more
          </a>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import type { InsightEvent } from '@shared/builder/insights'
import CategoryChips from './CategoryChips.vue'
import InsightRow from './InsightRow.vue'

const store = useInsightsFeedStore()

defineProps<{
  stripHeight?: number
}>()

const ROW_HEIGHT = 28
const localSearchQuery = ref('')
let searchTimer: ReturnType<typeof setTimeout> | null = null

function debouncedSearch(value: string | number): void {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    store.setSearchQuery(String(value))
  }, 150)
}

// Use virtualization when event count exceeds 1000 (per spec OQ#1 resolution)
const virtualizeConfig = computed(() => {
  if (store.filteredEvents.length <= 1000) return false
  return {
    estimateSize: ROW_HEIGHT,
    skipMeasurement: true,
    overscan: 10
  }
})

const drilldownTitle = computed(() => {
  if (!store.selectedEvent) return ''
  switch (store.selectedEvent.category) {
    case 'error':
      return 'Error Details'
    case 'network':
      return 'Network Request'
    case 'console':
      return 'Console Output'
    case 'a11y':
      return 'Accessibility Violation'
    default:
      return 'Details'
  }
})

const consoleLevelColor = computed(() => {
  if (!store.selectedEvent || store.selectedEvent.detail.category !== 'console') return 'neutral'
  switch (store.selectedEvent.detail.level) {
    case 'error':
      return 'error'
    case 'warn':
      return 'warning'
    default:
      return 'neutral'
  }
})

const a11yImpactColor = computed(() => {
  if (!store.selectedEvent || store.selectedEvent.detail.category !== 'a11y') return 'neutral'
  switch (store.selectedEvent.detail.impact) {
    case 'critical':
    case 'serious':
      return 'error'
    case 'moderate':
      return 'warning'
    case 'minor':
    default:
      return 'neutral'
  }
})

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
</script>
