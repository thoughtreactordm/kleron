<template>
  <div class="space-y-6">
    <p class="text-sm text-muted">
      Kleron drives coding agents through their CLIs, a local Ollama, or hosted models behind an API
      gateway. Connect at least one to continue.
    </p>

    <!-- Agents detected on this machine -->
    <section class="space-y-2">
      <p class="type-section-label text-muted">On this machine</p>
      <ul class="space-y-2">
        <li
          v-for="brand in brands"
          :key="brand.key"
          class="flex items-center gap-3 rounded-md border border-default bg-default/60 px-3 py-2"
        >
          <UIcon
            :name="brand.icon"
            class="size-5 shrink-0 text-muted"
          />
          <div class="min-w-0 flex-1">
            <p class="type-item-title">{{ brand.label }}</p>
            <p
              v-if="brand.hint"
              class="text-xs text-muted"
            >
              {{ brand.hint }}
            </p>
          </div>
          <UBadge
            v-bind="STATUS_BADGES[brand.status]"
            variant="subtle"
            size="sm"
          />
        </li>
      </ul>
    </section>

    <!-- Hosted providers: keys entered here are the same ones Settings → Providers holds -->
    <section class="space-y-2">
      <p class="type-section-label text-muted">API providers</p>
      <ul class="space-y-2">
        <li
          v-for="provider in PROVIDERS"
          :key="provider.secretKey"
          class="space-y-2.5 rounded-md border border-default bg-default/60 px-3 py-2.5"
        >
          <div class="flex items-center gap-3">
            <UIcon
              :name="provider.icon"
              class="size-5 shrink-0 text-muted"
            />
            <div class="min-w-0 flex-1">
              <p class="type-item-title">{{ provider.label }}</p>
              <p class="text-xs text-muted">
                {{ provider.hint }}
                <a
                  v-if="provider.keysUrl"
                  :href="provider.keysUrl"
                  class="underline underline-offset-2"
                  @click.prevent="openKeysPage(provider.keysUrl)"
                  >Get a key</a
                >
              </p>
            </div>
            <UBadge
              v-if="secrets?.configured[provider.secretKey]"
              color="success"
              variant="subtle"
              icon="i-lucide-check"
              label="Key saved"
              size="sm"
            />
            <UBadge
              v-else
              color="neutral"
              variant="subtle"
              :label="provider.optional ? 'Optional' : 'No key'"
              size="sm"
            />
          </div>
          <SecretInput :secret-key="provider.secretKey" />
        </li>
      </ul>
    </section>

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
        :filter-fields="['label', 'description', 'value']"
        :search-input="{ placeholder: 'Search models or providers…' }"
        virtualize
        :ui="{ viewport: 'max-h-60' }"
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
      description="Install one of the agents above, or add an OpenRouter or Vercel AI Gateway key, then re-check."
    />

    <div class="flex items-center gap-2">
      <UButton
        size="xs"
        variant="subtle"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="isDetecting"
        label="Re-check"
        @click="recheck"
      />
      <span
        v-if="isDetecting"
        class="text-xs text-muted"
        >Detecting installed agents…</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import { AGENT_BRAND_ICONS, agentBrandLabel } from '@shared/agentBrands'
import type { SecretSettingKey } from '@shared/settings/secrets'
import SecretInput from '@renderer/components/settings/SecretInput.vue'
import { openExternal } from '@renderer/utils/openExternal'

/** The step key this component fills — must match the wizard's step list. */
const STEP_KEY = 'agents'

const { availableAgents } = useAgentConfig()
const capStore = useCapabilitiesStore()
const ollama = useOllamaModels()
const antigravity = useAntigravityModels()
const secrets = useSecretsStatus()
const settingsStore = useSettingsStore()
const onboarding = useOnboardingStore()

// ── Local agent rows ─────────────────────────────────────────────────────
// CLI brands gate on their detected capability; Ollama gates on a pulled model
// (it has no CLI capability — the in-process HTTP loop runs it). Antigravity
// rides the IDE's sign-in: a degraded discovery still yields fallback models,
// so it reads as "limited" rather than missing.
type BrandStatus = 'detected' | 'limited' | 'checking' | 'missing'

interface BrandRow {
  key: string
  label: string
  icon: string
  status: BrandStatus
  hint?: string
}

const STATUS_BADGES: Record<
  BrandStatus,
  { color: 'success' | 'warning' | 'neutral'; label: string; icon?: string }
> = {
  detected: { color: 'success', label: 'Detected', icon: 'i-lucide-check' },
  limited: { color: 'warning', label: 'Limited', icon: 'i-lucide-triangle-alert' },
  checking: { color: 'neutral', label: 'Checking…' },
  missing: { color: 'neutral', label: 'Not found' }
}

/** Whether the Antigravity install probe is still running. */
const probingAntigravity = ref(true)

const isDetecting = computed(
  () => capStore.isDetecting || probingAntigravity.value || antigravity.loading.value
)

