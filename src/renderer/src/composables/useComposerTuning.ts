import { computed, watch, type Ref } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { adapterOf, usesStreamSession } from '@renderer/composables/useAgentConfig'
import { isHttpAgenticBrand } from '@shared/adapters'
import { brandEfforts, clampEffort, resolvePermissionMode } from '@shared/agents/chatBounds'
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
 * Hints that differ by brand. Codex's Default keeps the chat in its sandbox and
 * only asks before leaving it, not before every edit or command (WS61-10).
 */
const BRAND_MODE_HINTS: Partial<Record<string, Partial<Record<PermissionMode, string>>>> = {
  openai: { default: 'Work freely inside the sandbox. Ask before anything that leaves it.' }
}

/** Ollama context-window stops (`ollama.numCtx`). */
export const OLLAMA_CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072]

export const ctxLabel = (v: number): string => (v >= 1024 ? `${v / 1024}k` : String(v))

/**
 * The composer's per-conversation tuning: effort, permission mode and the
 * Ollama context window. Shared by the picker's tuning strip and the trigger
 * badges (WS10-19), so both read the same gating.
 *
 * Pass `overrideAgent` when previewing another brand/model in the picker so
 * offered efforts, context slider, and permission modes match what's on screen
 * instead of showing e.g. Claude's Ultracode while browsing OpenAI or Cursor.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useComposerTuning(
  convId: Ref<string | null>,
  overrideAgent?: Ref<AgentConfig | null | undefined>
) {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const ollama = useOllamaModels()

  const agent = computed<AgentConfig | null>(() =>
    overrideAgent && overrideAgent.value !== undefined
      ? overrideAgent.value
      : chatStore.agentConfigFor(convId.value)
  )
  const isOllama = computed(() => agent.value?.brand === 'ollama')

  // ── Effort ─────────────────────────────────────────────────────────────
  const showEffort = computed(
    () =>
      !isOllama.value &&
      !!agent.value?.supportsEffort &&
      settingsStore.get('chat.showEffortPicker') !== false
  )
  /** The effort the next send uses: the selection, bounded by ceiling and agent support. */
  const sentEffort = computed(() => {
    const raw = chatStore.boundedEffort(agent.value, chatStore.effortFor(convId.value), true)
    if (raw === null) return null
    const allowed = brandEfforts(agent.value)
    return allowed.includes(raw) ? raw : clampEffort(raw, allowed)
  })
  const effortOptions = computed(() => {
    const offered = chatStore.effortOptionsFor(agent.value)
    return EFFORT_ORDER.filter((o) => offered.includes(o.value))
  })
  const effortLabel = computed(
    () => EFFORT_ORDER.find((o) => o.value === sentEffort.value)?.label ?? 'Default'
  )
  function setEffort(value: EffortLevel | null): void {
    chatStore.setComposerEffort(convId.value, value)
  }

  // ── Permission mode (stream-pipeline agents) ───────────────────────────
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

  /** Modes this agent can run, after the Auto policy (WS24-9). */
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

  // ── Ollama context window ──────────────────────────────────────────────
  const showContext = isOllama
  const ctxIndex = computed({
    get: () => {
      const idx = OLLAMA_CTX_STEPS.indexOf(settingsStore.get('ollama.numCtx') as number)
      return idx >= 0 ? idx : 2
    },
    set: (idx: number) => {
      settingsStore.set('ollama.numCtx', OLLAMA_CTX_STEPS[idx] ?? 8192)
    }
  })
  const ctxValueLabel = computed(() => ctxLabel(OLLAMA_CTX_STEPS[ctxIndex.value] ?? 8192))

  const hasTuning = computed(() => showEffort.value || showContext.value || showMode.value)

  return {
    agent,
    showEffort,
    sentEffort,
    effortOptions,
    effortLabel,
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
