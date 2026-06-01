<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Level filter chips -->
    <div class="shrink-0 flex items-center gap-1 px-3 py-1.5 border-b border-neutral-800 flex-wrap">
      <button
        v-for="lvl in LEVELS"
        :key="lvl.id"
        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer select-none"
        :class="levelChipClass(lvl.id)"
        @click="toggleLevel(lvl.id)"
      >
        <UIcon
          :name="lvl.icon"
          class="size-3 shrink-0"
        />
        {{ lvl.label }}
      </button>
      <div class="ml-auto flex items-center gap-1">
        <UButton
          icon="i-lucide-trash-2"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click="feedStore.clearAll()"
        />
      </div>
    </div>

    <!-- Feed -->
    <div
      ref="feedEl"
      class="flex-1 overflow-y-auto min-h-0"
    >
      <div
        v-if="coalescedEvents.length === 0"
        class="flex items-center justify-center h-16"
      >
        <span class="text-xs text-neutral-600">No console output</span>
      </div>
      <template v-else>
        <button
          v-for="entry in coalescedEvents"
          :key="entry.event.id"
          class="w-full flex items-start gap-2 px-3 py-1.5 text-left transition-colors cursor-pointer group"
          :class="rowClass(entry.event)"
          @click="feedStore.select(entry.event.id)"
        >
          <!-- Level icon -->
          <div class="mt-px shrink-0">
            <UIcon
              :name="levelIcon(entry.event)"
              class="size-3.5"
              :class="levelTextClass(entry.event)"
            />
          </div>

          <!-- Count badge -->
          <span
            v-if="entry.count > 1"
            class="shrink-0 inline-flex items-center justify-center min-w-[20px] h-4 px-1 rounded-full text-[10px] font-semibold tabular-nums bg-neutral-600/80 text-neutral-200 mt-px"
          >
            {{ entry.count }}
          </span>

          <!-- Message -->
          <div class="flex-1 min-w-0">
            <span
              class="text-xs font-mono leading-snug break-all"
              :class="levelTextClass(entry.event)"
              >{{ rowMessage(entry.event) }}</span
            >
          </div>

          <!-- Source + pin -->
          <div class="shrink-0 flex items-center gap-1.5 ml-1 self-start mt-px">
            <UButton
              icon="i-lucide-pin"
              size="2xs"
              variant="ghost"
              color="neutral"
              class="opacity-0 group-hover:opacity-100 transition-opacity"
              @click.stop="pinEvent(entry.event)"
            />
            <span
              v-if="sourceLabel(entry.event)"
              class="text-[10px] text-neutral-600 font-mono tabular-nums whitespace-nowrap"
              >{{ sourceLabel(entry.event) }}</span
            >
            <span class="text-[10px] text-neutral-600 tabular-nums whitespace-nowrap">
              {{ relativeTime(entry.event.timestamp) }}
            </span>
          </div>
        </button>
      </template>
    </div>

    <!-- Detail panel -->
    <template
      v-if="
        feedStore.selectedEvent &&
        (feedStore.selectedEvent.category === 'console' ||
          feedStore.selectedEvent.category === 'error')
      "
    >
      <div class="shrink-0 max-h-60 flex flex-col overflow-hidden border-t border-neutral-800">
        <!-- Detail header -->
        <div class="flex items-center gap-2 px-3 py-1.5 border-b border-neutral-800 shrink-0">
          <UIcon
            :name="
              feedStore.selectedEvent.category === 'error'
                ? 'i-lucide-circle-x'
                : 'i-lucide-terminal'
            "
            class="size-3.5 shrink-0"
            :class="
              feedStore.selectedEvent.category === 'error' ? 'text-red-400' : 'text-amber-400'
            "
          />
          <span class="text-xs font-medium text-neutral-300 flex-1 min-w-0 truncate">
            {{ detailTitle(feedStore.selectedEvent) }}
          </span>
          <UButton
            icon="i-lucide-pin"
            size="2xs"
            variant="ghost"
            color="neutral"
            @click="pinEvent(feedStore.selectedEvent!)"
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
        <div class="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          <!-- Console detail -->
          <template v-if="feedStore.selectedEvent.detail.category === 'console'">
            <div class="flex items-center gap-2">
              <UBadge
                :label="feedStore.selectedEvent.detail.level"
                size="xs"
                :color="consoleLevelColor(feedStore.selectedEvent.detail.level)"
                variant="soft"
              />
              <span
                v-if="feedStore.selectedEvent.detail.sourceUrl"
                class="text-neutral-500 font-mono text-[11px] truncate"
              >
                {{ shortUrl(feedStore.selectedEvent.detail.sourceUrl) }}
                <span v-if="feedStore.selectedEvent.detail.lineNumber !== undefined">
                  :{{ feedStore.selectedEvent.detail.lineNumber }}
                </span>
              </span>
            </div>
            <div
              class="bg-neutral-900 rounded p-2 font-mono text-neutral-200 whitespace-pre-wrap break-all text-[11px] leading-relaxed"
            >
              {{ feedStore.selectedEvent.detail.args.join(' ') }}
            </div>
            <StackTrace
              v-if="feedStore.selectedEvent.detail.stackTrace"
              :trace="feedStore.selectedEvent.detail.stackTrace"
            />
          </template>

          <!-- Error detail -->
          <template v-else-if="feedStore.selectedEvent.detail.category === 'error'">
            <div class="flex items-center gap-2 flex-wrap">
              <UBadge
                v-if="feedStore.selectedEvent.detail.errorType"
                :label="feedStore.selectedEvent.detail.errorType"
                size="xs"
                color="error"
                variant="soft"
              />
              <span
                v-if="feedStore.selectedEvent.detail.sourceUrl"
                class="text-neutral-500 font-mono text-[11px] truncate"
              >
                {{ shortUrl(feedStore.selectedEvent.detail.sourceUrl) }}
                <span v-if="feedStore.selectedEvent.detail.lineNumber !== undefined">
                  :{{ feedStore.selectedEvent.detail.lineNumber }}
                </span>
                <span v-if="feedStore.selectedEvent.detail.columnNumber !== undefined">
                  :{{ feedStore.selectedEvent.detail.columnNumber }}
                </span>
              </span>
            </div>
            <div
              class="bg-neutral-900 rounded p-2 font-mono text-red-300 whitespace-pre-wrap break-all text-[11px] leading-relaxed"
            >
              {{ feedStore.selectedEvent.detail.message }}
            </div>
            <StackTrace
              v-if="feedStore.selectedEvent.detail.stackTrace"
              :trace="feedStore.selectedEvent.detail.stackTrace"
            />
          </template>
        </div>
      </div>
    </template>

    <!-- Console input -->
    <div
      class="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-neutral-800 bg-neutral-900/50"
    >
      <UIcon
        name="i-lucide-chevron-right"
        class="size-3.5 text-neutral-500 shrink-0"
      />
      <input
        v-model="inputValue"
        :disabled="!props.activeSessionId"
        class="flex-1 bg-transparent text-xs font-mono text-neutral-200 placeholder:text-neutral-600 outline-none disabled:opacity-40 disabled:cursor-not-allowed"
        placeholder="Evaluate JavaScript…"
        spellcheck="false"
        autocomplete="off"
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
import type { ContextCard } from '@shared/contextCards'
import StackTrace from './StackTrace.vue'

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
  label: string
  icon: string
}

