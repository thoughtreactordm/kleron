<template>
  <!-- Effort + mode dropdowns exactly as ComposerControlsCluster renders them. -->
  <UDropdownMenu
    v-if="model.effort"
    :items="effortItems"
    :modal="false"
    :content="{ align: 'start' }"
  >
    <UButton
      icon="i-tabler-brain"
      :label="EFFORT_LABEL[effort]"
      trailing-icon="i-tabler-chevron-down"
      variant="ghost"
      color="neutral"
      size="xs"
      :block="stacked"
      :ui="stacked ? { base: 'justify-start' } : undefined"
      :disabled="state.streaming"
    />
  </UDropdownMenu>
  <UDropdownMenu
    :items="modeItems"
    :modal="false"
    :content="{ align: 'start' }"
  >
    <UTooltip :text="MODES[mode].hint">
      <UButton
        :icon="MODES[mode].icon"
        :label="MODES[mode].label"
        trailing-icon="i-tabler-chevron-down"
        :variant="mode === 'default' ? 'ghost' : 'soft'"
        :color="MODES[mode].color"
        size="xs"
        :block="stacked"
        :ui="stacked ? { base: 'justify-start' } : undefined"
      />
    </UTooltip>
  </UDropdownMenu>
  <div
    v-if="model.ctx"
    class="flex items-center gap-1.5 px-1"
  >
    <UIcon
      name="i-tabler-brain-circuit"
      class="size-3.5 shrink-0 text-muted"
    />
    <USlider
      v-model="state.ctx"
      :min="0"
      :max="CTX_STEPS.length - 1"
      size="xs"
      class="w-24"
    />
    <span class="text-xs whitespace-nowrap text-muted tabular-nums">{{
      ctxLabel(CTX_STEPS[state.ctx])
    }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import {
  CTX_STEPS,
  EFFORT_LABEL,
  MODES,
  ctxLabel,
  effort,
  mode,
  model,
  state,
  type Mode
} from './fixtures'

defineProps<{ stacked?: boolean }>()
const effortItems = computed<DropdownMenuItem[]>(() =>
  (model.value.effort ?? []).map((e) => ({
    label: EFFORT_LABEL[e],
    icon: effort.value === e ? 'i-tabler-check' : 'i-tabler-circle',
    onSelect: () => (effort.value = e)
  }))
)
const modeItems = computed<DropdownMenuItem[]>(() =>
  model.value.modes.map((m: Mode) => ({
    label: MODES[m].label,
    icon: MODES[m].icon,
    onSelect: () => (mode.value = m)
  }))
)
</script>
