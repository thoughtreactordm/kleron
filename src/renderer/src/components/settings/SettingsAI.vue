<template>
  <div class="space-y-10">
    <SettingsSection
      label="Ollama"
      description="Configure your local Ollama server and per-feature model settings."
    >
      <div class="space-y-4">
        <SettingsOllamaModels v-if="!filter" />

        <UCard>
          <div class="space-y-4">
            <!-- Base URL lives in the status card in normal mode; this copy keeps
               it reachable from settings search (search renders with a filter). -->
            <div
              v-if="filter"
              v-show="vis('ollama.baseUrl')"
            >
              <label class="block type-item-title mb-1">Ollama Base URL</label>
              <UInput
                :model-value="settingsStore.get('ollama.baseUrl') as string"
                size="sm"
                type="url"
                placeholder="http://localhost:11434"
                @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
              />
              <p class="text-xs text-muted mt-1">Default: http://localhost:11434</p>
            </div>
            <div v-show="vis('ollama.models')">
              <p class="type-section-label text-muted">Per-Feature Model Overrides</p>
              <div class="space-y-4 mt-4">
                <div>
                  <label class="block type-item-title mb-1">Insights Model</label>
                  <USelectMenu
                    :model-value="
                      (settingsStore.get('ollama.models') as Record<string, string>)?.insights ?? ''
                    "
                    :items="ollamaOverrideItems"
                    value-key="value"
                    size="sm"
                    placeholder="Uses default model"
                    :loading="ollamaModelsLoading"
                    create-item
                    class="w-full"
                    @update:model-value="updateModelOverride('insights', $event as string)"
                  />
                </div>
                <div>
                  <label class="block type-item-title mb-1">Tab Naming Model</label>
                  <USelectMenu
                    :model-value="
                      (settingsStore.get('ollama.models') as Record<string, string>)?.tabNaming ??
                      ''
                    "
                    :items="ollamaOverrideItems"
                    value-key="value"
                    size="sm"
                    placeholder="Uses default model"
                    :loading="ollamaModelsLoading"
                    create-item
                    class="w-full"
                    @update:model-value="updateModelOverride('tabNaming', $event as string)"
                  />
                </div>
                <div>
                  <label class="block type-item-title mb-1">Commit Draft Model</label>
                  <USelectMenu
                    :model-value="
                      (settingsStore.get('ollama.models') as Record<string, string>)?.commitDraft ??
                      ''
                    "
                    :items="ollamaOverrideItems"
                    value-key="value"
                    size="sm"
                    placeholder="Uses default model"
                    :loading="ollamaModelsLoading"
                    create-item
                    class="w-full"
                    @update:model-value="updateModelOverride('commitDraft', $event as string)"
                  />
                </div>
              </div>
            </div>
          </div>
        </UCard>

        <UCard v-show="vis('agents.httpAgentic.temperature')">
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="type-item-title">Chat agent temperature</label>
              <span class="text-xs text-muted tabular-nums">{{ temperature.toFixed(1) }}</span>
            </div>
            <USlider
              v-model="temperature"
              :min="0"
              :max="2"
              :step="0.1"
              size="sm"
            />
            <p class="text-xs text-muted mt-2">
              Sampling temperature for the local chat agent (Ollama / OpenRouter / Kimi tool loop).
              Lower is more focused and deterministic — better for reliable tool use; raise it for
              more varied prose. Does not affect Insights, tab-naming, or commit-draft features.
              Default: 0.3
            </p>

            <div
              v-show="vis('ollama.numCtx')"
              class="mt-4 pt-4 border-t border-default"
            >
              <label class="block type-item-title mb-1">Ollama context window (num_ctx)</label>
              <UInput
                :model-value="numCtx"
                type="number"
                size="sm"
                :min="2048"
                :max="131072"
                :step="1024"
                class="w-40"
                @update:model-value="setNumCtx($event)"
              />
              <p class="text-xs text-muted mt-1">
                Tokens of context the local agent keeps. The model default is often just 4096 — too
                small once the tools, system prompt, and a few turns stack up, which makes the agent
                forget earlier messages mid-conversation. Larger windows use more memory. Default:
                8192
              </p>
            </div>
          </div>
        </UCard>
      </div>
    </SettingsSection>

    <SettingsSection
      label="OpenRouter"
      description="HTTP model gateway. API key is stored encrypted via the OS keyring when available."
    >
      <UAlert
        v-if="secretsStatus && !secretsStatus.encryptionAvailable"
        class="mb-4"
        :color="secretsStatus.plaintextFallbackAllowed ? 'warning' : 'error'"
        variant="subtle"
        icon="i-lucide-shield-alert"
        :title="
          secretsStatus.plaintextFallbackAllowed
            ? 'OS keyring unavailable — keys will be stored in plaintext'
            : 'OS keyring unavailable — keys cannot be saved'
        "
        :description="
          secretsStatus.plaintextFallbackAllowed
            ? 'Electron safeStorage has no keyring on this machine (common on Linux). Keys are prefixed and written to settings.json. Turn off plaintext fallback below to refuse saving.'
            : 'Enable plaintext fallback below, or set up a system keyring (GNOME Keyring / KWallet) so keys can be encrypted at rest.'
        "
      />
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('openrouter.apiKey')">
            <label class="block type-item-title mb-1">API Key</label>
            <SecretInput secret-key="openrouter.apiKey" />
            <p class="text-xs text-muted mt-1">
              From
              <a
                href="https://openrouter.ai/keys"
                class="underline underline-offset-2"
                @click.prevent="openKeysPage('https://openrouter.ai/keys')"
                >openrouter.ai/keys</a
              >. Never shown back after save.
            </p>
          </div>
          <div v-show="vis('openrouter.baseUrl')">
            <label class="block type-item-title mb-1">Base URL</label>
            <UInput
              :model-value="settingsStore.get('openrouter.baseUrl') as string"
              size="sm"
              type="url"
              placeholder="https://openrouter.ai/api/v1"
              @update:model-value="settingsStore.set('openrouter.baseUrl', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: https://openrouter.ai/api/v1</p>
          </div>
          <div v-show="vis('openrouter.referer')">
            <label class="block type-item-title mb-1">HTTP-Referer</label>
            <UInput
              :model-value="settingsStore.get('openrouter.referer') as string"
              size="sm"
              type="url"
              placeholder="https://kleron.app"
              @update:model-value="settingsStore.set('openrouter.referer', $event)"
            />
            <p class="text-xs text-muted mt-1">
              Optional. Identifies Kleron in OpenRouter app rankings. Pair with a title if using
              localhost.
            </p>
          </div>
          <div v-show="vis('openrouter.title')">
            <label class="block type-item-title mb-1">App Title</label>
            <UInput
              :model-value="settingsStore.get('openrouter.title') as string"
              size="sm"
              placeholder="Kleron"
              @update:model-value="settingsStore.set('openrouter.title', $event)"
            />
            <p class="text-xs text-muted mt-1">
              Optional X-Title header for OpenRouter attribution. Default: Kleron
            </p>
          </div>
        </div>
      </UCard>
    </SettingsSection>

    <SettingsSection
      label="Vercel AI Gateway"
      description="HTTP model gateway. API key is stored encrypted via the OS keyring when available."
    >
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('vercelGateway.apiKey')">
            <label class="block type-item-title mb-1">API Key</label>
            <SecretInput secret-key="vercelGateway.apiKey" />
            <p class="text-xs text-muted mt-1">
              From your Vercel dashboard →
              <a
                href="https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys"
                class="underline underline-offset-2"
                @click.prevent="
                  openKeysPage('https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys')
                "
                >AI Gateway → API Keys</a
              >. Never shown back after save.
            </p>
          </div>
          <div v-show="vis('vercelGateway.baseUrl')">
            <label class="block type-item-title mb-1">Base URL</label>
            <UInput
              :model-value="settingsStore.get('vercelGateway.baseUrl') as string"
              size="sm"
              type="url"
              placeholder="https://ai-gateway.vercel.sh/v1"
              @update:model-value="settingsStore.set('vercelGateway.baseUrl', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: https://ai-gateway.vercel.sh/v1</p>
          </div>
        </div>
      </UCard>
    </SettingsSection>

    <SettingsSection
      label="Decisions (Jev)"
      description="TypeSafe's Jev model answers typed questions (choice / score / yes-no) for features such as delegate routing. The first transport with a key that answers in time wins."
    >
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('typesafe.apiKey')">
            <label class="block type-item-title mb-1">TypeSafe API Key</label>
            <SecretInput secret-key="typesafe.apiKey" />
            <p class="text-xs text-muted mt-1">
              For calling TypeSafe directly. Vercel AI Gateway and OpenRouter reuse their keys
              above. Never shown back after save.
            </p>
          </div>
          <div v-show="vis('decision.transports')">
            <label class="block type-item-title mb-1">Transport Order</label>
            <div class="space-y-1">
              <div
                v-for="(row, i) in decisionTransportRows"
                :key="row.id"
                class="flex items-center gap-2"
              >
                <USwitch
                  :model-value="row.enabled"
                  size="sm"
                  @update:model-value="toggleDecisionTransport(row.id, $event)"
                />
                <span
                  class="text-sm flex-1"
                  :class="row.enabled ? '' : 'text-muted'"
                >
                  {{ row.label }}
                </span>
                <UBadge
                  :color="row.keyed ? 'success' : 'neutral'"
                  variant="subtle"
                  size="sm"
                >
                  {{ row.keyed ? 'Key set' : 'No key' }}
                </UBadge>
                <UButton
                  label="Test"
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :loading="decisionTesting === row.id"
                  :disabled="!row.keyed || (decisionTesting !== null && decisionTesting !== row.id)"
                  @click="runDecisionTest(row.id)"
                />
                <UButton
                  icon="i-lucide-arrow-up"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Move up"
                  :disabled="!row.enabled || i === 0"
                  @click="moveDecisionTransport(row.id, -1)"
                />
                <UButton
                  icon="i-lucide-arrow-down"
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  aria-label="Move down"
                  :disabled="!row.enabled || i === decisionTransports.length - 1"
                  @click="moveDecisionTransport(row.id, 1)"
                />
              </div>
            </div>
            <p class="text-xs text-muted mt-1">
              Tried top to bottom. Transports without a key are skipped. A row's Test checks only
              that transport, allowing up to 20 s.
            </p>
            <div class="flex items-center gap-2 mt-3">
              <UButton
                label="Test routing"
                icon="i-lucide-route"
                size="sm"
                color="neutral"
                variant="outline"
                :loading="decisionTesting === 'all'"
                :disabled="decisionTesting !== null && decisionTesting !== 'all'"
                @click="runDecisionTest()"
              />
              <span class="text-xs text-muted">
                Sends one sample decision through the order above with the timeout below, just as a
                real decision would.
              </span>
            </div>
            <UAlert
              v-if="decisionTestView"
              class="mt-3"
              :color="decisionTestView.ok ? 'success' : 'error'"
              variant="subtle"
              :icon="decisionTestView.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
              :title="decisionTestView.title"
              close
              @update:open="decisionTestResult = null"
            >
              <template #description>
                <ul class="text-xs space-y-0.5">
                  <li
                    v-for="line in decisionTestView.lines"
                    :key="line"
                  >
                    {{ line }}
                  </li>
                </ul>
              </template>
            </UAlert>
          </div>
          <div v-show="vis('decision.timeoutMs')">
            <label class="block type-item-title mb-1">Timeout (ms)</label>
            <UInput
              :model-value="decisionTimeoutMs"
              type="number"
              size="sm"
              :min="250"
              :max="60000"
              :step="250"
              class="w-40"
              @update:model-value="setDecisionTimeoutMs($event)"
            />
            <p class="text-xs text-muted mt-1">
              How long one transport gets to answer. Jev is often fast (~250 ms) but sometimes takes
              5–18 s. A decision that is late is worth less than a local fallback. Default: 1500
            </p>
          </div>
          <div v-show="vis('decision.model')">
            <label class="block type-item-title mb-1">Model</label>
            <UInput
              :model-value="settingsStore.get('decision.model') as string"
              size="sm"
              placeholder="jev-latest"
              class="w-60"
              @update:model-value="settingsStore.set('decision.model', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: jev-latest</p>
          </div>
        </div>
      </UCard>
    </SettingsSection>

    <SettingsSection
      label="Kimi"
      description="Direct Moonshot API. API key is stored encrypted via the OS keyring when available."
    >
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('kimi.apiKey')">
            <label class="block type-item-title mb-1">API Key</label>
            <SecretInput secret-key="kimi.apiKey" />
            <p class="text-xs text-muted mt-1">Never shown back after save.</p>
          </div>
          <div v-show="vis('kimi.baseUrl')">
            <label class="block type-item-title mb-1">Base URL</label>
            <UInput
              :model-value="settingsStore.get('kimi.baseUrl') as string"
              size="sm"
              type="url"
              placeholder="https://api.moonshot.cn/v1"
              @update:model-value="settingsStore.set('kimi.baseUrl', $event)"
            />
            <p class="text-xs text-muted mt-1">
              Default: https://api.moonshot.cn/v1 (China). Use https://api.moonshot.ai/v1 for the
              international endpoint.
            </p>
          </div>
        </div>
      </UCard>
    </SettingsSection>

    <SettingsSection
      label="Antigravity"
      description="Google Cascade agent via the local Antigravity language server. No API key — auth rides your existing Antigravity IDE sign-in."
    >
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('antigravity.overrideIdeVersion')">
            <label class="block type-item-title mb-1">Override IDE Version</label>
            <UInput
              :model-value="settingsStore.get('antigravity.overrideIdeVersion') as string"
              size="sm"
              placeholder="Auto-detect installed version"
              @update:model-value="settingsStore.set('antigravity.overrideIdeVersion', $event)"
            />
            <p class="text-xs text-muted mt-1">
              Usually left blank. Only set this if the model picker shows a version-gated warning —
              Antigravity rejected this build as out of date.
            </p>
          </div>
          <div v-show="vis('antigravity.turnTimeoutMs')">
            <label class="block type-item-title mb-1">Turn Timeout (ms)</label>
            <UInput
              :model-value="antigravityTurnTimeoutMs"
              type="number"
              size="sm"
              :min="30000"
              :max="600000"
              :step="10000"
              class="w-40"
              @update:model-value="setAntigravityTurnTimeoutMs($event)"
            />
            <p class="text-xs text-muted mt-1">
              Wall-clock timeout for a single Cascade RPC call before it's treated as dead and
              retried. Default: 120000
            </p>
          </div>
          <div v-show="vis('antigravity.backgroundWaitMaxSeconds')">
            <label class="block type-item-title mb-1">Background Wait Max (seconds)</label>
            <UInput
              :model-value="antigravityBackgroundWaitMaxSeconds"
              type="number"
              size="sm"
              :min="0"
              :max="7200"
              :step="60"
              class="w-40"
              @update:model-value="setAntigravityBackgroundWaitMaxSeconds($event)"
            />
            <p class="text-xs text-muted mt-1">
              How long a Gemini turn that ended with timers, background commands, or subagents still
              running stays parked so the chat can resume when they report back. 0 ends the turn
              immediately. Default: 900
            </p>
          </div>
        </div>
      </UCard>
    </SettingsSection>

    <SettingsSection
      label="Secret storage"
      description="How provider API keys are stored on this machine."
    >
      <UCard>
        <div v-show="vis('secrets.allowPlaintextFallback')">
          <div class="flex items-center justify-between gap-4">
            <div>
              <label class="block type-item-title mb-1">Allow plaintext fallback</label>
              <p class="text-xs text-muted">
                When the OS keyring is missing, store keys as prefixed plaintext in settings.json.
                Off refuses to save keys without encryption. Encrypted saves ignore this.
              </p>
            </div>
            <USwitch v-model="allowPlaintextFallback" />
          </div>
        </div>
      </UCard>
    </SettingsSection>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import type { SecretSettingKey, SecretsStatus } from '@shared/settings/secrets'