const LEVELS: LevelDef[] = [
  { id: 'log', label: 'log', icon: 'i-lucide-circle-dot' },
  { id: 'info', label: 'info', icon: 'i-lucide-info' },
  { id: 'warn', label: 'warn', icon: 'i-lucide-triangle-alert' },
  { id: 'error', label: 'error', icon: 'i-lucide-circle-x' },
  { id: 'debug', label: 'debug', icon: 'i-lucide-bug' }
]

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

function levelChipClass(level: ConsoleLevel): string {
  const hidden = hiddenLevels.value.has(level)
  const colorMap: Record<ConsoleLevel, { active: string; inactive: string }> = {
    log: {
      active: 'bg-neutral-700/60 text-neutral-300 border-neutral-600',
      inactive: 'bg-transparent text-neutral-600 border-neutral-700 hover:border-neutral-600'
    },
    info: {
      active: 'bg-blue-500/15 text-blue-400 border-blue-500/40',
      inactive: 'bg-transparent text-neutral-600 border-neutral-700 hover:border-neutral-600'
    },
    warn: {
      active: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
      inactive: 'bg-transparent text-neutral-600 border-neutral-700 hover:border-neutral-600'
    },
    error: {
      active: 'bg-red-500/15 text-red-400 border-red-500/40',
      inactive: 'bg-transparent text-neutral-600 border-neutral-700 hover:border-neutral-600'
    },
    debug: {
      active: 'bg-neutral-700/40 text-neutral-500 border-neutral-700',
      inactive: 'bg-transparent text-neutral-600 border-neutral-700 hover:border-neutral-600'
    }
  }
  return hidden ? colorMap[level].inactive : colorMap[level].active
}

