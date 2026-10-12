<template>
  <div class="flex flex-col gap-0.5">
    <div
      v-for="change in changes"
      :key="change.key"
      class="flex items-center gap-1.5 px-1 py-0.5"
    >
      <UIcon
        name="i-lucide-settings-2"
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
        name="i-lucide-arrow-right"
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
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'settings' }>
}>()

function formatValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'string') return value || '(empty)'
  return JSON.stringify(value) ?? String(value)
}

const changes = computed(() =>
  props.spec.changes.map(({ key, value }) => ({
    key,
    label: SETTINGS_METADATA.find((m) => m.key === key)?.label ?? key,
    value: formatValue(value)
  }))
)
</script>
