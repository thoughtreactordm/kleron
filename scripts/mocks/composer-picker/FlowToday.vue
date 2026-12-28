<template>
  <!-- Today's bar, for comparison: AgentSelector + ComposerControlsCluster
       (collapsing into the sliders popover below 400px). -->
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: 'start', sideOffset: 4 }"
    :ui="{ content: 'w-[min(34rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
  >
    <UButton
      :label="model.label"
      trailing-icon="i-tabler-chevron-down"
      variant="ghost"
      color="neutral"
      size="sm"
      :disabled="state.streaming"
    >
      <template #leading>
        <UIcon
          :name="brandOf(model.brand).icon"
          class="size-4"
        />
      </template>
    </UButton>
    <template #content>
      <div class="flex h-[min(25rem,var(--reka-popover-content-available-height,25rem))]">
        <ModelList @picked="open = false" />
      </div>
    </template>
  </UPopover>
  <template v-if="!state.compact">
    <TodayTuneButtons />
    <RestControls />
  </template>
  <UPopover
    v-else
    :content="{ align: 'start' }"
  >
    <UButton
      icon="i-tabler-adjustments-horizontal"
      variant="ghost"
      color="neutral"
      size="xs"
      aria-label="More composer options"
    />
    <template #content>
      <div class="flex w-56 flex-col gap-1 p-2">
        <TodayTuneButtons stacked />
        <RestControls stacked />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import ModelList from './ModelList.vue'
import RestControls from './RestControls.vue'
import TodayTuneButtons from './TodayTuneButtons.vue'
import { brandOf, model, state } from './fixtures'
const open = defineModel<boolean>('open', { default: false })
</script>
