<template>
  <div class="space-y-4">
    <UFormField
      label="Context window"
      description="Tokens the model reads at once: prompt, files and reply together."
    >
      <USelect
        :model-value="ctxValue"
        :items="ctxItems"
        value-key="value"
        class="w-64"
        @update:model-value="setCtx"
      />
    </UFormField>

    <UFormField
      v-if="facts.thinking !== false"
      label="Reasoning"
      description="Low, Medium and High are levels on models that have them (gpt-oss); elsewhere they mean On."
    >
      <USelect
        :model-value="model.think ?? INHERIT"
        :items="thinkItems"
        value-key="value"
        class="w-64"
        @update:model-value="setThink"
      />
    </UFormField>

    <UFormField
      label="Output cap"
      description="Most tokens one reply may generate, reasoning included. Empty leaves it unset."
    >
      <UInputNumber
        v-model.optional="numPredict"
        :min="16"
        :step="256"
        :placeholder="inheritLabel"
        class="w-52"
      />
    </UFormField>

    <UFormField
      label="Temperature"
      description="Sampling randomness. Model default sends nothing, so the model's own value applies."
    >
      <div class="flex items-center gap-3">
        <USelect
          :model-value="tempMode"
          :items="tempItems"
          value-key="value"
          class="w-48"
          @update:model-value="setTempMode"
        />
        <USlider
          v-if="tempMode === 'custom'"
          v-model="tempValue"
          :min="0"
          :max="2"
          :step="0.05"
          class="w-40"
        />
        <span
          v-if="tempMode === 'custom'"
          class="text-xs text-muted tabular-nums"
        >
          {{ tempValue.toFixed(2) }}
        </span>
      </div>
    </UFormField>

    <template v-if="loading">
      <UFormField
        label="GPU layers"
        :description="gpuHelp"
      >
        <UInputNumber
          v-model.optional="numGpu"
          :min="0"
          :max="facts.layerCount ?? 999"
          placeholder="Automatic"
          class="w-40"
        />
      </UFormField>

      <UFormField
        label="Keep loaded"
        description="How long Ollama keeps this model in memory after a request."
      >
        <USelect
          :model-value="model.keepAlive ?? INHERIT"
          :items="keepAliveItems"
          value-key="value"
          class="w-64"
          @update:model-value="setKeepAlive"
        />
      </UFormField>
    </template>
  </div>
</template>

<script setup lang="ts">
// OllamaRuntimeFields — one block of Ollama runtime knobs, edited against an
// options bag: a model profile's base values or one surface's overrides. An
// unset field inherits, so every control offers an "inherit" choice.
import { computed } from 'vue'
import {
  OLLAMA_CTX_STEPS,
  type OllamaRuntimeOptions,
  type OllamaThinkMode
} from '@shared/ollamaRuntime'
import { OLLAMA_KEEP_ALIVE_PRESETS } from '@shared/ollama'

const props = defineProps<{
  /** Label for an unset field, e.g. "Kleron's setting" or "Same as Model tab". */
  inheritLabel: string
  /** What Ollama reports about the model; any field may be unknown. */
  facts: { thinking?: boolean; contextLength?: number; layerCount?: number }
  /** Show the knobs that change how the model is loaded (GPU layers, keep loaded). */
  loading?: boolean
}>()

const model = defineModel<OllamaRuntimeOptions>({ required: true })

// Reka's Select rejects an empty-string value, so "inherit" is a sentinel.
const INHERIT = '__inherit'

function patch<K extends keyof OllamaRuntimeOptions>(key: K, value: OllamaRuntimeOptions[K]): void {
  const next: OllamaRuntimeOptions = { ...model.value }
  if (value === undefined) delete next[key]
  else next[key] = value
  model.value = next
}

function finite(v: number | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

const ctxItems = computed(() => {
  const max = props.facts.contextLength
  const steps: number[] = OLLAMA_CTX_STEPS.filter((n) => !max || n <= max)
  // A hand-edited value off the grid still shows, instead of a blank select.
  const current = model.value.numCtx
  if (current !== undefined && !steps.includes(current)) steps.push(current)
  return [
    { label: props.inheritLabel, value: INHERIT },
    ...steps
      .sort((a, b) => a - b)
      .map((n) => ({ label: `${Math.round(n / 1024)}K tokens`, value: String(n) }))
  ]
})

const ctxValue = computed(() =>
  model.value.numCtx === undefined ? INHERIT : String(model.value.numCtx)
)

function setCtx(v: string): void {
  patch('numCtx', v === INHERIT ? undefined : Number(v))
}

const thinkItems = computed(() => [
  { label: props.inheritLabel, value: INHERIT },
  { label: 'Off', value: 'off' },
  { label: 'On', value: 'on' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' }
])

function setThink(v: string): void {
  patch('think', v === INHERIT ? undefined : (v as OllamaThinkMode))
}

const numPredict = computed<number | undefined>({
  get: () => model.value.numPredict,
  set: (v) => patch('numPredict', finite(v))
})

const tempItems = computed(() => [
  { label: props.inheritLabel, value: INHERIT },
  { label: 'Model default', value: 'model' },
  { label: 'Custom', value: 'custom' }
])

const tempMode = computed(() => {
  const t = model.value.temperature
  if (t === undefined) return INHERIT
  return t === 'model' ? 'model' : 'custom'
})

function setTempMode(v: string): void {
  if (v === INHERIT) patch('temperature', undefined)
  else if (v === 'model') patch('temperature', 'model')
  else patch('temperature', 0.7)
}

const tempValue = computed<number>({
  get: () => (typeof model.value.temperature === 'number' ? model.value.temperature : 0.7),
  // USlider emits a single-element array; unwrap it.
  set: (v: number | number[]) => patch('temperature', Array.isArray(v) ? v[0] : v)
})

const numGpu = computed<number | undefined>({
  get: () => model.value.numGpu,
  set: (v) => patch('numGpu', finite(v))
})

const gpuHelp = computed(() =>
  props.facts.layerCount
    ? `Layers placed on the GPU, out of ${props.facts.layerCount}. Empty lets Ollama fit them.`
    : 'Layers placed on the GPU. Empty lets Ollama fit them.'
)

const keepAliveItems = computed(() => [
  { label: props.inheritLabel, value: INHERIT },
  ...OLLAMA_KEEP_ALIVE_PRESETS
])

function setKeepAlive(v: string): void {
  patch('keepAlive', v === INHERIT ? undefined : v)
}
</script>
