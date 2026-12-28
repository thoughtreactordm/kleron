<template>
  <!-- A new chat's agent and effort, in a row above the composer: the desktop
       puts its tune strip there too, and the header has no room (R1-2). -->
  <div
    v-if="agentItems.length > 0"
    class="flex shrink-0 items-center gap-2 border-t border-default px-2 py-1.5"
  >
    <USelect
      :model-value="agentId ?? ''"
      value-key="value"
      :items="agentItems"
      size="xs"
      variant="soft"
      class="min-w-0 flex-1"
      placeholder="Agent"
      aria-label="Agent"
      @update:model-value="pickAgent"
    />
    <USelect
      v-if="effortItems.length > 0"
      :model-value="effortValue"
      value-key="value"
      :items="effortItems"
      size="xs"
      variant="soft"
      class="w-28 shrink-0"
      aria-label="Effort"
      @update:model-value="pickEffort"
    />
    <span
      v-else
      class="shrink-0 text-xs text-muted"
    >
      {{ effortNote }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { AgentConfig, EffortLevel } from '@renderer/types'
import { agentBrandLabel } from '@shared/agentBrands'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { EFFORT_ORDER } from '@renderer/composables/useComposerTuning'

/** Stands in for a null effort, which a select cannot hold as an empty value. */
const DEFAULT_EFFORT = 'default'

const props = defineProps<{ agentId: string | undefined; effort: EffortLevel | null }>()
const emit = defineEmits<{
  'update:agentId': [id: string]
  'update:effort': [effort: EffortLevel | null]
}>()

const { availableAgents, getAgentById } = useAgentConfig()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()

const agent = computed<AgentConfig | null>(() =>
  props.agentId ? (getAgentById(props.agentId) ?? null) : null
)

/**
 * One group per brand: the flat list runs to dozens of models, which is a long
 * scroll on a phone. Nuxt UI reads a nested array as a group.
 */
const agentItems = computed(() => {
  const byBrand = new Map<string, { label: string; value: string }[]>()
  for (const a of availableAgents.value) {
    const brand = a.brand ?? 'other'
    const rows = byBrand.get(brand) ?? []
    rows.push({ label: `${agentBrandLabel(brand)} · ${a.label}`, value: a.id })
    byBrand.set(brand, rows)
  }
  return [...byBrand.values()]
})

/**
 * The same options the desktop picker offers: brand-filtered and held under
 * `chat.effortCeiling`. This is the client being honest, not the bound itself —
 * `argGuards['claudeStream:start']` clamps what actually reaches the CLI.
 */
const effortItems = computed(() => {
  if (settingsStore.get('chat.showEffortPicker') === false) return []
  const offered = chatStore.effortOptionsFor(agent.value)
  return EFFORT_ORDER.filter((o) => offered.includes(o.value)).map((o) => ({
    label: o.label,
    // reka-ui refuses an empty value, so "no effort set" travels as a sentinel.
    value: o.value ?? DEFAULT_EFFORT
  }))
})

/**
 * Bounded for display as well as for the send: if the desk's ceiling drops
 * while a pick is sitting here, the phone should read what will actually run.
 */
const effortValue = computed(
  () => chatStore.boundedEffort(agent.value, props.effort, true) ?? DEFAULT_EFFORT
)

function pickAgent(value: string): void {
  if (value) emit('update:agentId', value)
}

function pickEffort(value: string): void {
  emit('update:effort', value === DEFAULT_EFFORT ? null : (value as EffortLevel))
}

const effortNote = computed(() =>
  settingsStore.get('chat.showEffortPicker') === false
    ? 'Effort follows this desk’s ceiling.'
    : 'This agent has no effort levels.'
)
</script>
