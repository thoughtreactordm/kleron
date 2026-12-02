<template>
  <!-- `@container/console`: rows put the source under the message when the
       panel is narrow, and beside it from 48rem up. -->
  <div class="@container/console h-full flex flex-col overflow-hidden">
    <!-- Level toggles, search and clear: one header, sized like Settings'. -->
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <div class="flex shrink-0 items-center gap-0.5">
          <UTooltip
            v-for="lvl in LEVELS"
            :key="lvl.id"
            :text="hiddenLevels.has(lvl.id) ? `Show ${lvl.id}` : `Hide ${lvl.id}`"
          >
            <UButton
              :icon="lvl.icon"
              size="xs"
              :variant="hiddenLevels.has(lvl.id) ? 'ghost' : 'soft'"
              :color="hiddenLevels.has(lvl.id) ? 'neutral' : lvl.color"
              :aria-label="`${lvl.id} messages`"
              :aria-pressed="!hiddenLevels.has(lvl.id)"
              @click="toggleLevel(lvl.id)"
            />
          </UTooltip>
        </div>
        <InsightsSearch
          v-model="search"
          placeholder="Filter output…"
        />
      </div>
      <template #actions>
        <UTooltip text="Clear all">
          <UButton
            icon="i-lucide-trash-2"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Clear all"
            :disabled="feedStore.events.length === 0"
            @click="feedStore.clearAll()"
          />
        </UTooltip>
      </template>
    </PanelHeader>

    <!-- A sibling of the feed, not inside it: PanelEmpty centres itself as a
         flex-1 child of this column. -->
    <PanelEmpty
      v-if="coalescedEvents.length === 0"
      icon="i-lucide-terminal"
      :title="feedStore.consoleEventCount ? 'No matching output' : 'No console output'"
      :description="
        feedStore.consoleEventCount
          ? 'Try another search, or show more levels.'
          : 'Logs and errors from the preview appear here.'
      "
    />

    <!-- Feed -->
    <div
      v-else
      ref="feedEl"
      class="flex-1 overflow-y-auto min-h-0"
    >
      <button
        v-for="entry in coalescedEvents"
        :key="entry.event.id"
        type="button"
        class="group flex w-full items-start gap-2 px-4 py-1.5 text-left transition-colors"
        :class="rowClass(entry.event)"
        @click="feedStore.select(entry.event.id)"
      >
        <UIcon
          :name="LEVEL_BY_ID[effectiveLevel(entry.event)].icon"
          class="mt-px size-3.5 shrink-0"
          :class="levelTextClass(entry.event)"
        />

        <!-- Repeats of the same message collapse into one row -->
        <UBadge
          v-if="entry.count > 1"
          :label="String(entry.count)"
          size="xs"
          color="neutral"
          variant="subtle"
          class="shrink-0 tabular-nums"
        />

        <!-- Message, then source and age: stacked when narrow, side by side
               from @3xl. Words wrap whole; only unbroken runs (URLs) split. -->
        <span class="flex min-w-0 flex-1 flex-col gap-0.5 @3xl/console:flex-row @3xl/console:gap-3">
          <span
            class="min-w-0 flex-1 wrap-break-word font-mono text-xs leading-snug"
            :class="levelTextClass(entry.event)"
            >{{ rowMessage(entry.event) }}</span
          >
          <span
            class="flex min-w-0 items-center gap-1.5 @3xl/console:max-w-[40%] @3xl/console:shrink-0 @3xl/console:self-start"
          >
            <span
              v-if="sourceLabel(entry.event)"
              class="type-micro min-w-0 truncate font-mono tabular-nums text-dimmed"
              >{{ sourceLabel(entry.event) }}</span
            >
            <span class="type-micro shrink-0 whitespace-nowrap tabular-nums text-dimmed">
              {{ relativeTime(entry.event.timestamp) }}
            </span>
          </span>
        </span>

        <UTooltip text="Pin to chat">
          <UButton
            icon="i-lucide-pin"
            size="2xs"
            variant="ghost"
            color="neutral"
            aria-label="Pin to chat"
            class="-my-0.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            @click.stop="pinEvent(entry.event)"
          />
        </UTooltip>
      </button>
    </div>

    <!-- Detail -->
    <InsightsDetailPane
      v-if="selected"
      @close="feedStore.select(null)"
    >
      <template #title>
        <UIcon
          :name="LEVEL_BY_ID[effectiveLevel(selected)].icon"
          class="size-3.5 shrink-0"
          :class="levelTextClass(selected)"
        />
        <span class="type-item-title min-w-0 flex-1 truncate text-toned">
          {{ detailTitle(selected) }}
        </span>
      </template>
      <template #actions>
        <UTooltip text="Pin to chat">
          <UButton
            icon="i-lucide-pin"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Pin to chat"
            @click="pinEvent(selected)"
          />
        </UTooltip>
      </template>

      <!-- Console detail -->
      <template v-if="selected.detail.category === 'console'">
        <div class="flex items-center gap-2">
          <UBadge
            :label="selected.detail.level"
            size="xs"
            :color="LEVEL_BY_ID[selected.detail.level].color"
            variant="soft"
          />
          <span
            v-if="sourceLabel(selected)"
            class="type-micro truncate font-mono text-muted"
          >
            {{ sourceLabel(selected) }}
          </span>
        </div>
        <pre
          class="type-micro whitespace-pre-wrap wrap-break-word rounded-md bg-muted p-2 font-mono leading-relaxed text-default"
          >{{ selected.detail.args.join(' ') }}</pre>
        <StackTrace
          v-if="selected.detail.stackTrace"
          :trace="selected.detail.stackTrace"
        />
      </template>

      <!-- Error detail -->
      <template v-else-if="selected.detail.category === 'error'">
        <div class="flex flex-wrap items-center gap-2">
          <UBadge
            v-if="selected.detail.errorType"
            :label="selected.detail.errorType"
            size="xs"
            color="error"
            variant="soft"
          />
          <span
            v-if="sourceLabel(selected)"
            class="type-micro truncate font-mono text-muted"
          >
            {{ sourceLabel(selected)
            }}<template v-if="selected.detail.columnNumber !== undefined"
              >:{{ selected.detail.columnNumber }}</template
            >
          </span>
        </div>
        <pre
          class="type-micro whitespace-pre-wrap wrap-break-word rounded-md bg-muted p-2 font-mono leading-relaxed text-error"
          >{{ selected.detail.message }}</pre>
        <StackTrace
          v-if="selected.detail.stackTrace"
          :trace="selected.detail.stackTrace"
        />
      </template>
    </InsightsDetailPane>

    <!-- Evaluate -->
    <div class="shrink-0 border-t border-default px-2 py-1">
      <UInput
        v-model="inputValue"
        aria-label="Evaluate in console"
        :disabled="!props.activeSessionId"
        variant="none"
        size="sm"
        icon="i-lucide-chevron-right"
        placeholder="Evaluate JavaScript…"
        spellcheck="false"
        autocomplete="off"
        class="w-full"
        :ui="{ base: 'font-mono' }"
        @keydown="handleInputKeydown"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { InsightEvent, ConsoleDetail, ErrorDetail } from '@shared/preview/insights'
