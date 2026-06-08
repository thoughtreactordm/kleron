<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Status filter pills -->
    <div
      class="flex items-center gap-1 px-3 py-1.5 border-b border-neutral-700 shrink-0 bg-neutral-800/50"
    >
      <button
        v-for="f in STATUS_FILTERS"
        :key="f.key"
        class="px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors"
        :class="
          statusFilter === f.key
            ? 'bg-primary-500/20 text-primary-400 ring-1 ring-primary-500/40'
            : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-700/60'
        "
        @click="statusFilter = f.key"
      >
        {{ f.label }}
      </button>
    </div>

    <!-- Table -->
    <div
      class="flex-1 flex flex-col overflow-hidden"
      :class="selectedEvent ? 'max-h-[50%]' : ''"
    >
      <!-- Table header -->
      <div
        class="grid shrink-0 bg-neutral-800/50 border-b border-neutral-700 px-3"
        :style="gridCols"
      >
        <span
          v-for="col in COLUMNS"
          :key="col.key"
          class="py-1.5 text-[10px] uppercase tracking-widest text-neutral-500 font-semibold truncate"
        >
          {{ col.label }}
        </span>
      </div>

      <!-- Table body -->
      <div class="flex-1 overflow-y-auto">
        <!-- Empty state -->
        <div
          v-if="visibleEvents.length === 0"
          class="flex flex-col items-center justify-center gap-2 h-full text-neutral-500"
        >
          <UIcon
            name="i-lucide-globe"
            class="size-6 opacity-40"
          />
          <span class="text-xs">No network activity</span>
        </div>

        <div
          v-for="event in visibleEvents"
          v-else
          :key="event.id"
          class="grid items-center px-3 border-b border-neutral-800/50 hover:bg-neutral-800/60 cursor-pointer transition-colors"
          :class="rowClass(event)"
          :style="gridCols"
          @click="feedStore.select(event.id)"
        >
          <!-- Status -->
          <div class="py-1.5 flex items-center">
            <template v-if="(event.detail as NetworkDetail).failed">
              <UBadge
                label="ERR"
                size="xs"
                color="error"
                variant="soft"
              />
            </template>
            <template v-else-if="(event.detail as NetworkDetail).status !== undefined">
              <UBadge
                :label="String((event.detail as NetworkDetail).status)"
                size="xs"
                :color="httpStatusColor((event.detail as NetworkDetail).status!)"
                variant="soft"
              />
            </template>
            <template v-else>
              <UIcon
                name="i-lucide-loader"
                class="size-3 text-neutral-500 animate-spin"
              />
            </template>
          </div>

          <!-- Method -->
          <div class="py-1.5">
            <span class="text-xs text-neutral-300 font-mono">
              {{ (event.detail as NetworkDetail).method }}
            </span>
          </div>

          <!-- Name -->
          <div class="py-1.5 min-w-0">
            <UTooltip :text="(event.detail as NetworkDetail).url">
              <span
                class="text-xs text-neutral-200 truncate block"
                :title="(event.detail as NetworkDetail).url"
              >
                {{ shortUrl((event.detail as NetworkDetail).url) }}
              </span>
            </UTooltip>
          </div>

          <!-- Type -->
          <div class="py-1.5">
            <span class="text-xs text-neutral-400 truncate block">
              {{ shortMime((event.detail as NetworkDetail).mimeType) }}
            </span>
          </div>

          <!-- Size -->
          <div class="py-1.5">
            <span class="text-xs text-neutral-400 tabular-nums">
              {{ formatBytes((event.detail as NetworkDetail).sizeBytes) }}
            </span>
          </div>

          <!-- Time -->
          <div class="py-1.5">
            <span class="text-xs text-neutral-400 tabular-nums">
              {{
                (event.detail as NetworkDetail).durationMs !== undefined
                  ? `${(event.detail as NetworkDetail).durationMs!.toFixed(0)}ms`
                  : ''
              }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Detail pane -->
    <div
      v-if="selectedEvent"
      class="flex flex-col border-t border-neutral-700 overflow-hidden"
      style="max-height: 50%"
    >
      <!-- Detail header -->
      <div
        class="flex items-center gap-2 px-3 py-2 border-b border-neutral-800 shrink-0 bg-neutral-800/50"
      >
        <UBadge
          :label="(selectedEvent.detail as NetworkDetail).method"
          size="xs"
          color="neutral"
          variant="outline"
        />
        <UBadge
          v-if="(selectedEvent.detail as NetworkDetail).status !== undefined"
          :label="String((selectedEvent.detail as NetworkDetail).status)"
          size="xs"
          :color="httpStatusColor((selectedEvent.detail as NetworkDetail).status!)"
          variant="soft"
        />
        <UBadge
          v-if="(selectedEvent.detail as NetworkDetail).failed"
          label="failed"
          size="xs"
          color="error"
          variant="solid"
        />
        <div class="flex-1" />
        <UButton
          icon="i-lucide-pin"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click="pinToChat(selectedEvent)"
        />
        <UButton
          icon="i-lucide-x"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click="feedStore.select(null)"
        />
      </div>

      <!-- Detail body -->
      <div class="flex-1 overflow-y-auto p-3 space-y-3">
        <!-- URL -->
        <p class="font-mono text-blue-300 break-all text-[11px] leading-relaxed">
          {{ (selectedEvent.detail as NetworkDetail).url }}
        </p>

        <!-- Failure text -->
        <div
          v-if="(selectedEvent.detail as NetworkDetail).failureText"
          class="bg-neutral-900 rounded p-2 font-mono text-red-300 text-[11px] break-all"
        >
          {{ (selectedEvent.detail as NetworkDetail).failureText }}
        </div>

        <!-- Stats row -->
        <div class="flex gap-4 text-xs text-neutral-400">
          <span v-if="(selectedEvent.detail as NetworkDetail).durationMs !== undefined">
            <span class="text-neutral-500">Duration:</span>
            {{ (selectedEvent.detail as NetworkDetail).durationMs!.toFixed(0) }}ms
          </span>
          <span v-if="(selectedEvent.detail as NetworkDetail).sizeBytes !== undefined">
            <span class="text-neutral-500">Size:</span>
            {{ formatBytes((selectedEvent.detail as NetworkDetail).sizeBytes) }}
          </span>
          <span v-if="(selectedEvent.detail as NetworkDetail).mimeType">
            <span class="text-neutral-500">Type:</span>
            {{ (selectedEvent.detail as NetworkDetail).mimeType }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { InsightEvent, NetworkDetail } from '@shared/preview/insights'
import type { ContextCard } from '@shared/contextCards'

type StatusFilter = 'all' | '2xx' | '3xx' | '4xx' | '5xx' | 'failed'

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: '2xx', label: '2xx' },
  { key: '3xx', label: '3xx' },
  { key: '4xx', label: '4xx' },
  { key: '5xx', label: '5xx' },
  { key: 'failed', label: 'Failed' }
]