import {
  DECISION_TRANSPORT_IDS,
  type DecisionAnswer,
  type DecisionTestOutcome,
  type DecisionTransportId
} from '@shared/decision/types'
import SettingsSection from './SettingsSection.vue'
import SettingsOllamaModels from './SettingsOllamaModels.vue'
import SecretInput from './SecretInput.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const ollama = useOllamaModels()
const secretsStatus = ref<SecretsStatus | null>(null)
let unsubSecrets: (() => void) | null = null

onMounted(async () => {
  secretsStatus.value = await window.api.secretsStatus()
  unsubSecrets = window.api.onSecretsChanged((next) => {
    secretsStatus.value = next
  })
})

onUnmounted(() => {
  unsubSecrets?.()
})

const allowPlaintextFallback = computed<boolean>({
  get: () => settingsStore.get('secrets.allowPlaintextFallback') as boolean,
  set: (v) => settingsStore.set('secrets.allowPlaintextFallback', v)
})

function openKeysPage(url: string): void {
  void window.api.openExternal(url)
}

const temperature = computed<number>({
  get: () => settingsStore.get('agents.httpAgentic.temperature') as number,
  // USlider emits the value as a single-element array ([0.3]); unwrap to a scalar
  // so the schema's number validator accepts it.
  set: (v: number | number[]) =>
    settingsStore.set('agents.httpAgentic.temperature', Array.isArray(v) ? v[0] : v)
})

