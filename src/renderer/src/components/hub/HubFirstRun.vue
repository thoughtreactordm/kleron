<template>
  <div
    class="flex h-full flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10"
    data-hub-first-run
  >
    <div class="w-full max-w-lg space-y-8">
      <header class="space-y-3 text-center">
        <div class="inline-flex items-center justify-center gap-2.5">
          <Logo
            width="30"
            height="30"
            class="text-primary"
            aria-hidden="true"
          />
          <h2 class="font-brand text-2xl font-semibold tracking-tight text-highlighted">Kleron</h2>
        </div>
        <p
          class="mx-auto max-w-md text-sm leading-relaxed text-pretty text-muted"
          data-first-run-subtitle
        >
          {{
            step === 1
              ? 'Connect an agent to get started. Kleron starts quiet and your agent tunes panels and settings as you work.'
              : 'Set your visual comfort and accessibility defaults. You can adjust anything later in Settings.'
          }}
        </p>
      </header>

      <!-- Step 1: Connect your agents -->
      <section
        v-if="step === 1"
        class="space-y-5"
        aria-label="Connect your agents"
        data-first-run-step="1"
      >
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="type-section-label text-muted">Agents &amp; providers</p>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-tabler-refresh"
              :loading="isDetecting"
              label="Re-check"
              data-first-run-recheck
              @click="recheck"
            />
          </div>

          <ul
            class="divide-y divide-default overflow-hidden rounded-xl border border-default bg-default"
            data-first-run-providers
          >
            <li
              v-for="brand in brands"
              :key="brand.key"
              class="flex items-center gap-3 px-4 py-3"
              :data-provider-row="brand.key"
            >
              <UIcon
                :name="brand.icon"
                class="size-5 shrink-0 text-muted"
                aria-hidden="true"
              />
              <div class="min-w-0 flex-1">
                <p class="type-item-title text-highlighted">{{ brand.label }}</p>
                <p
                  v-if="brand.hint"
                  class="text-xs text-muted"
                >
                  {{ brand.hint }}
                </p>
              </div>
              <UButton
                v-if="brand.key === 'ollama' && !localModelsOn"
                label="Turn on"
                size="xs"
                variant="soft"
                data-first-run-local-models
                @click="turnOnLocalModels"
              />
              <UBadge
                v-else
                v-bind="STATUS_BADGES[brand.status]"
                variant="subtle"
                size="sm"
                :data-provider-status="brand.status"
              />
            </li>

            <li
              v-for="provider in PROVIDERS"
              :key="provider.secretKey"
              class="px-4 py-3"
              :data-provider-row="provider.secretKey"
            >
              <div class="flex items-center gap-3">
                <UIcon
                  :name="provider.icon"
                  class="size-5 shrink-0 text-muted"
                  aria-hidden="true"
                />
                <div class="min-w-0 flex-1">
                  <p class="type-item-title text-highlighted">{{ provider.label }}</p>
                  <p class="text-xs text-muted">
                    {{ provider.hint }}
                    <a
                      :href="provider.keysUrl"
                      class="underline underline-offset-2 hover:text-highlighted"
                      @click.prevent="openKeysPage(provider.keysUrl)"
                      >Get a key</a
                    >
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <UBadge
                    v-if="secrets?.configured[provider.secretKey]"
                    color="success"
                    variant="subtle"
                    icon="i-tabler-check"
                    label="Ready"
                    size="sm"
                    data-provider-status="detected"
                  />
                  <UButton
                    size="xs"
                    :variant="secrets?.configured[provider.secretKey] ? 'ghost' : 'subtle'"
                    color="neutral"
                    :label="
                      expandedProviders[provider.secretKey]
                        ? 'Done'
                        : secrets?.configured[provider.secretKey]
                          ? 'Edit'
                          : 'Add key'
                    "
                    :data-provider-toggle="provider.secretKey"
                    @click="toggleProviderInput(provider.secretKey)"
                  />
                </div>
              </div>
              <div
                v-if="expandedProviders[provider.secretKey]"
                class="mt-2.5"
              >
                <SecretInput
                  :secret-key="provider.secretKey"
                  :aria-label="`${provider.label} API key`"
                />
              </div>
            </li>
          </ul>
        </div>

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
            icon="i-tabler-robot"
            class="w-full"
            data-first-run-default-model
            @update:model-value="selectModel($event as string)"
          />
        </UFormField>

        <UAlert
          v-if="!hasAgents"
          color="warning"
          variant="subtle"
          icon="i-tabler-alert-triangle"
          title="No usable agent detected"
          description="Install one of the agents above, or add an OpenRouter or Vercel AI Gateway key, then re-check."
        />

        <footer class="flex items-center justify-between gap-4 pt-2">
          <p class="text-xs text-muted">Step 1 of 2 · Keys stay in your OS keychain</p>
          <UTooltip :text="hasAgents ? undefined : 'Connect at least one agent to continue'">
            <UButton
              size="lg"
              color="primary"
              trailing-icon="i-tabler-arrow-right"
              label="Continue"
              :disabled="!hasAgents"
              data-first-run-continue
              @click="step = 2"
            />
          </UTooltip>
        </footer>
      </section>

      <!-- Step 2: Comfort & Accessibility -->
      <section
        v-else
        class="space-y-6"
        aria-label="Comfort and accessibility"
        data-first-run-step="2"
      >
        <div class="space-y-2">
          <p class="type-section-label text-muted">Color mode</p>
          <URadioGroup
            v-model="colorMode"
            :items="COLOR_MODE_ITEMS"
            variant="card"
            orientation="horizontal"
            indicator="hidden"
            :ui="{
              fieldset: 'grid grid-cols-3 gap-2.5',
              item: 'w-full justify-center bg-default'
            }"
            data-first-run-color-mode
          >
            <template #label="{ item }">
              <span class="inline-flex items-center gap-1.5">
                <UIcon
                  :name="item.icon"
                  class="size-4 text-muted"
                  aria-hidden="true"
                />
                <span>{{ item.label }}</span>
              </span>
            </template>
          </URadioGroup>
        </div>

        <div
          class="divide-y divide-default overflow-hidden rounded-xl border border-default bg-default"
        >
          <div class="flex items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <p class="type-item-title text-highlighted">Text &amp; UI scale</p>
              <p class="text-xs text-muted">Adjust interface text and spacing density.</p>
            </div>
            <UFieldGroup
              size="xs"
              role="radiogroup"
              aria-label="Text and UI scale"
              data-first-run-ui-scale
            >
              <UButton
                v-for="option in UI_SCALE_PRESETS"
                :key="option.value"
                role="radio"
                :aria-checked="activeScalePreset === option.value ? 'true' : 'false'"
                :label="option.label"
                :color="activeScalePreset === option.value ? 'primary' : 'neutral'"
                :variant="activeScalePreset === option.value ? 'soft' : 'outline'"
                :data-ui-scale-option="option.key"
                @click="uiScale = option.value"
              />
            </UFieldGroup>
          </div>

          <div class="flex items-center justify-between gap-4 px-4 py-3.5">
            <div class="min-w-0">
              <p class="type-item-title text-highlighted">Reduce motion</p>
              <p class="text-xs text-muted">Minimize non-essential animations and transitions.</p>
            </div>
            <USwitch
              v-model="reduceMotion"
              aria-label="Reduce motion"
              data-first-run-reduce-motion
            />
          </div>
        </div>

        <footer class="space-y-3 pt-2">
          <div class="flex items-center justify-between gap-3">
            <UButton
              variant="ghost"
              color="neutral"
              leading-icon="i-tabler-arrow-left"
              label="Back"
              :disabled="finishing"
              data-first-run-back
              @click="step = 1"
            />
            <div class="flex flex-wrap items-center justify-end gap-2">
              <UButton
                variant="ghost"
                color="neutral"
                label="Skip"
                :disabled="finishing"
                data-first-run-skip
                @click="finish(false)"
              />
              <UButton
                variant="ghost"
                color="neutral"
                leading-icon="i-tabler-folder-plus"
                label="Start a project"
                :disabled="finishing"
                data-first-run-start-project
                @click="finish(true)"
              />
              <UButton
                size="lg"
                color="primary"
                label="Enter Hub"
                :loading="finishing"
                data-first-run-enter-hub
                @click="finish(false)"
              />
            </div>
          </div>
          <p class="text-center text-xs text-muted">
            Step 2 of 2 · Everything here can be changed later in Settings
          </p>
        </footer>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import Logo from '@renderer/components/layout/Logo.vue'
