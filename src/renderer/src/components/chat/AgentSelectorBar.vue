<template>
  <div class="flex w-full items-center justify-between">
    <div class="flex items-center gap-1 flex-wrap">
      <UButton
        v-if="!embedded"
        :icon="chatStore.sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'"
        variant="ghost"
        color="neutral"
        size="sm"
        aria-label="Toggle conversation sidebar"
        @click="chatStore.toggleSidebar()"
      />
      <UDropdownMenu
        :items="agentMenuItems"
        :modal="false"
        :content="{ align: 'start' }"
        :ui="{ content: 'min-w-44' }"
      >
        <UButton
          :icon="selectedAgentIcon"
          :label="selectedAgentLabel"
          trailing-icon="i-lucide-chevron-down"
          variant="ghost"
          color="neutral"
          size="sm"
          :disabled="props.streaming"
        />
        <template #metered-trailing>
          <UTooltip text="Raw usage — not included in your subscription allotment">
            <UIcon
              name="i-lucide-badge-dollar-sign"
              class="size-4 text-warning shrink-0"
            />
          </UTooltip>
        </template>
      </UDropdownMenu>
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
          :class="
            chatStore.fafoMode
              ? 'bg-error/15 ring-error/50 shadow-sm shadow-error/30 brightness-125'
              : 'ring-transparent'
          "
        >
          <UIcon
            name="i-lucide-bomb"
            class="size-3.5 transition-colors"
            :class="chatStore.fafoMode ? 'text-error' : 'text-muted'"
          />
          <span
            class="text-xs leading-none select-none transition-colors"
            :class="chatStore.fafoMode ? 'text-error font-semibold' : 'text-muted'"
            >FAFO</span
          >
          <USwitch
            v-model="chatStore.fafoMode"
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
          :class="
            freshMode
              ? 'bg-primary/15 ring-primary/50 shadow-sm shadow-primary/30 brightness-125'
              : 'ring-transparent'
          "
        >
          <UIcon
            name="i-lucide-sparkles"
            class="size-3.5 transition-colors"
            :class="freshMode ? 'text-primary' : 'text-muted'"
          />
          <span
            class="text-xs leading-none select-none transition-colors"
            :class="freshMode ? 'text-primary font-semibold' : 'text-muted'"
            >Fresh</span
          >
          <USwitch
            v-model="freshMode"
            size="xs"
            :disabled="props.streaming"
            aria-label="Toggle Fresh Mode"
          />
        </div>
      </UTooltip>
    </div>
    <div class="flex items-center gap-1">
      <GagGifPickerModal
        v-model:open="gagGifPickerOpen"
        :initial-query="input"
        @select="emit('gagGifSelected', $event)"
      >
        <UButton
          icon="i-lucide-clapperboard"
          label="GIF"
          variant="ghost"
          color="neutral"
          size="sm"
          :disabled="props.streaming"
        />
      </GagGifPickerModal>
      <UButton
        v-if="chatStore.messages.length > 0"
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-lucide-trash-2"
        label="Clear"
        :disabled="props.streaming"
        @click="emit('clearChat')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useAgentConfig, adapterOf } from '@renderer/composables/useAgentConfig'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { isHttpAgenticBrand } from '@shared/adapters'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import GagGifPickerModal from '@renderer/components/chat/GagGifPickerModal.vue'
import type { AgentConfig, ChatGagGif, EffortLevel } from '../../types'
import type { DropdownMenuItem } from '@nuxt/ui'

const props = defineProps<{
  /** Current chat prompt text — seeds the GIF picker's initial query. */
  input: string
  /** Whether THIS panel's conversation is currently streaming. */
  streaming?: boolean
}>()

const emit = defineEmits<{
  (e: 'agentChange', id: string): void
  (e: 'gagGifSelected', gif: ChatGagGif): void
  (e: 'clearChat'): void
}>()

const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()
const { agents } = useAgentConfig()
const { embedded } = useChatEmbed()

const gagGifPickerOpen = defineModel<boolean>('gagGifPickerOpen', { default: false })

const freshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
})

const fafoTooltip = computed(() =>
  chatStore.fafoMode
    ? 'FAFO ON — agent will run on your current branch with no worktree.'
    : 'FAFO — run without a worktree on the current branch.'
)

const freshModeTooltip = computed(() =>
  freshMode.value
    ? 'Fresh Mode ON — every send starts a new conversation.'
    : 'Fresh Mode — start a new conversation with every send.'
)

// ── Ollama agent menu ────────────────────────────────────────────────────

const BRAND_LABELS: Record<NonNullable<AgentConfig['brand']>, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama',
  openai: 'OpenAI',
  pi: 'Pi',
  openrouter: 'OpenRouter',
  kimi: 'Kimi'
}

