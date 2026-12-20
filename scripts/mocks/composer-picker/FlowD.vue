<template>
  <!-- D · Split chip: one UFieldGroup, each segment opens its own popover. -->
  <UFieldGroup
    size="sm"
    class="shrink-0"
  >
    <UPopover
      v-model:open="modelOpen"
      :modal="false"
      :content="{ align: 'start', sideOffset: 4 }"
      :ui="{ content: 'w-[min(34rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
    >
      <UButton
        color="neutral"
        variant="outline"
        :disabled="state.streaming"
        :ui="{ base: 'shrink-0' }"
      >
        <template #leading>
          <UIcon
            :name="brandOf(model.brand).icon"
            class="size-4 shrink-0"
          />
        </template>
        <span class="truncate">{{ model.label }}</span>
      </UButton>
      <template #content>
        <div class="flex h-[min(25rem,var(--reka-popover-content-available-height,25rem))]">
          <ModelList @picked="modelOpen = false" />
        </div>
      </template>
    </UPopover>
    <UPopover
      v-model:open="tuneOpen"
      :modal="false"
      :content="{ align: 'start', sideOffset: 4 }"
      :ui="{ content: 'w-[min(28rem,calc(100vw-2rem))] p-3' }"
    >
      <UButton
        v-if="model.effort || model.ctx"
        color="neutral"
        variant="outline"
        :icon="model.effort ? 'i-tabler-brain' : 'i-tabler-brain-circuit'"
        :label="
          model.effort
            ? state.compact
              ? undefined
              : EFFORT_LABEL[effort]
            : ctxLabel(CTX_STEPS[state.ctx])
        "
      />
      <template #content>
        <TuneStrip />
      </template>
    </UPopover>
    <UPopover
      v-model:open="modeOpen"
      :modal="false"
      :content="{ align: 'start', sideOffset: 4 }"
      :ui="{ content: 'w-[min(28rem,calc(100vw-2rem))] p-3' }"
    >
      <UButton
        :color="MODES[mode].color"
        :variant="mode === 'default' ? 'outline' : 'soft'"
        :icon="MODES[mode].icon"
        :label="state.compact ? undefined : MODES[mode].label"
      />
      <template #content>
        <TuneStrip />
      </template>
    </UPopover>
  </UFieldGroup>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import ModelList from './ModelList.vue'
import TuneStrip from './TuneStrip.vue'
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

const tuneOpen = defineModel<boolean>('open', { default: false })
const modelOpen = ref(false)
const modeOpen = ref(false)
</script>
