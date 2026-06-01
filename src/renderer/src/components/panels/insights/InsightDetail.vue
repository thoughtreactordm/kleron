<template>
  <div class="flex flex-col h-full overflow-hidden border-t border-neutral-800">
    <!-- Detail header -->
    <div class="flex items-center gap-2 px-3 py-2 border-b border-neutral-800 shrink-0">
      <UIcon
        :name="categoryIcon"
        class="size-3.5 shrink-0"
        :class="iconClass"
      />
      <span class="text-xs font-medium text-neutral-300 flex-1 min-w-0 truncate capitalize">
        {{ event.category }} event
      </span>
      <UBadge
        :label="event.severity"
        size="xs"
        :color="severityColor"
        variant="subtle"
      />
      <UButton
        icon="i-lucide-pin"
        size="2xs"
        variant="ghost"
        color="neutral"
        @click="pinToChat"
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
    <div class="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
      <!-- Console detail -->
      <template v-if="event.detail.category === 'console'">
        <div class="flex items-center gap-2">
          <UBadge
            :label="event.detail.level"
            size="xs"
            :color="consoleLevelColor(event.detail.level)"
            variant="soft"
          />
          <span
            v-if="event.detail.sourceUrl"
            class="text-neutral-500 truncate"
          >
            {{ shortUrl(event.detail.sourceUrl) }}
            <span v-if="event.detail.lineNumber !== undefined">:{{ event.detail.lineNumber }}</span>
          </span>
        </div>
        <div
          class="bg-neutral-900 rounded p-2 font-mono text-neutral-200 whitespace-pre-wrap break-all text-[11px] leading-relaxed"
        >
          {{ event.detail.args.join(' ') }}
        </div>
        <StackTrace
          v-if="event.detail.stackTrace"
          :trace="event.detail.stackTrace"
        />
      </template>

      <!-- Error detail -->
      <template v-else-if="event.detail.category === 'error'">
        <div class="flex items-center gap-2 flex-wrap">
          <UBadge
            v-if="event.detail.errorType"
            :label="event.detail.errorType"
            size="xs"
            color="error"
            variant="soft"
          />
          <span
            v-if="event.detail.sourceUrl"
            class="text-neutral-500 truncate"
          >
            {{ shortUrl(event.detail.sourceUrl) }}
            <span v-if="event.detail.lineNumber !== undefined">:{{ event.detail.lineNumber }}</span>
            <span v-if="event.detail.columnNumber !== undefined"
              >:{{ event.detail.columnNumber }}</span
            >
          </span>
        </div>
        <div
          class="bg-neutral-900 rounded p-2 font-mono text-red-300 whitespace-pre-wrap break-all text-[11px] leading-relaxed"
        >
          {{ event.detail.message }}
        </div>
        <StackTrace
          v-if="event.detail.stackTrace"
          :trace="event.detail.stackTrace"
        />
      </template>

      <!-- Network detail -->
      <template v-else-if="event.detail.category === 'network'">
        <div class="flex items-center gap-2 flex-wrap">
          <UBadge
            :label="event.detail.method"
            size="xs"
            color="neutral"
            variant="outline"
          />
          <UBadge
            v-if="event.detail.status !== undefined"
            :label="String(event.detail.status)"
            size="xs"
            :color="httpStatusColor(event.detail.status)"
            variant="soft"
          />
          <UBadge
            v-if="event.detail.failed"
            label="failed"
            size="xs"
            color="error"
            variant="solid"
          />
        </div>
        <p class="font-mono text-blue-300 break-all text-[11px] leading-relaxed">
          {{ event.detail.url }}
        </p>
        <div
          v-if="event.detail.failureText"
          class="bg-neutral-900 rounded p-2 font-mono text-red-300 text-[11px]"
        >
          {{ event.detail.failureText }}
        </div>
        <div class="flex gap-4 text-neutral-400">
          <span v-if="event.detail.durationMs !== undefined">
            <span class="text-neutral-500">Duration:</span>
            {{ event.detail.durationMs.toFixed(0) }}ms
          </span>
          <span v-if="event.detail.sizeBytes !== undefined">
            <span class="text-neutral-500">Size:</span>
            {{ formatBytes(event.detail.sizeBytes) }}
          </span>
          <span v-if="event.detail.mimeType">
            <span class="text-neutral-500">Type:</span>
            {{ event.detail.mimeType }}
          </span>
        </div>
      </template>

      <!-- A11y detail -->
      <template v-else-if="event.detail.category === 'a11y'">
        <div class="flex items-center gap-2 flex-wrap">
          <UBadge
            :label="event.detail.ruleId"
            size="xs"
            color="purple"
            variant="soft"
          />
          <UBadge
            :label="event.detail.impact"
            size="xs"
            :color="a11yImpactColor(event.detail.impact)"
            variant="soft"
          />
        </div>
        <p class="text-neutral-200 leading-relaxed">{{ event.detail.help }}</p>
        <div
          v-if="event.detail.helpUrl"
          class="flex items-center gap-1"
        >
          <UIcon
            name="i-lucide-external-link"
            class="size-3 text-blue-400 shrink-0"
          />
          <a
            :href="event.detail.helpUrl"
            class="text-blue-400 hover:text-blue-300 underline underline-offset-2 truncate"
            target="_blank"
            rel="noopener noreferrer"
            >{{ event.detail.helpUrl }}</a
          >
        </div>
        <div>
          <p class="text-neutral-500 mb-1">Target selector</p>
          <p
            class="font-mono text-neutral-300 bg-neutral-900 rounded px-2 py-1 break-all text-[11px]"
          >
            {{ event.detail.targetSelector }}
          </p>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { InsightEvent, InsightCategory, InsightSeverity } from '@shared/preview/insights'
