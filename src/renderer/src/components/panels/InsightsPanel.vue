<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Empty state: no active session -->
    <div
      v-if="!activeSessionId"
      class="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6"
    >
      <UIcon
        name="i-lucide-activity"
        class="size-10 text-neutral-600"
      />
      <div>
        <p class="text-sm font-medium text-neutral-400">No active preview session</p>
        <p class="text-xs text-neutral-600 mt-1">Start a preview session to see insights</p>
      </div>
    </div>

    <!-- Active session layout -->
    <template v-else>
      <!-- Toolbar -->
      <div class="shrink-0 border-b border-neutral-800 px-3 py-2 space-y-2">
        <!-- Category chips row -->
        <CategoryChips />

        <!-- Filters row -->
        <div class="flex items-center gap-2">
          <!-- Severity floor -->
          <USelect
            v-model="severityModel"
            :items="severityItems"
            size="xs"
            color="neutral"
            variant="subtle"
            class="w-24 shrink-0"
          />

          <!-- Search -->
          <UInput
            v-model="searchModel"
            placeholder="Search…"
            size="xs"
            color="neutral"
            variant="subtle"
            leading-icon="i-lucide-search"
            class="flex-1 min-w-0"
          />

          <!-- Clear all -->
          <UButton
            icon="i-lucide-trash-2"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="feedStore.events.length === 0"
            @click="feedStore.clearAll()"
          />
        </div>
      </div>

      <!-- Feed + Detail split -->
      <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
        <!-- Feed list -->
        <div
          class="overflow-y-auto"
          :class="feedStore.selectedEvent ? 'flex-none max-h-[50%]' : 'flex-1'"
        >
          <!-- Empty feed state -->
          <div
            v-if="feedStore.filteredEvents.length === 0"
            class="flex flex-col items-center justify-center gap-2 py-10 text-center px-4"
          >
            <UIcon
              name="i-lucide-inbox"
              class="size-6 text-neutral-600"
            />
            <p class="text-xs text-neutral-500">
              {{
                feedStore.events.length === 0
                  ? 'Waiting for events…'
                  : 'No events match the current filters'
              }}
            </p>
          </div>

          <!-- Event rows -->
          <InsightRow
            v-for="event in feedStore.filteredEvents"
            :key="event.id"
            :event="event"
          />
        </div>

        <!-- Detail panel -->
        <InsightDetail
          v-if="feedStore.selectedEvent"
          :event="feedStore.selectedEvent"
          class="flex-1 min-h-0"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useInsightsFeed } from '@renderer/composables/useInsightsFeed'
import type { InsightSeverity } from '@shared/builder/insights'
import CategoryChips from './insights/CategoryChips.vue'
import InsightRow from './insights/InsightRow.vue'
import InsightDetail from './insights/InsightDetail.vue'

const appStore = useAppStore()
const previewSessionsStore = usePreviewSessionsStore()
const feedStore = useInsightsFeedStore()

const projectRoot = computed(() => appStore.currentProject?.path ?? null)

const activeSession = computed(() => {
  if (!projectRoot.value) return null
  return previewSessionsStore.sessionForProject(projectRoot.value)
})

const activeSessionId = computed(() => activeSession.value?.id ?? null)

// Wire IPC subscriptions + CDP domain lifecycle
useInsightsFeed(activeSessionId)

// Severity filter model
const severityItems: Array<{ label: string; value: InsightSeverity }> = [
  { label: 'All', value: 'info' },
  { label: 'Warn+', value: 'warn' },
  { label: 'Error', value: 'error' }
]

const severityModel = computed<InsightSeverity>({
  get: () => feedStore.severityFloor,
  set: (v) => feedStore.setSeverityFloor(v)
})

// Search model
const searchModel = computed<string>({
  get: () => feedStore.searchQuery,
  set: (v) => feedStore.setSearchQuery(v)
})
</script>
