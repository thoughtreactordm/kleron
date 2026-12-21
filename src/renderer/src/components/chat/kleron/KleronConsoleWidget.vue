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
          v-if="spec.errors"
          :label="`${spec.errors} ${spec.errors === 1 ? 'error' : 'errors'}`"
          icon="i-tabler-circle-x"
          color="error"
          variant="subtle"
          size="sm"
        />
        <UBadge
          v-if="spec.warnings"
          :label="`${spec.warnings} ${spec.warnings === 1 ? 'warning' : 'warnings'}`"
          icon="i-tabler-alert-triangle"
          color="warning"
          variant="subtle"
          size="sm"
        />
        <span class="type-supporting text-dimmed tabular-nums">
          {{
            spec.total
              ? `${spec.total} ${spec.total === 1 ? 'line' : 'lines'}`
              : 'No console output'
          }}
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
          class="flex items-start gap-1.5 rounded-sm px-1 py-0.5"
          :class="LEVELS[row.level].row"
        >
          <UIcon
            :name="LEVELS[row.level].icon"
            class="mt-px size-3.5 shrink-0"
            :class="LEVELS[row.level].tone"
          />
          <span
            class="min-w-0 flex-1 font-mono text-xs break-words line-clamp-2"
            :class="LEVELS[row.level].text"
            :title="row.text"
          >
            {{ row.text }}
          </span>
          <span
            v-if="row.source"
            class="max-w-40 shrink-0 truncate font-mono text-xs text-dimmed"
            :title="row.source"
          >
            {{ sourceLabel(row.source, row.line) }}
          </span>
        </li>
      </ul>

      <KleronListFooter
        v-model:expanded="expanded"
        :hidden-count="hiddenCount"
        :clipped="spec.clipped"
        noun="lines"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * `preview_console` result: error/warning counts and the log lines, problems
 * first and tinted by level. The first few show; the rest are one click away.
 */
import { computed, ref } from 'vue'
import type { ConsoleLevel, WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronListFooter from './KleronListFooter.vue'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'console' }>
}>()

const PREVIEW_ROWS = 5

/** Icon, icon colour, text colour and row tint per level. */
const LEVELS: Record<ConsoleLevel, { icon: string; tone: string; text: string; row: string }> = {
  error: {
    icon: 'i-tabler-circle-x',
    tone: 'text-error',
    text: 'text-error',
    row: 'bg-error/8'
  },
  warn: {
    icon: 'i-tabler-alert-triangle',
    tone: 'text-warning',
    text: 'text-warning',
    row: 'bg-warning/8'
  },
  info: { icon: 'i-tabler-info-circle', tone: 'text-info', text: 'text-default', row: '' },
  log: {
    icon: 'i-tabler-chevron-right',
    tone: 'text-dimmed',
    text: 'text-default',
    row: ''
  },
  debug: { icon: 'i-tabler-bug', tone: 'text-dimmed', text: 'text-muted', row: '' }
}

const expanded = ref(false)

const visible = computed(() =>
  expanded.value ? props.spec.rows : props.spec.rows.slice(0, PREVIEW_ROWS)
)

const hiddenCount = computed(() => props.spec.rows.length - visible.value.length)

/** `main.ts:12` from a script URL; query and hash dropped. */
function sourceLabel(source: string, line?: number): string {
  const file = source.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? source
  return line !== undefined ? `${file}:${line}` : file
}
</script>
