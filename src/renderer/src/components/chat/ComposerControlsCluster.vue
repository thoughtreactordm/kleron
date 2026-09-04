<template>
  <div
    class="flex gap-1"
    :class="stacked ? 'flex-col items-stretch' : 'items-center flex-wrap'"
  >
    <UDropdownMenu
      v-if="showEffortPicker"
      :items="effortMenuItems"
      :modal="false"
      :content="{ align: 'start' }"
    >
      <UButton
        icon="i-lucide-brain"
        :label="effortLabel"
        trailing-icon="i-lucide-chevron-down"
        variant="ghost"
        color="neutral"
        size="xs"
        :block="stacked"
        :ui="stacked ? { base: 'justify-start' } : undefined"
        :disabled="props.streaming"
      />
    </UDropdownMenu>
    <UDropdownMenu
      v-if="showPermissionMode"
      :items="permissionMenuItems"
      :modal="false"
      :content="{ align: 'start' }"
    >
      <UTooltip :text="activePermissionMode.hint">
        <UButton
          :icon="activePermissionMode.icon"
          :label="activePermissionMode.label"
          trailing-icon="i-lucide-chevron-down"
          :variant="permissionMode === 'default' ? 'ghost' : 'soft'"
          :color="activePermissionMode.color"
          size="xs"
          :block="stacked"
          :ui="stacked ? { base: 'justify-start' } : undefined"
        />
      </UTooltip>
    </UDropdownMenu>
    <div
      v-if="showOllamaContextSlider"
      class="flex items-center gap-1.5 px-1"
    >
      <UIcon
        name="i-lucide-brain-cog"
        class="size-3.5 text-muted shrink-0"
      />
      <USlider
        v-model="ollamaCtxIndex"
        :min="0"
        :max="OLLAMA_CTX_STEPS.length - 1"
        :step="1"
        size="xs"
        class="w-24"
        :disabled="props.streaming"
      />
      <span class="text-xs text-muted tabular-nums whitespace-nowrap">{{ ollamaCtxLabel }}</span>
    </div>
    <UTooltip
      v-if="!embedded"
      :text="fafoTooltip"
    >
      <div
        class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
        :class="[
          composerFafo
            ? 'bg-error/15 ring-error/50 shadow-sm shadow-error/30 brightness-125'
            : 'ring-transparent',
          stacked ? 'justify-between' : ''
        ]"
      >
        <UIcon
          name="i-lucide-bomb"
          class="size-3.5 transition-colors"
          :class="composerFafo ? 'text-error' : 'text-muted'"
        />
        <span
          class="text-xs leading-none select-none transition-colors"
          :class="composerFafo ? 'text-error font-semibold' : 'text-muted'"
          >FAFO</span
        >
        <USwitch
          v-model="composerFafo"
          color="error"
          size="xs"
          :disabled="props.streaming"
          aria-label="Toggle FAFO mode"
        />
      </div>
    </UTooltip>
    <UTooltip
      v-if="!embedded"
      :text="freshModeTooltip"
    >
      <div
        class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
        :class="[
          composerFresh
            ? 'bg-primary/15 ring-primary/50 shadow-sm shadow-primary/30 brightness-125'
            : 'ring-transparent',
          stacked ? 'justify-between' : ''
        ]"
      >
        <UIcon
          name="i-lucide-sparkles"
          class="size-3.5 transition-colors"
          :class="composerFresh ? 'text-primary' : 'text-muted'"
        />
        <span
          class="text-xs leading-none select-none transition-colors"
          :class="composerFresh ? 'text-primary font-semibold' : 'text-muted'"
          >Fresh</span
        >
        <USwitch
          v-model="composerFresh"
          size="xs"
          :disabled="props.streaming"
          aria-label="Toggle Fresh Mode"
        />
      </div>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { adapterOf } from '@renderer/composables/useAgentConfig'
import { isHttpAgenticBrand } from '@shared/adapters'
import type { EffortLevel } from '../../types'
import type { DropdownMenuItem } from '@nuxt/ui'

const props = defineProps<{
  /** The conversation this cluster drives — scopes every selection to its thread. */
  conversationId?: string | null
  /** Whether this panel's conversation is currently streaming. */
  streaming?: boolean
  /** Welcome-embed chat hides the FAFO/Fresh toggles. */
  embedded?: boolean
  /** Stacked layout for the overflow popover; inline for the wide bar. */
  stacked?: boolean
}>()

const chatStore = useChatStore()
const settingsStore = useSettingsStore()

const convId = computed(() => props.conversationId ?? null)
const composerAgent = computed(() => chatStore.agentConfigFor(convId.value))
const composerEffort = computed(() => chatStore.effortFor(convId.value))
const composerFafo = computed<boolean>({
  get: () => chatStore.fafoFor(convId.value),
  set: (v) => chatStore.setFafoFor(convId.value, v)
})
const composerFresh = computed<boolean>({
  get: () => chatStore.freshFor(convId.value),
  set: (v) => chatStore.setFreshFor(convId.value, v)
})

const fafoTooltip = computed(() =>
  composerFafo.value
    ? 'FAFO ON — agent will run on your current branch with no worktree.'
    : 'FAFO — run without a worktree on the current branch.'
)

const freshModeTooltip = computed(() =>
  composerFresh.value
    ? 'Fresh Mode ON — every send starts a new conversation.'
    : 'Fresh Mode — start a new conversation with every send.'
)

// ── Effort picker ────────────────────────────────────────────────────────

const EFFORT_OPTIONS: { value: EffortLevel | null; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'ultracode', label: 'Ultracode' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'None' }
]