const numCtx = computed(() => settingsStore.get('ollama.numCtx') as number)

function setNumCtx(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('ollama.numCtx', Math.min(131072, Math.max(2048, n)))
}

const DECISION_TRANSPORT_META: Record<
  DecisionTransportId,
  { label: string; secretKey: SecretSettingKey }
> = {
  typesafe: { label: 'TypeSafe (direct)', secretKey: 'typesafe.apiKey' },
  'vercel-gateway': { label: 'Vercel AI Gateway', secretKey: 'vercelGateway.apiKey' },
  openrouter: { label: 'OpenRouter', secretKey: 'openrouter.apiKey' }
}

const decisionTransports = computed(
  () => (settingsStore.get('decision.transports') as DecisionTransportId[]) ?? []
)

// Enabled transports in their configured order, then the disabled ones.
const decisionTransportRows = computed(() => {
  const enabled = decisionTransports.value.filter((id) => id in DECISION_TRANSPORT_META)
  const disabled = DECISION_TRANSPORT_IDS.filter((id) => !enabled.includes(id))
  return [...enabled, ...disabled].map((id) => ({
    id,
    label: DECISION_TRANSPORT_META[id].label,
    enabled: enabled.includes(id),
    keyed: secretsStatus.value?.configured[DECISION_TRANSPORT_META[id].secretKey] === true
  }))
})