import type { ContextCard } from '@shared/contextCards'
import StackTrace from './StackTrace.vue'

const props = defineProps<{ event: InsightEvent }>()

const feedStore = useInsightsFeedStore()
const contextCardsStore = useContextCardsStore()

const categoryIconMap: Record<InsightCategory, string> = {
  error: 'i-lucide-circle-x',
  network: 'i-lucide-globe',
  console: 'i-lucide-terminal',
  a11y: 'i-lucide-accessibility'
}

const categoryIconColorMap: Record<InsightCategory, string> = {
  error: 'text-red-400',
  network: 'text-blue-400',
  console: 'text-amber-400',
  a11y: 'text-purple-400'
}

const severityColorMap: Record<InsightSeverity, 'warning' | 'error' | 'neutral'> = {
  info: 'neutral',
  warn: 'warning',
  error: 'error'
}

const categoryIcon = computed(() => categoryIconMap[props.event.category])
const iconClass = computed(() => categoryIconColorMap[props.event.category])
const severityColor = computed(() => severityColorMap[props.event.severity])

function consoleLevelColor(level: string): 'warning' | 'error' | 'info' | 'neutral' | 'secondary' {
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

function httpStatusColor(status: number): 'success' | 'warning' | 'error' | 'info' | 'neutral' {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warning'
  if (status >= 300) return 'info'
  if (status >= 200) return 'success'
  return 'neutral'
}

function a11yImpactColor(impact: string): 'warning' | 'error' | 'neutral' | 'secondary' {
  switch (impact) {
    case 'critical':
      return 'error'
    case 'serious':
      return 'warning'
    case 'moderate':
      return 'secondary'
    default:
      return 'neutral'
  }
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url)
    return u.pathname + (u.search || '')
  } catch {
    // Not a valid URL — just trim to last segment
    return url.split('/').slice(-2).join('/')
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen - 1) + '…'
}

function buildTitle(event: InsightEvent): string {
  const d = event.detail
  switch (d.category) {
    case 'network': {
      const path = (() => {
        try {
          return new URL(d.url).pathname
        } catch {
          return d.url.split('/').slice(-2).join('/')
        }
      })()
      return `${d.method} ${d.status ?? '…'} ${path}`
    }
    case 'console':
      return `console.${d.level}: ${truncate(d.args.join(' '), 50)}`
    case 'error':
      return `${d.errorType ?? 'Error'}: ${truncate(d.message, 50)}`
    case 'a11y':
      return `a11y: ${d.ruleId} (${d.impact})`
  }
}

function buildPreview(event: InsightEvent): string {
  const d = event.detail
  switch (d.category) {
    case 'network': {
      const lines = [`${d.method} ${d.url}`, `Status: ${d.status ?? '…'}`]
      if (d.durationMs !== undefined) lines.push(`Duration: ${d.durationMs}ms`)
      if (d.sizeBytes !== undefined) lines.push(`Size: ${d.sizeBytes}B`)
      return lines.join('\n')
    }
    case 'console': {
      let text = `[${d.level}] ${d.args.join(' ')}`
      if (d.stackTrace?.callFrames.length) {
        const frames = d.stackTrace.callFrames
          .map((f) => `  at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber})`)
          .join('\n')
        text += '\n' + frames
      }
      return text
    }
    case 'error': {
      let text = `${d.errorType ?? 'Error'}: ${d.message}`
      if (d.sourceUrl) {
        text += `\n  at ${d.sourceUrl}:${d.lineNumber ?? '?'}:${d.columnNumber ?? '?'}`
      }
      if (d.stackTrace?.callFrames.length) {
        const frames = d.stackTrace.callFrames
          .map((f) => `  at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber})`)
          .join('\n')
        text += '\n' + frames
      }
      return text
    }
    case 'a11y':
      return [
        `Rule: ${d.ruleId}`,
        `Impact: ${d.impact}`,
        `Help: ${d.help}`,
        `Target: ${d.targetSelector}`
      ].join('\n')
  }
}

function insightToContextCard(event: InsightEvent): ContextCard {
  return {
    id: `insight-${event.id}`,
    type: 'insight',
    title: buildTitle(event),
    summary: event.summary,
    content: event.detail,
    preview: buildPreview(event),
    source: {
      panelId: 'insights',
      metadata: { eventId: event.id, category: event.category }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

function pinToChat(): void {
  contextCardsStore.add(insightToContextCard(props.event))
}
</script>