const agentMenuItems = computed(() => {
  const groups = new Map<string, AgentConfig[]>()
  for (const agent of agents.value) {
    const key = agent.brand ?? 'other'
    const list = groups.get(key) ?? []
    list.push(agent)
    groups.set(key, list)
  }

  const brandItems: DropdownMenuItem[] = Array.from(groups.entries()).map(
    ([brand, brandAgents]) => {
      const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
      const brandLabel = BRAND_LABELS[brand as keyof typeof BRAND_LABELS] ?? brand
      const icon = brandAgents[0]?.icon

      // Missing CLI → a single disabled brand row (no model submenu).
      if (cap && !capStore.isAvailable(cap)) {
        return {
          label: `${brandLabel} · not installed`,
          icon,
          description: CAPABILITY_META[cap].hint,
          disabled: true
        }
      }

      return {
        label: brandLabel,
        icon,
        children: brandAgents.map((agent) => ({
          label: agent.label,
          // Metered models render a cost warning via the #metered-trailing slot.
          slot: agent.metered ? 'metered' : undefined,
          onSelect: () => emit('agentChange', agent.id)
        }))
      }
    }
  )

  return brandItems
})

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

const showEffortPicker = computed(() => chatStore.selectedAgent?.supportsEffort)

const effortLabel = computed(
  () => EFFORT_OPTIONS.find((o) => o.value === chatStore.selectedEffort)?.label ?? 'Default'
)

const effortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const brand = chatStore.selectedAgent?.brand
  const validEfforts = chatStore.selectedAgent?.validEfforts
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
      icon: chatStore.selectedEffort === opt.value ? 'i-lucide-check' : 'i-lucide-circle',
      onSelect: () => {
        chatStore.selectedEffort = opt.value
      }
    }))
  ]
})

// ── Permission mode (stream-pipeline agents) ─────────────────────────────
// Claude maps these to the CLI's `set_permission_mode` control protocol
// (Default → prompt · Auto → acceptEdits · Plan → plan mode). Codex exposes
// Auto + Plan via emulated plan flow (prompt discipline + kleron_propose_plan).
// Which modes appear is driven by the brand adapter's `permissionModes`.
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

/** The runtime adapter for the selected agent (drives capability gates). */
const selectedAdapter = computed(() => {
  const agent = chatStore.selectedAgent
  return agent ? adapterOf(agent) : undefined
})

/** Whether the selected agent runs over the persistent stream pipeline. */
const onStreamPipeline = computed(() => {
  const agent = chatStore.selectedAgent
  if (!agent) return false
  if (agent.supportsStreamInput && (settingsStore.get('chat.claudeStreamInput') as boolean)) {
    return true
  }
  // HTTP-agentic brands (Ollama/OpenRouter/Kimi) run on the in-process loop,
  // which presents the same persistent stream-session surface.
  if (isHttpAgenticBrand(agent.brand)) return true
  return (
    selectedAdapter.value?.capabilities.multiTurn === 'resume-exec' &&
    (settingsStore.get('chat.codexMultiTurn') as boolean)
  )
})

/** Adapter that drives the permission selector. */
const permissionAdapter = computed(() => selectedAdapter.value)

const ollama = useOllamaModels()

/** The selected Ollama model name, or null when a non-Ollama agent is selected. */
const selectedOllamaModel = computed(() =>
  chatStore.selectedAgent?.brand === 'ollama' ? (chatStore.selectedAgent.model ?? null) : null
)

// Probe the selected Ollama model's tool support so Plan mode can gate on it.
watch(
  selectedOllamaModel,
  (model) => {
    if (model) void ollama.ensureToolSupport(model)
  },
  { immediate: true }
)

/** Plan mode is only meaningful for tool-capable Ollama models (kleron_propose_plan). */
const ollamaSupportsPlan = computed(
  () => !!selectedOllamaModel.value && ollama.supportsTools(selectedOllamaModel.value)
)

/** Permission modes this brand exposes, in canonical order. */
const availablePermissionModes = computed(() => {
  const allowed = [...(permissionAdapter.value?.capabilities.permissionModes ?? [])]
  // Ollama's descriptor floor omits 'plan' (it depends on the model). Add it for
  // tool-capable models so they get the read-only-plan → propose_plan flow.
  if (ollamaSupportsPlan.value && !allowed.includes('plan')) allowed.push('plan')
  return PERMISSION_MODES.filter((m) => allowed.includes(m.value))
})

const showPermissionMode = computed(
  () => onStreamPipeline.value && availablePermissionModes.value.length > 0
)

const permissionMode = computed(() => chatStore.focusedPermissionMode)

const activePermissionMode = computed(() => {
  const current = PERMISSION_MODES.find((m) => m.value === permissionMode.value)
  // Fall back to the brand's first offered mode when the persisted mode isn't
  // one this brand exposes (e.g. Codex has no 'default').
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
      chatStore.focusedPermissionMode = m.value
    }
  }))
])

// ── Ollama context-window slider ─────────────────────────────────────────

const OLLAMA_CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072]

const showOllamaContextSlider = computed(() => chatStore.selectedAgent?.brand === 'ollama')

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

const selectedAgentIcon = computed(() => chatStore.selectedAgent?.icon ?? 'i-lucide-bot')

const selectedAgentLabel = computed(() => chatStore.selectedAgent?.label ?? 'Select agent')
</script>