function toggleDecisionTransport(id: DecisionTransportId, on: boolean): void {
  const current = decisionTransports.value.filter((t) => t !== id)
  settingsStore.set('decision.transports', on ? [...current, id] : current)
}

function moveDecisionTransport(id: DecisionTransportId, delta: -1 | 1): void {
  const next = [...decisionTransports.value]
  const from = next.indexOf(id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= next.length) return
  ;[next[from], next[to]] = [next[to], next[from]]
  settingsStore.set('decision.transports', next)
}

const decisionTesting = ref<DecisionTransportId | 'all' | null>(null)
const decisionTestResult = ref<{
  scope: DecisionTransportId | 'all'
  outcome: DecisionTestOutcome
} | null>(null)

async function runDecisionTest(transport?: DecisionTransportId): Promise<void> {
  const scope = transport ?? 'all'
  decisionTesting.value = scope
  decisionTestResult.value = null
  try {
    decisionTestResult.value = { scope, outcome: await window.api.decisionTest(transport) }
  } catch (err) {
    decisionTestResult.value = {
      scope,
      outcome: {
        failures: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  } finally {
    decisionTesting.value = null
  }
}

function formatDecisionAnswer(id: string, a: DecisionAnswer): string {
  if (a.type === 'choice')
    return `${id}: ${a.choice} (${Math.round(a.confidence * 100)}% confident)`
  if (a.type === 'score') return `${id}: level ${a.level} (score ${a.score.toFixed(2)})`
  return `${id}: ${Math.round(a.probability * 100)}% yes`
}

const decisionTestView = computed(() => {
  const test = decisionTestResult.value
  if (!test) return null
  const { outcome, scope } = test
  const label = (id: DecisionTransportId): string => DECISION_TRANSPORT_META[id].label
  const failureLines = outcome.failures.map(
    (f) => `${label(f.transport)} failed (${f.code}): ${f.message}`
  )
  const r = outcome.result
  if (!r) {
    return {
      ok: false,
      title: scope === 'all' ? 'No transport answered' : `${label(scope)} did not answer`,
      lines: outcome.error ? [outcome.error, ...failureLines] : failureLines
    }
  }
  return {
    ok: true,
    title: `Answered by ${label(r.transport)} in ${r.durationMs} ms (model ${r.model})`,
    lines: [
      ...failureLines,
      ...Object.entries(r.answers).map(([id, a]) => formatDecisionAnswer(id, a)),
      [
        r.usage ? `${r.usage.inputTokens} input tokens` : null,
        r.costUsd !== undefined ? `$${r.costUsd.toFixed(6)}` : 'cost not reported'
      ]
        .filter(Boolean)
        .join(' · ')
    ]
  }
})

const decisionTimeoutMs = computed(() => settingsStore.get('decision.timeoutMs') as number)

function setDecisionTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('decision.timeoutMs', Math.min(60_000, Math.max(250, n)))
}

const antigravityTurnTimeoutMs = computed(
  () => settingsStore.get('antigravity.turnTimeoutMs') as number
)

function setAntigravityTurnTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('antigravity.turnTimeoutMs', Math.min(600_000, Math.max(30_000, n)))
}

const antigravityBackgroundWaitMaxSeconds = computed(
  () => settingsStore.get('antigravity.backgroundWaitMaxSeconds') as number
)

function setAntigravityBackgroundWaitMaxSeconds(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('antigravity.backgroundWaitMaxSeconds', Math.min(7200, Math.max(0, n)))
}

// The installed-model list is owned by the shared composable, so the override
// dropdowns here, the model manager, and the chat brand menu all reflect
// installs/updates/deletes from a single source of truth.
const ollamaModelsLoading = ollama.installedLoading
const ollamaModels = computed(() => ollama.installed.value.map((m) => m.name))

const ollamaModelItems = computed(() => ollamaModels.value.map((m) => ({ label: m, value: m })))

const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...ollamaModelItems.value
])

async function fetchOllamaModels(): Promise<void> {
  await ollama.listInstalled()
}

function updateModelOverride(feature: string, value: string): void {
  const current = (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
  const updated = { ...current }
  if (value.trim()) {
    updated[feature] = value.trim()
  } else {
    delete updated[feature]
  }
  settingsStore.set('ollama.models', updated)
}

defineExpose({ fetchOllamaModels, ollamaModels, ollamaModelsLoading })
</script>
