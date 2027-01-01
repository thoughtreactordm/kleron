import { computed, watch, type Ref } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { adapterOf, usesStreamSession } from '@renderer/composables/useAgentConfig'
import { isHttpAgenticBrand } from '@shared/adapters'
import {
  brandEfforts,
  clampEffort,
  isThinkToggle,
  resolvePermissionMode
} from '@shared/agents/chatBounds'
import type { AgentConfig, EffortLevel } from '@renderer/types'

export type PermissionMode = 'default' | 'auto' | 'plan'

export interface PermissionModeInfo {
  value: PermissionMode
  label: string
  icon: string
  color: 'neutral' | 'primary' | 'warning'
  hint: string
}

/** Leanest to richest, so the effort pills read as a scale. */
export const EFFORT_ORDER: { value: EffortLevel | null; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'none', label: 'None' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'max', label: 'Max' },
  { value: 'ultracode', label: 'Ultracode' }
]

/** The offered efforts with their labels; a model that only thinks or doesn't reads Off and On. */
export function effortChoices(
  agent: AgentConfig | null,
  offered: (EffortLevel | null)[]
): { value: EffortLevel | null; label: string }[] {
  const choices = EFFORT_ORDER.filter((o) => offered.includes(o.value))
  if (!isThinkToggle(agent)) return choices
  return choices.map((o) =>
    o.value === null ? o : { ...o, label: o.value === 'none' ? 'Off' : 'On' }
  )
}

export const PERMISSION_MODES: PermissionModeInfo[] = [
  {
    value: 'default',
    label: 'Default',
    icon: 'i-tabler-shield-check',
    color: 'neutral',
    hint: 'Ask before each file edit, command, or tool use.'
  },
  {
    value: 'auto',
    label: 'Auto',
    icon: 'i-tabler-bolt',
    color: 'primary',
    hint: 'Run tools without prompting. Questions still surface.'
  },
  {
    value: 'plan',
    label: 'Plan',
    icon: 'i-tabler-clipboard-list',
    color: 'warning',
    hint: 'Research and present a plan for approval before executing.'
  }
]

/**
 * Hints that differ by brand. Codex's Default keeps the chat in its sandbox and only asks before
 * leaving it, not before every edit or command.
 */
const BRAND_MODE_HINTS: Partial<Record<string, Partial<Record<PermissionMode, string>>>> = {
  openai: { default: 'Work freely inside the sandbox. Ask before anything that leaves it.' }
}

/** Ollama context-window stops (`ollama.numCtx`). */
export const OLLAMA_CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072]

export const ctxLabel = (v: number): string => (v >= 1024 ? `${v / 1024}k` : String(v))

/**
 * The composer's per-conversation tuning: effort, permission mode and the Ollama context window.
 * Shared by the picker's tuning strip and the trigger badges, so both read the same gating.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useComposerTuning(convId: Ref<string | null>) {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const ollama = useOllamaModels()

  const agent = computed<AgentConfig | null>(() => chatStore.agentConfigFor(convId.value))
  const isOllama = computed(() => agent.value?.brand === 'ollama')

  const showEffort = computed(
    () => !!agent.value?.supportsEffort && settingsStore.get('chat.showEffortPicker') !== false
  )
  /** The effort the next send uses: the selection, bounded by ceiling and agent support. */
  const sentEffort = computed(() => {
    const raw = chatStore.boundedEffort(agent.value, chatStore.effortFor(convId.value), true)
    if (raw === null) return null
    const allowed = brandEfforts(agent.value)
    return allowed.includes(raw) ? raw : clampEffort(raw, allowed)
  })
  const effortOptions = computed(() =>
    effortChoices(agent.value, chatStore.effortOptionsFor(agent.value))
  )
  const effortTitle = computed(() => (isOllama.value ? 'Thinking' : 'Effort'))
  /** The badge on the picker's trigger, which has no row title beside it. */
  const effortLabel = computed(() => {
    const label = effortOptions.value.find((o) => o.value === sentEffort.value)?.label ?? 'Default'
    return isThinkToggle(agent.value) ? `Thinking ${label.toLowerCase()}` : label
  })
  function setEffort(value: EffortLevel | null): void {
    chatStore.setComposerEffort(convId.value, value)
  }

  const ollamaModel = computed(() => (isOllama.value ? (agent.value?.model ?? null) : null))
  watch(
    ollamaModel,
    (model) => {
      if (model) void ollama.ensureToolSupport(model)
    },
    { immediate: true }
  )

  const httpAgenticSupportsPlan = computed(() => {
    const a = agent.value
    if (!a || !isHttpAgenticBrand(a.brand)) return false
    if (a.brand === 'ollama') return !!a.model && ollama.supportsTools(a.model)
    return a.supportsToolUse === true
  })

  const allowAuto = computed(() => settingsStore.get('chat.allowAutoPermission') !== false)

  /** Modes this agent can run, after the Auto policy. */
  const availableModes = computed(() => {
    const brandModes = agent.value
      ? adapterOf(agent.value)?.capabilities.permissionModes
      : undefined
    const allowed = [...(brandModes ?? [])]
    if (httpAgenticSupportsPlan.value && !allowed.includes('plan')) allowed.push('plan')
    return PERMISSION_MODES.filter(
      (m) =>
        allowed.includes(m.value) &&
        resolvePermissionMode(m.value, allowAuto.value, brandModes) === m.value
    )
  })

  /** Every mode the row lists: Auto leaves it entirely when policy forbids it. */
  const listedModes = computed(() =>
    PERMISSION_MODES.filter((m) => m.value !== 'auto' || allowAuto.value)
  )

  const showMode = computed(
    () => usesStreamSession(agent.value, settingsStore) && availableModes.value.length > 0
  )

  const activeMode = computed(() => {
    const stored = chatStore.permissionModeFor(convId.value)
    const mode =
      availableModes.value.find((m) => m.value === stored) ??
      availableModes.value[0] ??
      PERMISSION_MODES[0]
    const brand = agent.value?.brand
    const hint = brand ? BRAND_MODE_HINTS[brand]?.[mode.value] : undefined
    return hint ? { ...mode, hint } : mode
  })
  function setMode(value: PermissionMode): void {
    chatStore.setPermissionModeFor(convId.value, value)
  }

  const showContext = isOllama
  // Settings takes any size, so the slider sits at the nearest stop and the label shows the value.
  const numCtx = computed(() => settingsStore.get('ollama.numCtx') as number)
  const ctxIndex = computed({
    get: () => {
      const gaps = OLLAMA_CTX_STEPS.map((step) => Math.abs(step - numCtx.value))
      return gaps.indexOf(Math.min(...gaps))
    },
    set: (idx: number) => {
      settingsStore.set('ollama.numCtx', OLLAMA_CTX_STEPS[idx] ?? 8192)
    }
  })
  const ctxValueLabel = computed(() => ctxLabel(numCtx.value))

  const hasTuning = computed(() => showEffort.value || showContext.value || showMode.value)

  return {
    showEffort,
    sentEffort,
    effortOptions,
    effortLabel,
    effortTitle,
    setEffort,
    showMode,
    listedModes,
    availableModes,
    activeMode,
    setMode,
    showContext,
    ctxIndex,
    ctxValueLabel,
    hasTuning
  }
}
