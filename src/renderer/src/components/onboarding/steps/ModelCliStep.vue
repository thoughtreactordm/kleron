<template>
  <div class="space-y-5">
    <p class="text-sm text-muted">
      Kleron drives coding agents through their CLIs (or a local Ollama). Connect at least one to
      continue — install hints are shown for any that aren't detected yet.
    </p>

    <!-- Brand availability -->
    <ul class="space-y-2">
      <li
        v-for="brand in brands"
        :key="brand.key"
        class="flex items-center gap-3 rounded-md border border-default px-3 py-2"
      >
        <UIcon
          :name="brand.icon"
          class="size-5 shrink-0 text-muted"
        />
        <div class="min-w-0 flex-1">
          <p class="type-item-title">{{ brand.label }}</p>
          <p
            v-if="!brand.available"
            class="text-xs text-muted"
          >
            {{ brand.hint }}
          </p>
        </div>
        <UBadge
          v-if="brand.available"
          color="success"
          variant="subtle"
          icon="i-lucide-check"
          label="Detected"
          size="sm"
        />
        <UBadge
          v-else
          color="neutral"
          variant="subtle"
          label="Not found"
          size="sm"
        />
      </li>
    </ul>

    <!-- Default model picker -->
    <UFormField
      label="Default model"
      :description="
        hasAgents
          ? 'Used for new chats. You can switch agents anytime from the chat bar.'
          : undefined
      "
    >
      <USelectMenu
        :model-value="selectedId"
        :items="modelItems"
        value-key="value"
        :disabled="!hasAgents"
        :placeholder="hasAgents ? 'Select a default model' : 'No agents available'"
        icon="i-lucide-bot"
        class="w-full"
        @update:model-value="selectModel($event as string)"
      />
    </UFormField>

    <!-- Validation / detection state -->
    <UAlert
      v-if="!hasAgents"
      color="warning"
      variant="subtle"
      icon="i-lucide-alert-triangle"
      title="No usable agent detected"
      description="Install one of the CLIs above (or pull an Ollama model), then re-check."
    />

    <div class="flex items-center gap-2">
      <UButton
        size="xs"
        variant="subtle"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="capStore.isDetecting"
        label="Re-check"
        @click="recheck"
      />
      <span
        v-if="capStore.isDetecting"
        class="text-xs text-muted"
        >Detecting installed agents…</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'

/** The step key this component fills — must match the wizard's step list. */
const STEP_KEY = 'agents'

const { availableAgents } = useAgentConfig()
const capStore = useCapabilitiesStore()
const ollama = useOllamaModels()
const settingsStore = useSettingsStore()
const onboarding = useOnboardingStore()

// ── Brand availability rows ──────────────────────────────────────────────
// CLI brands gate on their detected capability; Ollama gates on a pulled model
// (it has no CLI capability — the in-process HTTP loop runs it).
interface BrandRow {
  key: string
  label: string
  icon: string
  available: boolean
  hint: string
}

const brands = computed<BrandRow[]>(() => {
  const cliBrands: Array<{ key: keyof typeof BRAND_CAPABILITY; icon: string }> = [
    { key: 'claude', icon: 'simple-icons:claude' },
    { key: 'openai', icon: 'simple-icons:openai' },
    { key: 'cursor', icon: 'simple-icons:cursor' },
    { key: 'pi', icon: 'i-lucide-pi' }
  ]
  const rows: BrandRow[] = cliBrands.map(({ key, icon }) => {
    const cap = BRAND_CAPABILITY[key]
    const meta = CAPABILITY_META[cap]
    return {
      key,
      label: meta.label,
      icon,
      available: capStore.isAvailable(cap),
      hint: meta.hint
    }
  })
  rows.push({
    key: 'ollama',
    label: 'Ollama (local)',
    icon: 'simple-icons:ollama',
    available: ollama.installed.value.length > 0,
    hint: 'Requires the Ollama daemon running with at least one model pulled.'
  })
  return rows
})

// ── Default model picker ─────────────────────────────────────────────────
const modelItems = computed(() =>
  availableAgents.value.map((a) => ({
    label: a.brand ? `${a.label} · ${brandLabel(a.brand)}` : a.label,
    value: a.id,
    icon: a.icon
  }))
)

function brandLabel(brand: string): string {
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
  if (cap) return CAPABILITY_META[cap].label
  return brand === 'ollama' ? 'Ollama' : brand
}

const hasAgents = computed(() => availableAgents.value.length > 0)

// The pending selection lives in the onboarding store so the wizard can persist
// it on completion. Display falls back to it, then the saved default.
const selectedId = computed(
  () => onboarding.pendingDefaultModel ?? (settingsStore.get('chat.defaultModel') as string)
)

function selectModel(id: string): void {
  onboarding.pendingDefaultModel = id
}

// Keep a valid selection: if the saved/pending default isn't an available agent,
// fall back to the first available one so completion never persists a dead id.
function ensureValidSelection(): void {
  if (!hasAgents.value) return
  const current = selectedId.value
  const ok = current && availableAgents.value.some((a) => a.id === current)
  if (!ok) onboarding.pendingDefaultModel = availableAgents.value[0]?.id ?? null
}

// ── Validity gating ──────────────────────────────────────────────────────
// Re-runs as detection settles (availableAgents changes): updates the Next gate
// and keeps the default pointed at a still-available agent.
watch(
  availableAgents,
  () => {
    onboarding.setStepValid(STEP_KEY, hasAgents.value)
    if (hasAgents.value) ensureValidSelection()
  },
  { immediate: true }
)

async function recheck(): Promise<void> {
  await Promise.all([capStore.refresh(), ollama.listInstalled()])
}

onMounted(() => {
  // chatStore.init() lists Ollama models at startup, but the wizard can open
  // before that settles (or after the user installs something) — refresh here so
  // detection reflects reality. Capabilities are hydrated at app start.
  if (ollama.installed.value.length === 0) void ollama.listInstalled()
})
</script>