import PanelHeader from '../_shared/PanelHeader.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import InsightsSearch from './InsightsSearch.vue'
import InsightsDetailPane from './InsightsDetailPane.vue'
import StackTrace from './StackTrace.vue'
import { insightToContextCard, relativeTime, shortPath } from './insightFormat'

const props = defineProps<{
  activeSessionId: string | null
}>()

const feedStore = useInsightsFeedStore()
const contextCardsStore = useContextCardsStore()

// ---------------------------------------------------------------------------
// Level filter (local to this tab)
// ---------------------------------------------------------------------------

type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'

interface LevelDef {
  id: ConsoleLevel
  icon: string
  /** Toggle and badge colour; the row text uses the matching `text-*`. */
  color: 'neutral' | 'info' | 'warning' | 'error'
}

const LEVELS: LevelDef[] = [
  { id: 'log', icon: 'i-lucide-circle-dot', color: 'neutral' },
  { id: 'info', icon: 'i-lucide-info', color: 'info' },
  { id: 'warn', icon: 'i-lucide-triangle-alert', color: 'warning' },
  { id: 'error', icon: 'i-lucide-circle-x', color: 'error' },
  { id: 'debug', icon: 'i-lucide-bug', color: 'neutral' }
]

const LEVEL_BY_ID = Object.fromEntries(LEVELS.map((l) => [l.id, l])) as Record<
  ConsoleLevel,
  LevelDef
>

const hiddenLevels = ref<Set<ConsoleLevel>>(new Set())

function toggleLevel(level: ConsoleLevel): void {
  if (hiddenLevels.value.has(level)) {
    hiddenLevels.value.delete(level)
  } else {
    hiddenLevels.value.add(level)
  }
  // Trigger reactivity on the Set
  hiddenLevels.value = new Set(hiddenLevels.value)
}

// ---------------------------------------------------------------------------
// Visible events — consoleEvents from store, filtered by local level toggles
// ---------------------------------------------------------------------------

// The header search, shared with Network through the store.
const search = computed({
  get: () => feedStore.searchQuery,
  set: (v: string) => feedStore.setSearchQuery(v)
})

// Searched console events (the store filters the active tab), minus hidden levels.
const visibleEvents = computed(() => {
  return feedStore.filteredEvents.filter((e) => {
    if (e.category === 'error') {
      return !hiddenLevels.value.has('error')
    }
    if (e.detail.category === 'console') {
      return !hiddenLevels.value.has(e.detail.level)
    }
    return true
  })
})

// ---------------------------------------------------------------------------
// Coalescing — consecutive identical messages collapse with a count badge
// ---------------------------------------------------------------------------

interface CoalescedEntry {
  event: InsightEvent
  count: number
  ids: string[]
}

function coalesceKey(event: InsightEvent): string {
  const level = effectiveLevel(event)
  const msg = rowMessage(event)
  return `${level}\x00${msg}`
}