// ---------------------------------------------------------------------------
// Visible events — consoleEvents from store, filtered by local level toggles
// ---------------------------------------------------------------------------

const visibleEvents = computed(() => {
  return feedStore.consoleEvents.filter((e) => {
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

function levelIcon(event: InsightEvent): string {
  const iconMap: Record<ConsoleLevel, string> = {
    log: 'i-lucide-circle-dot',
    info: 'i-lucide-info',
    warn: 'i-lucide-triangle-alert',
    error: 'i-lucide-circle-x',
    debug: 'i-lucide-bug'
  }
  return iconMap[effectiveLevel(event)]
}

function levelTextClass(event: InsightEvent): string {
  const classMap: Record<ConsoleLevel, string> = {
    log: 'text-neutral-300',
    info: 'text-blue-400',
    warn: 'text-amber-400',
    error: 'text-red-400',
    debug: 'text-neutral-500'
  }
  return classMap[effectiveLevel(event)]
}

function rowClass(event: InsightEvent): string {
  const isSelected = feedStore.selectedEventId === event.id
  const isError = event.category === 'error'
  const base = isError ? 'bg-red-500/10 ' : ''
  if (isSelected) {
    return base + 'border-l-2 border-l-primary-500 bg-neutral-700/40'
  }
  return base + 'border-l-2 border-l-transparent hover:bg-neutral-800/50'
}

function rowMessage(event: InsightEvent): string {
  if (event.detail.category === 'console') return event.detail.args.join(' ')
  if (event.detail.category === 'error') return event.detail.message
  return event.summary
}

function sourceLabel(event: InsightEvent): string {
  const d = event.detail
  if (d.category === 'console' && d.sourceUrl) {
    const path = shortUrl(d.sourceUrl)
    return d.lineNumber !== undefined ? `${path}:${d.lineNumber}` : path
  }
  if (d.category === 'error' && d.sourceUrl) {
    const path = shortUrl(d.sourceUrl)
    return d.lineNumber !== undefined ? `${path}:${d.lineNumber}` : path
  }
  return ''
}

function relativeTime(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 5) return 'now'
  if (diffSec < 60) return `${diffSec}s`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  return `${Math.floor(diffMin / 60)}h`
}

function shortUrl(url: string): string {
  try {
    return new URL(url).pathname.split('/').slice(-2).join('/')
  } catch {
    return url.split('/').slice(-2).join('/')
  }
}

// ---------------------------------------------------------------------------
// Detail panel helpers
// ---------------------------------------------------------------------------

function detailTitle(event: InsightEvent): string {
  if (event.detail.category === 'console') {
    return `console.${event.detail.level}`
  }
  if (event.detail.category === 'error') {
    return event.detail.errorType ? event.detail.errorType : 'Error'
  }
  return event.category
}

function consoleLevelColor(
  level: ConsoleLevel
): 'warning' | 'error' | 'info' | 'neutral' | 'secondary' {
  switch (level) {
    case 'error':
      return 'error'
    case 'warn':
      return 'warning'
    case 'info':
      return 'info'
    case 'debug':
      return 'secondary'
    default:
      return 'neutral'
  }
}

// ---------------------------------------------------------------------------
// Context card pinning
// ---------------------------------------------------------------------------

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…'
}

function pinEvent(event: InsightEvent): void {
  const d = event.detail
  let title = ''
  let preview = ''

  if (d.category === 'console') {
    title = `console.${d.level}: ${truncate(d.args.join(' '), 60)}`
    preview = `[${d.level}] ${d.args.join(' ')}`
    if (d.stackTrace?.callFrames.length) {
      preview +=
        '\n' +
        d.stackTrace.callFrames
          .map((f) => `  at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber})`)
          .join('\n')
    }
  } else if (d.category === 'error') {
    title = `${d.errorType ?? 'Error'}: ${truncate(d.message, 60)}`
    preview = `${d.errorType ?? 'Error'}: ${d.message}`
    if (d.sourceUrl) preview += `\n  at ${d.sourceUrl}:${d.lineNumber ?? '?'}`
  } else {
    title = event.summary
    preview = event.summary
  }

  const card: ContextCard = {
    id: `insight-${event.id}`,
    type: 'insight',
    title,
    summary: event.summary,
    content: d,
    preview,
    source: { panelId: 'insights', metadata: { eventId: event.id, category: event.category } },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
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
    const response = await window.allurbase.preview.evaluate(sessionId, { expression: expr })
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
