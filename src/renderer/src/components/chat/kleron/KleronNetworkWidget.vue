<template>
  <div class="flex flex-col gap-1">
    <p
      v-if="!spec.running"
      class="type-supporting flex items-center gap-1.5 px-1 text-dimmed"
    >
      <UIcon
        name="i-tabler-device-desktop-off"
        class="size-3.5 shrink-0"
      />
      {{ spec.note ?? 'No live preview is running.' }}
    </p>

    <template v-else>
      <div class="flex flex-wrap items-center gap-1.5 px-1">
        <UBadge
          v-if="spec.failed"
          :label="`${spec.failed} failed`"
          icon="i-tabler-circle-x"
          color="error"
          variant="subtle"
          size="sm"
        />
        <span class="type-supporting text-dimmed tabular-nums">
          {{ spec.total }} {{ spec.total === 1 ? 'request' : 'requests' }}
          <template v-if="!spec.rows.length">· none failed</template>
          <template v-if="spec.dropped">· {{ spec.dropped }} dropped</template>
        </span>
      </div>

      <ul
        v-if="visible.length"
        class="flex flex-col gap-px"
      >
        <li
          v-for="(row, i) in visible"
          :key="i"
          class="flex items-center gap-1.5 rounded-sm px-1 py-0.5 font-mono text-xs"
          :class="TONES[row.tone].row"
        >
          <span class="w-11 shrink-0 text-dimmed">{{ row.method }}</span>
          <UBadge
            :label="row.statusLabel"
            :color="TONES[row.tone].badge"
            variant="subtle"
            size="sm"
            class="max-w-40 shrink-0 tabular-nums"
            :title="row.failureText"
          />
          <span
            class="min-w-0 flex-1 truncate"
            :title="row.url"
          >
            <span class="text-dimmed">{{ row.host }}</span><span :class="TONES[row.tone].text">{{
              row.path
            }}</span>
          </span>
          <span
            v-if="row.durationMs !== undefined"
            class="shrink-0 text-dimmed tabular-nums"
          >
            {{ formatDuration(row.durationMs) }}
          </span>
        </li>
      </ul>

      <KleronListFooter
        v-model:expanded="expanded"
        :hidden-count="hiddenCount"
        :clipped="spec.clipped"
        noun="requests"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * `preview_network` result: failed/total counts and the requests, failures
 * first. A 4xx reads as a warning, a 5xx or a transport failure as an error.
 */
import { computed, ref } from 'vue'
import { isFailedRequest, type NetworkRow, type WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronListFooter from './KleronListFooter.vue'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'network' }>
}>()

const PREVIEW_ROWS = 5

type Tone = 'error' | 'warning' | 'ok'

const TONES: Record<Tone, { badge: 'error' | 'warning' | 'neutral'; text: string; row: string }> = {
  error: { badge: 'error', text: 'text-error', row: 'bg-error/8' },
  warning: { badge: 'warning', text: 'text-warning', row: 'bg-warning/8' },
  ok: { badge: 'neutral', text: 'text-default', row: '' }
}

function toneOf(row: NetworkRow): Tone {
  if (!isFailedRequest(row)) return 'ok'
  const status = row.status ?? 0
  return status >= 400 && status < 500 && !row.failed ? 'warning' : 'error'
}

/** `https://host` and `/path?query`, so the path can carry the tone. */
function splitUrl(url: string): { host: string; path: string } {
  try {
    const u = new URL(url)
    return u.protocol.startsWith('http')
      ? { host: `${u.protocol}//${u.host}`, path: `${u.pathname}${u.search}` }
      : { host: '', path: url }
  } catch {
    return { host: '', path: url }
  }
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`
}

const expanded = ref(false)

const rows = computed(() =>
  props.spec.rows.map((row) => ({
    ...row,
    ...splitUrl(row.url),
    tone: toneOf(row),
    // A transport failure has no status; its failure text names the cause.
    statusLabel:
      row.status !== undefined && row.status > 0
        ? String(row.status)
        : (row.failureText?.replace(/^net::/, '') ?? (row.failed ? 'failed' : 'pending'))
  }))
)

const visible = computed(() => (expanded.value ? rows.value : rows.value.slice(0, PREVIEW_ROWS)))

const hiddenCount = computed(() => rows.value.length - visible.value.length)
</script>