const coalescedEvents = computed<CoalescedEntry[]>(() => {
  const events = visibleEvents.value
  if (events.length === 0) return []

  const groups: CoalescedEntry[] = []
  let current: CoalescedEntry = { event: events[0], count: 1, ids: [events[0].id] }

  for (let i = 1; i < events.length; i++) {
    const e = events[i]
    if (coalesceKey(e) === coalesceKey(current.event)) {
      current.count++
      current.ids.push(e.id)
      current.event = e
    } else {
      groups.push(current)
      current = { event: e, count: 1, ids: [e.id] }
    }
  }
  groups.push(current)
  return groups
})

// ---------------------------------------------------------------------------
// Row rendering helpers
// ---------------------------------------------------------------------------

function effectiveLevel(event: InsightEvent): ConsoleLevel {
  if (event.detail.category === 'error') return 'error'
  if (event.detail.category === 'console') return event.detail.level
  return 'log'
}

function levelTextClass(event: InsightEvent): string {
  const classMap: Record<ConsoleLevel, string> = {
    log: 'text-toned',
    info: 'text-info',
    warn: 'text-warning',
    error: 'text-error',
    debug: 'text-muted'
  }
  return classMap[effectiveLevel(event)]
}

// Selection is a fill, not a coloured stripe. Errors keep a faint tint.
function rowClass(event: InsightEvent): string {
  if (feedStore.selectedEventId === event.id) return 'bg-elevated'
  return event.category === 'error' ? 'bg-error/10 hover:bg-error/15' : 'hover:bg-elevated/50'
}

function rowMessage(event: InsightEvent): string {
  if (event.detail.category === 'console') return event.detail.args.join(' ')
  if (event.detail.category === 'error') return event.detail.message
  return event.summary
}

function sourceLabel(event: InsightEvent): string {
  const d = event.detail
  if ((d.category === 'console' || d.category === 'error') && d.sourceUrl) {
    const path = shortPath(d.sourceUrl)
    return d.lineNumber !== undefined ? `${path}:${d.lineNumber}` : path
  }
  return ''
}

// ---------------------------------------------------------------------------
// Detail panel helpers
// ---------------------------------------------------------------------------

const selected = computed(() => {
  const event = feedStore.selectedEvent
  return event && (event.category === 'console' || event.category === 'error') ? event : null
})

function detailTitle(event: InsightEvent): string {
  if (event.detail.category === 'console') {
    return `console.${event.detail.level}`
  }
  if (event.detail.category === 'error') {
    return event.detail.errorType ? event.detail.errorType : 'Error'
  }
  return event.category
}

// ---------------------------------------------------------------------------
// Context card pinning
// ---------------------------------------------------------------------------

function pinEvent(event: InsightEvent): void {
  contextCardsStore.add(insightToContextCard(event))
}

// ---------------------------------------------------------------------------
// Auto-scroll feed to bottom when new events arrive
// ---------------------------------------------------------------------------

const feedEl = ref<HTMLDivElement | null>(null)

watch(
  () => coalescedEvents.value.length,
  async () => {
    await nextTick()
    if (feedEl.value) {
      const el = feedEl.value
      // Only auto-scroll if already near the bottom (within 80px)
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) {
        el.scrollTop = el.scrollHeight
      }
    }
  }
)

// ---------------------------------------------------------------------------
// Console input + history
// ---------------------------------------------------------------------------

const inputValue = ref('')

const history = ref<string[]>([])
let historyIndex = -1
let draftInput = ''

async function handleInputKeydown(e: KeyboardEvent): Promise<void> {
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (history.value.length === 0) return
    if (historyIndex === -1) {
      draftInput = inputValue.value
      historyIndex = history.value.length - 1
    } else if (historyIndex > 0) {
      historyIndex--
    }
    inputValue.value = history.value[historyIndex]
    return
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (historyIndex === -1) return
    if (historyIndex < history.value.length - 1) {
      historyIndex++
      inputValue.value = history.value[historyIndex]
    } else {
      historyIndex = -1
      inputValue.value = draftInput
    }
    return
  }

  if (e.key === 'Enter') {
    e.preventDefault()
    await evaluate()
  }
}

async function evaluate(): Promise<void> {
  const expr = inputValue.value.trim()
  if (!expr || !props.activeSessionId) return

  // Push to history (dedupe head, cap at 50)
  if (history.value[history.value.length - 1] !== expr) {
    history.value.push(expr)
    if (history.value.length > 50) history.value.shift()
  }
  historyIndex = -1
  draftInput = ''
  inputValue.value = ''

  const sessionId = props.activeSessionId
  try {
    const response = await window.kleron.preview.evaluate(sessionId, { expression: expr })
    const value = response.result

    feedStore.ingest({
      id: `eval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      category: 'console',
      severity: 'info',
      sessionId,
      summary: String(value),
      detail: {
        category: 'console',
        level: 'log',
        args: [JSON.stringify(value)]
      } satisfies ConsoleDetail
    })
  } catch (err) {
    feedStore.ingest({
      id: `eval-err-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      category: 'error',
      severity: 'error',
      sessionId,
      summary: `Evaluate failed: ${String(err)}`,
      detail: { category: 'error', message: String(err) } satisfies ErrorDetail
    })
  }
}
</script>