import SecretInput from '@renderer/components/settings/SecretInput.vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { settingModel } from '@renderer/composables/useSettingsFields'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { AGENT_BRAND_ICONS, agentBrandLabel } from '@shared/agentBrands'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import type { ColorModePreference } from '@shared/settings/schema'
import type { SecretSettingKey } from '@shared/settings/secrets'

const emit = defineEmits<{
  complete: []
  startProject: []
}>()

const { availableAgents } = useAgentConfig()
const capStore = useCapabilitiesStore()
const ollama = useOllamaModels()
const antigravity = useAntigravityModels()
const secrets = useSecretsStatus()
const settingsStore = useSettingsStore()
const onboarding = useOnboardingStore()

const step = ref<1 | 2>(1)
const finishing = ref(false)
const probingAntigravity = ref(false)
const expandedProviders = reactive<Partial<Record<SecretSettingKey, boolean>>>({})

watch(
  () => onboarding.isOpen,
  (open) => {
    if (open) step.value = 1
  }
)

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
  detected: { color: 'success', label: 'Ready', icon: 'i-tabler-check' },
  limited: { color: 'warning', label: 'Limited', icon: 'i-tabler-alert-triangle' },
  checking: { color: 'neutral', label: 'Checking…' },
  missing: { color: 'neutral', label: 'Not found' }
}

