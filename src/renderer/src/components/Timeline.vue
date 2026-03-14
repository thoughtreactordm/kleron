<template>
  <div class="flex flex-col h-full overflow-hidden border-l border-default bg-elevated/30">
    <!-- Header: filter chips + sort -->
    <div class="flex items-center justify-between gap-2 shrink-0 p-2 border-b border-default">
      <div class="flex items-center gap-1.5 flex-wrap">
        <UButton
          v-for="f in filters"
          :key="f.value"
          size="xs"
          :variant="timelineStore.filter === f.value ? 'soft' : 'ghost'"
          :color="f.value === 'error' ? 'error' : f.value === 'running' ? 'success' : 'neutral'"
          :label="f.label"
          @click="timelineStore.setFilter(f.value)"
        />
      </div>
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="timelineStore.sortOrder === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'"
        :title="timelineStore.sortOrder === 'desc' ? 'Newest first' : 'Oldest first'"
        @click="toggleSort"
      />
    </div>

    <!-- Event list -->
    <UScrollArea orientation="vertical" class="flex-1 min-h-0">
      <div class="p-2 space-y-2">
        <template v-if="timelineStore.filteredEvents.length > 0">
          <UCard
            v-for="event in timelineStore.filteredEvents"
            :key="event.id"
            variant="subtle"
            class="!p-2.5"
          >
            <div class="flex items-start gap-2">
              <UIcon
                :name="eventIcon(event.type)"
                :class="eventIconClass(event.type)"
                class="size-4 shrink-0 mt-0.5"
              />
              <div class="min-w-0 flex-1 flex justify-between gap-2">
                <div>
                  <p class="text-sm text-default truncate">
                    {{
                      event.type === 'review:ready'
                        ? `Agent changed ${event.fileCount ?? 0} file(s) — ready for review.`
                        : event.message
                    }}
                  </p>
                  <UButton
                    v-if="event.type === 'review:ready'"
                    size="2xs"
                    variant="link"
                    color="primary"
                    label="Open Review →"
                    class="mt-1 -ml-1"
                    @click="openReview(event)"
                  />
                  <template v-else>
                    <p class="text-xs text-muted mt-0.5">{{ relativeTime(event.timestamp) }}</p>
                    <UButton
                      v-if="event.terminalId"
                      size="2xs"
                      variant="link"
                      color="primary"
                      label="Open Terminal"
                      icon="i-lucide-terminal"
                      class="mt-1 -ml-1"
                      @click="focusTerminal(event.terminalId!)"
                    />
                  </template>
                </div>
                <p
                  v-if="event.type === 'review:ready'"
                  class="text-xs text-muted shrink-0 self-start"
                >
                  {{ formatTime(event.timestamp) }}
                </p>
              </div>
            </div>
          </UCard>
        </template>
        <UEmpty
          v-else
          variant="subtle"
          size="xs"
          title="No events"
          description="Timeline events will appear here when agents run."
          icon="i-lucide-activity"
          class="py-8"
        />
      </div>
    </UScrollArea>
  </div>
</template>

<script setup lang="ts">
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useTimelineStore } from '@renderer/stores/timeline'
import type { TimelineEvent, TimelineEventType, TimelineSortOrder } from '@renderer/types/timeline'
import { useRouter } from 'vue-router'

const appStore = useAppStore()
const reviewStore = useReviewStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const router = useRouter()

const filters: { value: 'all' | 'running' | 'complete' | 'error'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'running', label: 'Running' },
  { value: 'complete', label: 'Complete' },
  { value: 'error', label: 'Error' }
]

function toggleSort(): void {
  const next: TimelineSortOrder = timelineStore.sortOrder === 'desc' ? 'asc' : 'desc'
  timelineStore.setSortOrder(next)
}

function eventIcon(type: TimelineEventType): string {
  switch (type) {
    case 'agent:started':
      return 'i-lucide-play-circle'
    case 'agent:complete':
      return 'i-lucide-check-circle'
    case 'agent:error':
      return 'i-lucide-x-circle'
    case 'agent:output':
      return 'i-lucide-terminal'
    case 'terminal:opened':
      return 'i-lucide-terminal'
    case 'terminal:closed':
      return 'i-lucide-square'
    case 'review:ready':
      return 'i-lucide-git-compare'
    default:
      return ((_: never) => 'i-lucide-circle')(type)
  }
}

function eventIconClass(type: TimelineEventType): string {
  switch (type) {
    case 'agent:started':
    case 'agent:complete':
    case 'review:ready':
      return 'text-success'
    case 'agent:error':
      return 'text-error'
    case 'agent:output':
    case 'terminal:opened':
    case 'terminal:closed':
      return 'text-muted'
    default:
      return ((_: never) => 'text-muted')(type)
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  })
}

function openReview(event: TimelineEvent): void {
  if (event.type !== 'review:ready') return
  router.push('/review')
  if (event.firstTabId) {
    reviewStore.setActive(event.firstTabId)
  }
}

function relativeTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const s = Math.round((now.getTime() - d.getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return d.toLocaleDateString()
}

function focusTerminal(terminalId: string): void {
  if (!terminalStore.tabs.some((t) => t.id === terminalId)) return
  if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
  terminalStore.setActive(terminalId)
}
</script>
