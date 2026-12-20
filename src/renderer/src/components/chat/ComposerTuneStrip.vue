<template>
  <!-- Effort / context / mode, pinned under the model list in the composer's
       picker (WS10-19). The model list and effort/context lock while a turn
       streams; mode stays live. -->
  <div class="flex flex-col gap-2">
    <div
      v-if="tuning.showEffort.value"
      class="flex items-center gap-2"
    >
      <span class="flex w-16 shrink-0 items-center gap-1 text-xs text-dimmed">
        <UIcon
          name="i-tabler-brain"
          class="size-3.5"
        />Effort
      </span>
      <UTabs
        v-model="effortValue"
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
    </div>
    <!-- Local models: the context window takes effort's place (ollama.numCtx). -->
    <div
      v-if="tuning.showContext.value"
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
            v-model="tuning.ctxIndex.value"
            aria-label="Context window"
            :min="0"
            :max="OLLAMA_CTX_STEPS.length - 1"
            :step="1"
            size="sm"
            :disabled="streaming"
            :tooltip="{ text: `${tuning.ctxValueLabel.value} tokens` }"
          />
          <!-- Labels sit on the stops, which are inset by half the thumb. -->
          <div class="relative mx-2 h-2.5 type-micro leading-none text-dimmed tabular-nums">
            <span
              v-for="(v, i) in OLLAMA_CTX_STEPS"
              :key="v"
              class="absolute -translate-x-1/2"
              :style="{ left: `${(i / (OLLAMA_CTX_STEPS.length - 1)) * 100}%` }"
              :class="i === tuning.ctxIndex.value ? 'font-semibold text-highlighted' : ''"
              >{{ ctxLabel(v) }}</span
            >
          </div>
        </div>
      </div>
      <p class="ps-[4.5rem] text-xs text-dimmed">
        {{ tuning.ctxValueLabel.value }} tokens. Ollama reloads the model when this changes, and
        larger windows use more memory.
      </p>
    </div>
    <template v-if="tuning.showMode.value">
      <div class="flex items-center gap-2">
        <span class="flex w-16 shrink-0 items-center gap-1 text-xs text-dimmed">
          <UIcon
            name="i-tabler-shield"
            class="size-3.5"
          />Mode
        </span>
        <UTabs
          v-model="modeValue"
          :items="modeItems"
          :content="false"
          variant="pill"
          :color="tuning.activeMode.value.color"
          size="xs"
          class="min-w-0 flex-1"
          :ui="{ list: 'w-full', trigger: 'flex-1' }"
        />
      </div>
      <p class="ps-[4.5rem] text-xs text-dimmed">{{ tuning.activeMode.value.hint }}</p>
    </template>
    <p
      v-if="!tuning.hasTuning.value"
      class="text-xs text-dimmed"
    >
      No effort or mode controls for this provider.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import {
  OLLAMA_CTX_STEPS,
  ctxLabel,
  useComposerTuning,
  type PermissionMode
} from '@renderer/composables/useComposerTuning'
import type { AgentConfig, EffortLevel } from '@renderer/types'

const props = defineProps<{
  conversationId?: string | null
  streaming?: boolean
  /** Previewed brand/model in the picker (overrides the committed agent while browsing). */
  previewAgent?: AgentConfig | null
}>()

const tuning = useComposerTuning(
  toRef(() => props.conversationId ?? null),
  toRef(() => props.previewAgent)
)

// UTabs values can't be null, so Default (null) rides as 'default'.
const DEFAULT_EFFORT = 'default'

const effortItems = computed<TabsItem[]>(() =>
  tuning.effortOptions.value.map((o) => ({
    value: o.value ?? DEFAULT_EFFORT,
    label: o.label,
    disabled: props.streaming
  }))
)
const effortValue = computed<string>({
  get: () => tuning.sentEffort.value ?? DEFAULT_EFFORT,
  set: (v) => {
    if (props.streaming) return
    tuning.setEffort(v === DEFAULT_EFFORT ? null : (v as EffortLevel))
  }
})

// Unsupported modes stay listed but disabled, so it's clear why they're off.
const modeItems = computed<TabsItem[]>(() =>
  tuning.listedModes.value.map((m) => ({
    value: m.value,
    label: m.label,
    icon: m.icon,
    disabled: !tuning.availableModes.value.some((a) => a.value === m.value)
  }))
)
const modeValue = computed<string>({
  get: () => tuning.activeMode.value.value,
  set: (v) => tuning.setMode(v as PermissionMode)
})
</script>