const showEffortPicker = computed(() => composerAgent.value?.supportsEffort)

const effortLabel = computed(
  () => EFFORT_OPTIONS.find((o) => o.value === composerEffort.value)?.label ?? 'Default'
)

const effortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const brand = composerAgent.value?.brand
  const validEfforts = composerAgent.value?.validEfforts
  const options = validEfforts
    ? EFFORT_OPTIONS.filter((o) => o.value === null || validEfforts.includes(o.value))
    : brand === 'claude'
      ? EFFORT_OPTIONS.filter((o) => o.value !== 'none')
      : EFFORT_OPTIONS.filter(
          (o) => o.value !== 'max' && o.value !== 'ultracode' && o.value !== 'none'
        )
  return [
    options.map((opt) => ({
      label: opt.label,
      icon: composerEffort.value === opt.value ? 'i-lucide-check' : 'i-lucide-circle',
      onSelect: () => {
        chatStore.setComposerEffort(convId.value, opt.value)
      }
    }))
  ]
})

// ── Permission mode (stream-pipeline agents) ─────────────────────────────
type PermissionMode = 'default' | 'auto' | 'plan'

const PERMISSION_MODES: {
  value: PermissionMode
  label: string
  icon: string
  color: 'neutral' | 'primary' | 'warning'
  hint: string
}[] = [
  {
    value: 'default',
    label: 'Default',
    icon: 'i-lucide-shield-check',
    color: 'neutral',
    hint: 'Default — ask before each file edit, command, or tool use.'
  },
  {
    value: 'auto',
    label: 'Auto',
    icon: 'i-lucide-zap',
    color: 'primary',
    hint: 'Auto — let the agent run tools without prompting (questions still surface).'
  },
  {
    value: 'plan',
    label: 'Plan',
    icon: 'i-lucide-clipboard-list',
    color: 'warning',
    hint: 'Plan — the agent researches and presents a plan for approval before executing.'
  }
]

const selectedAdapter = computed(() => {
  const agent = composerAgent.value
  return agent ? adapterOf(agent) : undefined
})

const onStreamPipeline = computed(() => {
  const agent = composerAgent.value
  if (!agent) return false
  if (agent.supportsStreamInput && (settingsStore.get('chat.claudeStreamInput') as boolean)) {
    return true
  }
  if (isHttpAgenticBrand(agent.brand)) return true
  return (
    selectedAdapter.value?.capabilities.multiTurn === 'resume-exec' &&
    (settingsStore.get('chat.codexMultiTurn') as boolean)
  )
})

const permissionAdapter = computed(() => selectedAdapter.value)

const ollama = useOllamaModels()

const selectedOllamaModel = computed(() =>
  composerAgent.value?.brand === 'ollama' ? (composerAgent.value.model ?? null) : null
)

watch(
  selectedOllamaModel,
  (model) => {
    if (model) void ollama.ensureToolSupport(model)
  },
  { immediate: true }
)

const httpAgenticSupportsPlan = computed(() => {
  const agent = composerAgent.value
  if (!agent || !isHttpAgenticBrand(agent.brand)) return false
  if (agent.brand === 'ollama') {
    return !!agent.model && ollama.supportsTools(agent.model)
  }
  return agent.supportsToolUse === true
})

const availablePermissionModes = computed(() => {
  const allowed = [...(permissionAdapter.value?.capabilities.permissionModes ?? [])]
  if (httpAgenticSupportsPlan.value && !allowed.includes('plan')) allowed.push('plan')
  return PERMISSION_MODES.filter((m) => allowed.includes(m.value))
})

const showPermissionMode = computed(
  () => onStreamPipeline.value && availablePermissionModes.value.length > 0
)

const permissionMode = computed(() => chatStore.permissionModeFor(convId.value))

const activePermissionMode = computed(() => {
  const current = PERMISSION_MODES.find((m) => m.value === permissionMode.value)
  if (current && availablePermissionModes.value.some((m) => m.value === current.value)) {
    return current
  }
  return availablePermissionModes.value[0] ?? PERMISSION_MODES[0]
})

const permissionMenuItems = computed<DropdownMenuItem[][]>(() => [
  availablePermissionModes.value.map((m) => ({
    label: m.label,
    icon: permissionMode.value === m.value ? 'i-lucide-check' : m.icon,
    onSelect: () => {
      chatStore.setPermissionModeFor(convId.value, m.value)
    }
  }))
])

// ── Ollama context-window slider ─────────────────────────────────────────

const OLLAMA_CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072]

const showOllamaContextSlider = computed(() => composerAgent.value?.brand === 'ollama')

const ollamaCtxIndex = computed({
  get: () => {
    const ctx = settingsStore.get('ollama.numCtx') as number
    const idx = OLLAMA_CTX_STEPS.indexOf(ctx)
    return idx >= 0 ? idx : 2
  },
  set: (idx: number) => {
    settingsStore.set('ollama.numCtx', OLLAMA_CTX_STEPS[idx] ?? 8192)
  }
})

const ollamaCtxLabel = computed(() => {
  const val = OLLAMA_CTX_STEPS[ollamaCtxIndex.value] ?? 8192
  return val >= 1024 ? `${val / 1024}k` : String(val)
})

/** Whether any secondary control is visible — lets the bar hide an empty popover. */
const hasControls = computed(
  () =>
    showEffortPicker.value ||
    showPermissionMode.value ||
    showOllamaContextSlider.value ||
    !props.embedded
)

defineExpose({ hasControls })
</script>
