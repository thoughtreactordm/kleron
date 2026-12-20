<template>
  <div class="flex flex-col gap-0.5">
    <div
      v-for="change in changes"
      :key="change.key"
      class="flex items-center gap-1.5 px-1 py-0.5"
    >
      <UIcon
        name="i-tabler-settings-2"
        class="size-3.5 shrink-0 text-muted"
      />
      <span class="type-item-title min-w-0 truncate text-default">{{ change.label }}</span>
      <span
        v-if="change.label !== change.key"
        class="min-w-0 shrink truncate font-mono text-xs text-dimmed"
      >
        {{ change.key }}
      </span>
      <UIcon
        name="i-tabler-arrow-right"
        class="ml-auto size-3.5 shrink-0 text-dimmed"
      />
      <UBadge
        :label="change.value"
        color="neutral"
        variant="subtle"
        size="sm"
        class="max-w-48 shrink-0 truncate font-mono"
      />
    </div>
    <p
      v-if="spec.note"
      class="type-supporting px-1 text-dimmed"
    >
      {{ spec.note }}
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * `change_settings` result: each applied key → value, under the label the
 * Settings panel uses for it.
 */
import { computed } from 'vue'
import { SETTINGS_METADATA } from '@shared/settings'
import { utf8ByteLength } from '@shared/theme'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'settings' }>
}>()

function formatValue(key: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (key === 'theme.customCss' && typeof value === 'string') {
    if (!value) return '(empty)'
    const lines = value.split(/\r?\n/).length
    const bytes = utf8ByteLength(value)
    const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
    return `${lines} ${lines === 1 ? 'line' : 'lines'} (${size})`
  }
  if (
    key === 'theme.overrides' &&
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  ) {
    const count = Object.keys(value).length
    if (count === 0) return '(cleared)'
    return `${count} ${count === 1 ? 'token' : 'tokens'}`
  }
  if (typeof value === 'string') return value || '(empty)'
  return JSON.stringify(value) ?? String(value)
}

const changes = computed(() =>
  props.spec.changes.map(({ key, value }) => ({
    key,
    label: SETTINGS_METADATA.find((m) => m.key === key)?.label ?? key,
    value: formatValue(key, value)
  }))
)
</script>