const COLUMNS = [
  { key: 'status', label: 'Status' },
  { key: 'method', label: 'Method' },
  { key: 'name', label: 'Name' },
  { key: 'type', label: 'Type' },
  { key: 'size', label: 'Size' },
  { key: 'time', label: 'Time' }
]

const gridCols = 'grid-template-columns: 52px 52px 1fr 72px 56px 56px'

const feedStore = useInsightsFeedStore()
const contextCardsStore = useContextCardsStore()

const statusFilter = ref<StatusFilter>('all')

const selectedEvent = computed(() => feedStore.selectedEvent)

const visibleEvents = computed(() => {
  const base = feedStore.filteredEvents
  if (statusFilter.value === 'all') return base
  return base.filter((e) => {
    const d = e.detail as NetworkDetail
    if (statusFilter.value === 'failed') return !!d.failed
    const s = d.status
    if (s === undefined) return false
    if (statusFilter.value === '2xx') return s >= 200 && s < 300
    if (statusFilter.value === '3xx') return s >= 300 && s < 400
    if (statusFilter.value === '4xx') return s >= 400 && s < 500
    if (statusFilter.value === '5xx') return s >= 500
    return true
  })
})

function rowClass(event: InsightEvent): string {
  const d = event.detail as NetworkDetail
  const isSelected = feedStore.selectedEventId === event.id
  const isFailed = !!d.failed
  if (isSelected) return 'bg-neutral-700/60 border-l-2 border-l-primary-500'
  if (isFailed) return 'bg-red-500/10 border-l-2 border-l-transparent hover:bg-red-500/20'
  return 'border-l-2 border-l-transparent'
}

function shortMime(mime?: string): string {
  if (!mime) return ''
  const slash = mime.lastIndexOf('/')
  return slash >= 0 ? mime.slice(slash + 1) : mime
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined) return ''
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

function shortUrl(url: string): string {
  try {
    return new URL(url).pathname.split('/').pop() || url
  } catch {
    return url.split('/').pop() || url
  }
}

function httpStatusColor(status: number): 'success' | 'warning' | 'error' | 'info' | 'neutral' {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warning'
  if (status >= 300) return 'info'
  if (status >= 200) return 'success'
  return 'neutral'
}

function insightToContextCard(event: InsightEvent): ContextCard {
  const d = event.detail as NetworkDetail
  const path = (() => {
    try {
      return new URL(d.url).pathname
    } catch {
      return d.url
    }
  })()
  return {
    id: `insight-${event.id}`,
    type: 'insight',
    title: `${d.method} ${d.status ?? '…'} ${path}`,
    summary: event.summary,
    content: event.detail,
    preview: [
      `${d.method} ${d.url}`,
      `Status: ${d.status ?? '…'}`,
      d.durationMs !== undefined ? `Duration: ${d.durationMs}ms` : '',
      d.sizeBytes !== undefined ? `Size: ${d.sizeBytes}B` : ''
    ]
      .filter(Boolean)
      .join('\n'),
    source: { panelId: 'insights', metadata: { eventId: event.id, category: event.category } },
    pinned: true,
    createdAt: Date.now()
  }
}

function pinToChat(event: InsightEvent): void {
  contextCardsStore.add(insightToContextCard(event))
}
</script>
