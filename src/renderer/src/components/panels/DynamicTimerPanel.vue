<template>
  <div
    class="h-full flex flex-col items-center justify-center gap-2 p-4"
    :class="containerClass"
  >
    <template v-if="timer">
      <UIcon
        name="i-tabler-stopwatch"
        class="text-3xl"
        :class="colorClass"
      />
      <span class="type-panel-title text-highlighted truncate max-w-full">{{ timer.name }}</span>
      <span
        class="type-display text-4xl tabular-nums"
        :class="colorClass"
      >
        {{ countdown }}
      </span>
    </template>
    <template v-else>
      <UIcon
        name="i-tabler-clock-off"
        class="text-3xl text-muted"
      />
      <span class="text-sm text-muted">Timer not found</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { useSettingsStore } from '@renderer/stores/settings'
import type { DynamicTimerConfig, AlertColor } from '@shared/wellbeing'
import { parsePanelId } from '@shared/panelId'

const props = defineProps<{
  params: {
    api?: { id: string; title: string }
    params?: { timerId?: string }
    containerApi?: unknown
  }
}>()

const wellbeingStore = useWellbeingStore()
const settingsStore = useSettingsStore()

const timerId = computed(
  () =>
    props.params?.params?.timerId ??
    (props.params?.api ? parsePanelId(props.params.api.id).timerId : undefined) ??
    ''
)

const timer = computed<DynamicTimerConfig | null>(() => {
  if (!timerId.value) return null
  const timers = settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
  return timers[timerId.value] ?? null
})

const seconds = computed(() => wellbeingStore.activeTimerTicks[timerId.value] ?? 0)

const countdown = computed(() => {
  const m = Math.floor(seconds.value / 60)
  const s = seconds.value % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})

const COLOR_MAP: Record<AlertColor, string> = {
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  neutral: 'text-muted'
}

const BORDER_MAP: Record<AlertColor, string> = {
  info: 'border-info/20',
  success: 'border-success/20',
  warning: 'border-warning/20',
  error: 'border-error/20',
  neutral: 'border-default'
}

const colorClass = computed(() => {
  if (!timer.value) return 'text-muted'
  return COLOR_MAP[timer.value.color] ?? 'text-muted'
})

const containerClass = computed(() => {
  if (!timer.value) return ''
  return BORDER_MAP[timer.value.color] ?? ''
})
</script>
