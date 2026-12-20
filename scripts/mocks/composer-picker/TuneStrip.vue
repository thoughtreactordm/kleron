<template>
  <!-- Effort / context / mode as pill tabs — the segmented control Nuxt UI ships. -->
  <div class="flex flex-col gap-2">
    <div
      v-if="!model.ctx"
      class="flex items-center gap-2"
    >
      <span class="flex w-16 shrink-0 items-center gap-1 text-xs text-dimmed">
        <UIcon
          name="i-tabler-brain"
          class="size-3.5"
        />Effort
      </span>
      <UTabs
        v-if="model.effort"
        v-model="effort"
        :items="effortItems"
        :content="false"
        variant="pill"
        color="neutral"
        size="xs"
        class="min-w-0 flex-1"
        :ui="{
          list: 'w-full overflow-x-auto',
          trigger: 'flex-auto px-1.5',
          label: 'overflow-visible'
        }"
      />
      <span
        v-else
        class="flex-1 text-xs text-dimmed italic"
        >{{ model.label }} has no reasoning effort</span
      >
    </div>
    <!-- Local models: the context window takes effort's place (ollama.numCtx). -->
    <div
      v-if="model.ctx"
      class="flex flex-col gap-1"
    >
      <div class="flex items-center gap-2">
        <span class="flex w-16 shrink-0 items-center gap-1 text-xs text-dimmed">
          <UIcon
            name="i-tabler-brain-circuit"
            class="size-3.5"
          />Context
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <USlider
            v-model="state.ctx"
            :min="0"
            :max="CTX_STEPS.length - 1"
            :step="1"
            size="sm"
            :disabled="state.streaming"
            :tooltip="{ text: `${ctxLabel(CTX_STEPS[state.ctx])} tokens` }"
          />
          <!-- Labels sit on the stops, which are inset by half the thumb. -->
          <div class="relative mx-2 h-2.5 text-[10px] leading-none text-dimmed tabular-nums">
            <span
              v-for="(v, i) in CTX_STEPS"
              :key="v"
              class="absolute -translate-x-1/2"
              :style="{ left: `${(i / (CTX_STEPS.length - 1)) * 100}%` }"
              :class="i === state.ctx ? 'font-semibold text-highlighted' : ''"
              >{{ ctxLabel(v) }}</span
            >
          </div>
        </div>
      </div>
      <p class="ps-[4.5rem] text-xs text-dimmed">
        {{ ctxLabel(CTX_STEPS[state.ctx]) }} tokens. Ollama reloads the model when this changes, and
        larger windows use more memory.
      </p>
    </div>
    <div class="flex items-center gap-2">
      <span class="flex w-16 shrink-0 items-center gap-1 text-xs text-dimmed">
        <UIcon
          name="i-tabler-shield"
          class="size-3.5"
        />Mode
      </span>
      <UTabs
        v-model="mode"
        :items="modeItems"
        :content="false"
        variant="pill"
        :color="MODES[mode].color"
        size="xs"
        class="min-w-0 flex-1"
        :ui="{ list: 'w-full', trigger: 'flex-1' }"
      />
    </div>
    <p class="ps-[4.5rem] text-xs text-dimmed">{{ MODES[mode].hint }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TabsItem } from '@nuxt/ui'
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

const props = defineProps<{ narrow?: boolean }>()

const effortItems = computed<TabsItem[]>(() =>
  (model.value.effort ?? [])
    .filter((e) => !props.narrow || e !== 'none')
    .map((e) => ({
      value: e,
      label: props.narrow && e === 'ultracode' ? 'Ultra' : EFFORT_LABEL[e],
      disabled: state.streaming,
      title: EFFORT_HINT[e]
    }))
)
const modeItems = computed<TabsItem[]>(() =>
  (Object.keys(MODES) as Mode[]).map((m) => ({
    value: m,
    label: MODES[m].label,
    icon: MODES[m].icon,
    disabled: !model.value.modes.includes(m)
  }))
)
</script>