/** Local Ollama models are opt-in (off until the user turns them on). */
const localModelsOn = computed(() => settingsStore.get('ollama.enabled') !== false)

const isDetecting = computed(
  () => capStore.isDetecting || probingAntigravity.value || antigravity.loading.value
)

function antigravityRow(): BrandRow {
  const base = {
    key: 'antigravity',
    label: 'Antigravity',
    icon: AGENT_BRAND_ICONS.antigravity
  }
  if (probingAntigravity.value || antigravity.loading.value) return { ...base, status: 'checking' }
  if (!antigravity.installed.value) {
    return {
      ...base,
      status: 'missing',
      hint: "Requires Google's Antigravity CLI (`agy`), signed in with Google or a Gemini API key."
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
    { key: 'kiro', icon: AGENT_BRAND_ICONS.kiro }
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

  if (capStore.isAvailable(BRAND_CAPABILITY.muse)) {
    rows.push({
      key: 'muse',
      label: CAPABILITY_META[BRAND_CAPABILITY.muse].label,
      icon: AGENT_BRAND_ICONS.muse,
      status: 'detected'
    })
  }

  // Off by default: the opt-in lives in Settings, not onboarding.
  if (antigravity.enabled.value) rows.push(antigravityRow())

  const ollamaCount = !localModelsOn.value ? 0 : ollama.installed.value.length
  rows.push({
    key: 'ollama',
    label: 'Ollama (local)',
    icon: AGENT_BRAND_ICONS.ollama,
    status: ollamaCount > 0 ? 'detected' : 'missing',
    hint: !localModelsOn.value
      ? 'Runs models on this machine. Off until you turn it on.'
      : ollamaCount > 0
        ? `${ollamaCount} local ${ollamaCount === 1 ? 'model' : 'models'} ready`
        : 'Start Ollama with at least one model pulled.'
  })
  return rows
})

async function turnOnLocalModels(): Promise<void> {
  // The store reports a failed write itself.
  if (await settingsStore.set('ollama.enabled', true)) await ollama.listInstalled()
}

interface ProviderRow {
  secretKey: SecretSettingKey
  label: string
  icon: string
  hint: string
  keysUrl: string
}

const PROVIDERS: ProviderRow[] = [
  {
    secretKey: 'openrouter.apiKey',
    label: 'OpenRouter',
    icon: AGENT_BRAND_ICONS.openrouter,
    hint: 'Hosted models through one key.',
    keysUrl: 'https://openrouter.ai/keys'
  },
  {
    secretKey: 'vercelGateway.apiKey',
    label: 'Vercel AI Gateway',
    icon: AGENT_BRAND_ICONS['vercel-gateway'],
    hint: 'Hosted models through your Vercel account.',
    keysUrl: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys'
  }
]

function toggleProviderInput(key: SecretSettingKey): void {
  expandedProviders[key] = !expandedProviders[key]
}

function openKeysPage(url: string): void {
  void openExternal(url)
}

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

const selectedId = computed(
  () => onboarding.pendingDefaultModel ?? (settingsStore.get('chat.defaultModel') as string)
)

function selectModel(id: string): void {
  onboarding.pendingDefaultModel = id
}

function ensureValidSelection(): void {
  if (!hasAgents.value) return
  const current = selectedId.value
  const ok = current && availableAgents.value.some((a) => a.id === current)
  if (!ok) onboarding.pendingDefaultModel = availableAgents.value[0]?.id ?? null
}

watch(
  availableAgents,
  () => {
    if (hasAgents.value) ensureValidSelection()
  },
  { immediate: true }
)

async function recheck(): Promise<void> {
  try {
    await Promise.all([
      capStore.refresh(),
      ollama.listInstalled(),
      antigravity.enabled.value ? antigravity.listModels(true) : Promise.resolve()
    ])
  } catch (error) {
    notifyError({
      title: "Couldn't re-check installed agents",
      error
    })
  }
}

onMounted(async () => {
  if (ollama.installed.value.length === 0) {
    try {
      await ollama.listInstalled()
    } catch (error) {
      notifyError({ title: "Couldn't check local Ollama models", error })
    }
  }
  if (!antigravity.enabled.value) return
  probingAntigravity.value = true
  try {
    await antigravity.checkInstalled()
    if (antigravity.installed.value) antigravity.ensureModelsLoaded()
  } catch (error) {
    notifyError({ title: "Couldn't check Antigravity installation", error })
  } finally {
    probingAntigravity.value = false
  }
})

// Step 2: Comfort & Accessibility (live-wired to settingsStore).
const COLOR_MODE_ITEMS: { label: string; value: ColorModePreference; icon: string }[] = [
  { label: 'Dark', value: 'dark', icon: 'i-tabler-moon' },
  { label: 'Light', value: 'light', icon: 'i-tabler-sun' },
  { label: 'Match system', value: 'system', icon: 'i-tabler-device-desktop' }
]

const UI_SCALE_PRESETS = [
  { key: 'compact', label: 'Compact', value: 0.9 },
  { key: 'default', label: 'Default', value: 1.0 },
  { key: 'large', label: 'Large', value: 1.1 }
] as const

const colorMode = settingModel('appearance.colorMode')
const uiScale = settingModel('appearance.uiScale')
const reduceMotion = settingModel('appearance.reduceMotion')

const activeScalePreset = computed<number>(() => {
  const current = uiScale.value
  if (current <= 0.95) return 0.9
  if (current >= 1.05) return 1.1
  return 1.0
})

async function finish(startProject: boolean): Promise<void> {
  if (finishing.value) return
  finishing.value = true
  try {
    if (
      onboarding.pendingDefaultModel &&
      onboarding.pendingDefaultModel !== settingsStore.get('chat.defaultModel')
    ) {
      await settingsStore.set('chat.defaultModel', onboarding.pendingDefaultModel)
    }
    await settingsStore.set('onboarding.completed', true)
    onboarding.close()
    if (startProject) emit('startProject')
    else emit('complete')
  } catch (error) {
    notifyError({
      title: "Couldn't save your setup",
      error
    })
  } finally {
    finishing.value = false
  }
}
</script>
