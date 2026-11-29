<template>
  <!-- B · Side pane: picker on the left, the selected model's settings on the right. -->
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: 'start', sideOffset: 4 }"
    :ui="{ content: 'w-[min(46rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
  >
    <UnifiedTrigger />
    <template #content>
      <div class="flex h-[min(30rem,var(--reka-popover-content-available-height,30rem))]">
        <ModelList class="min-w-0 flex-1">
          <template #footer>
            <div
              class="flex items-center justify-between gap-2 px-1 text-[11px] leading-none text-dimmed"
            >
              <span>Picking a model keeps this open</span>
              <span class="flex items-center gap-1"><UKbd value="enter" /><span>done</span></span>
            </div>
          </template>
        </ModelList>
        <div
          class="flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-s border-default bg-elevated/40 p-3"
        >
          <section>
            <h4 class="mb-1.5 text-xs font-medium text-dimmed">Mode</h4>
            <URadioGroup
              v-model="mode"
              :items="modeItems"
              variant="card"
              size="xs"
              :color="MODES[mode].color"
              :ui="{ fieldset: 'gap-1' }"
            />
          </section>
          <section v-if="model.ctx">
            <h4 class="mb-1.5 flex justify-between text-xs font-medium text-dimmed">
              Context window
              <span class="tabular-nums text-muted">{{ ctxLabel(CTX_STEPS[state.ctx]) }}</span>
            </h4>
            <USlider
              v-model="state.ctx"
              :min="0"
              :max="CTX_STEPS.length - 1"
              size="sm"
              :disabled="state.streaming"
            />
            <!-- Labels sit on the stops, which are inset by half the thumb. -->
            <div
              class="relative mx-2 mt-1.5 h-2.5 text-[10px] leading-none text-dimmed tabular-nums"
            >
              <span
                v-for="(v, i) in CTX_STEPS"
                :key="v"
                class="absolute -translate-x-1/2"
                :style="{ left: `${(i / (CTX_STEPS.length - 1)) * 100}%` }"
                :class="i === state.ctx ? 'font-semibold text-highlighted' : ''"
                >{{ ctxLabel(v) }}</span
              >
            </div>
            <p class="mt-2 text-xs text-dimmed">
              Ollama reloads the model when this changes, and larger windows use more memory.
            </p>
          </section>
          <section v-if="!model.ctx">
            <h4 class="mb-1.5 flex items-center justify-between text-xs font-medium text-dimmed">
              Effort
              <UIcon
                v-if="state.streaming"
                name="i-lucide-lock"
                class="size-3.5 text-warning"
              />
            </h4>
            <URadioGroup
              v-if="model.effort"
              v-model="effort"
              :items="effortItems"
              size="xs"
              :disabled="state.streaming"
              :ui="{ fieldset: 'gap-1.5' }"
            />
            <p
              v-else
              class="text-xs text-dimmed italic"
            >
              {{ model.label }} has no reasoning effort.
            </p>
          </section>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { RadioGroupItem } from '@nuxt/ui'
import ModelList from './ModelList.vue'
import UnifiedTrigger from './UnifiedTrigger.vue'
import {
  CTX_STEPS,
  EFFORT_HINT,
  EFFORT_LABEL,
  MODES,
  ctxLabel,
  effort,
  mode,
  model,
  state,
  type Mode
} from './fixtures'

const open = defineModel<boolean>('open', { default: false })
const modeItems = computed<RadioGroupItem[]>(() =>
  (Object.keys(MODES) as Mode[]).map((m) => ({
    value: m,
    label: MODES[m].label,
    description: model.value.modes.includes(m)
      ? MODES[m].hint
      : `Not available for ${model.value.label}`,
    disabled: !model.value.modes.includes(m)
  }))
)
const effortItems = computed<RadioGroupItem[]>(() =>
  [...(model.value.effort ?? [])].reverse().map((e) => ({
    value: e,
    label: EFFORT_LABEL[e],
    description: EFFORT_HINT[e]
  }))
)
</script>
