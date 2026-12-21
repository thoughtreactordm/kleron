<template>
  <!-- One trigger for model + effort + mode. Same base as AgentSelector's UButton,
       with the non-default effort and mode riding along as badges. -->
  <UButton
    variant="ghost"
    color="neutral"
    size="sm"
    trailing-icon="i-tabler-chevron-down"
    :ui="{ base: 'gap-1.5 shrink-0' }"
  >
    <template #leading>
      <UIcon
        :name="brandOf(model.brand).icon"
        class="size-4 shrink-0"
      />
    </template>
    <span class="truncate">{{ model.label }}</span>
    <UBadge
      v-if="!state.compact && model.effort && effort !== 'default'"
      icon="i-tabler-brain"
      :label="EFFORT_LABEL[effort]"
      color="neutral"
      variant="soft"
      size="sm"
    />
    <UBadge
      v-if="!state.compact && model.ctx"
      icon="i-tabler-brain-circuit"
      :label="ctxLabel(CTX_STEPS[state.ctx])"
      color="neutral"
      variant="soft"
      size="sm"
    />
    <UBadge
      v-if="mode !== 'default'"
      :icon="MODES[mode].icon"
      :label="state.compact ? undefined : MODES[mode].label"
      :color="MODES[mode].color"
      variant="soft"
      size="sm"
    />
  </UButton>
</template>

<script setup lang="ts">
import {
  CTX_STEPS,
  EFFORT_LABEL,
  MODES,
  brandOf,
  ctxLabel,
  effort,
  mode,
  model,
  state
} from './fixtures'
</script>
