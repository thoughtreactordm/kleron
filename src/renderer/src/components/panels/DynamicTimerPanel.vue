<template>
  <div
    class="h-full flex flex-col items-center justify-center gap-2 p-4"
    :class="containerClass"
  >
    <template v-if="timer">
      <UIcon
        name="i-lucide-timer"
        class="text-3xl"
        :class="colorClass"
      />
      <span class="text-sm font-semibold text-white truncate max-w-full">{{ timer.name }}</span>
      <span
        class="text-4xl font-mono font-bold tabular-nums"
        :class="colorClass"
      >
        {{ countdown }}
      </span>
    </template>
    <template v-else>
      <UIcon
        name="i-lucide-timer-off"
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

const props = defineProps<{
  params: {
    api?: { id: string; title: string }
    params?: { timerId?: string }
    containerApi?: unknown
  }
}>()

const wellbeingStore = useWellbeingStore()
const settingsStore = useSettingsStore()

const timerId = computed(() => props.params?.params?.timerId ?? '')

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
  info: 'text-blue-400',
  success: 'text-green-400',
  warning: 'text-yellow-400',
  error: 'text-red-400',
  neutral: 'text-neutral-400'
}

const BORDER_MAP: Record<AlertColor, string> = {
  info: 'border-blue-500/20',
  success: 'border-green-500/20',
  warning: 'border-yellow-500/20',
  error: 'border-red-500/20',
  neutral: 'border-neutral-500/20'
}

const colorClass = computed(() => {
  if (!timer.value) return 'text-muted'
  return COLOR_MAP[timer.value.color] ?? 'text-neutral-400'
})

const containerClass = computed(() => {
  if (!timer.value) return ''
  return BORDER_MAP[timer.value.color] ?? ''
})
</script>