function antigravityRow(): BrandRow {
  const base = {
    key: 'antigravity',
    label: 'Antigravity (Google)',
    icon: AGENT_BRAND_ICONS.antigravity
  }
  if (probingAntigravity.value || antigravity.loading.value) return { ...base, status: 'checking' }
  if (!antigravity.installed.value) {
    return {
      ...base,
      status: 'missing',
      hint: "Requires Google's Antigravity CLI (`agy`), signed in with Google or set up with a Gemini API key."
    }
  }
  const health = antigravity.health.value
  if (health.state === 'degraded') {
    return {
      ...base,
      status: 'limited',
      hint:
        health.detail ??
        'Model discovery is degraded. Run `agy` in a terminal and sign in, then re-check.'
    }
  }
  return { ...base, status: 'detected' }
}

const brands = computed<BrandRow[]>(() => {
  const cliBrands: Array<{ key: keyof typeof BRAND_CAPABILITY; icon: string }> = [
    { key: 'claude', icon: 'simple-icons:claude' },
    { key: 'openai', icon: 'simple-icons:openai' },
    { key: 'cursor', icon: 'simple-icons:cursor' },
    { key: 'kiro', icon: AGENT_BRAND_ICONS.kiro },
    { key: 'muse', icon: AGENT_BRAND_ICONS.muse }
  ]
  const rows: BrandRow[] = cliBrands.map(({ key, icon }) => {
    const cap = BRAND_CAPABILITY[key]
    const meta = CAPABILITY_META[cap]
    const available = capStore.isAvailable(cap)
    return {
      key,
      label: meta.label,
      icon,
      status: available ? 'detected' : 'missing',
      hint: available ? undefined : capStore.hintFor(cap)
    }
  })
  // Off by default (WS40-2): the opt-in lives in Settings, not onboarding.
  if (antigravity.enabled.value) rows.push(antigravityRow())
  const hasOllama = ollama.installed.value.length > 0
  rows.push({
    key: 'ollama',
    label: 'Ollama (local)',
    icon: AGENT_BRAND_ICONS.ollama,
    status: hasOllama ? 'detected' : 'missing',
    hint: hasOllama
      ? undefined
      : 'Requires the Ollama daemon running with at least one model pulled.'
  })
  return rows
})

// ── API provider rows ────────────────────────────────────────────────────
// OpenRouter and Vercel list their models as soon as a key is saved
// (useCatalogModels listens for secrets:changed), which lifts the Next gate.
// TypeSafe adds no chat models; it only backs Smart Routing's decision model.
interface ProviderRow {
  secretKey: SecretSettingKey
  label: string
  icon: string
  hint: string
  keysUrl?: string
  optional?: boolean
}

const PROVIDERS: ProviderRow[] = [
  {
    secretKey: 'openrouter.apiKey',
    label: 'OpenRouter',
    icon: AGENT_BRAND_ICONS.openrouter,
    hint: 'Hundreds of hosted models through one key.',
    keysUrl: 'https://openrouter.ai/keys'
  },
  {
    secretKey: 'vercelGateway.apiKey',
    label: 'Vercel AI Gateway',
    icon: AGENT_BRAND_ICONS['vercel-gateway'],
    hint: 'Hosted models through your Vercel account.',
    keysUrl: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys'
  },
  {
    secretKey: 'typesafe.apiKey',
    label: 'TypeSafe',
    icon: 'i-lucide-route',
    hint: "Powers Smart Routing's Jev decision model. Adds no chat models.",
    optional: true
  }
]

function openKeysPage(url: string): void {
  void openExternal(url)
}

// ── Default model picker ─────────────────────────────────────────────────
const modelItems = computed(() =>
  availableAgents.value.map((a) => {
    const meta: string[] = []
    if (a.brand) meta.push(brandLabel(a.brand))
    if (a.model && a.model !== a.label) meta.push(a.model)
    if (a.supportsVision) meta.push('vision')
    return {
      label: a.label,
      description: meta.join(' · ') || undefined,
      value: a.id,
      icon: a.icon
    }
  })
)

function brandLabel(brand: string): string {
  const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
  if (cap) return CAPABILITY_META[cap].label
  return agentBrandLabel(brand)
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
  await Promise.all([capStore.refresh(), ollama.listInstalled(), antigravity.listModels(true)])
}

onMounted(async () => {
  // chatStore.init() lists Ollama models at startup, but the wizard can open
  // before that settles (or after the user installs something) — refresh here so
  // detection reflects reality. Capabilities are hydrated at app start.
  if (ollama.installed.value.length === 0) void ollama.listInstalled()
  // Antigravity discovery is lazy (it spawns `agy`), so only run it once the
  // cheap install probe says `agy` is on PATH.
  try {
    await antigravity.checkInstalled()
    if (antigravity.installed.value) antigravity.ensureModelsLoaded()
  } finally {
    probingAntigravity.value = false
  }
})
</script>
