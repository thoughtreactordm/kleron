<template>
  <SettingsSection section="agents">
    <div
      v-show="anyVis('agents.planFlow.enabled', 'agents.showBackgroundTasks')"
      class="space-y-6"
    >
      <UFormField
        v-show="vis('agents.planFlow.enabled')"
        :label="label('agents.planFlow.enabled')"
        :description="desc('agents.planFlow.enabled')"
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.planFlow.enabled" />
        </template>
        <USwitch v-model="agentsPlanFlowEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.showBackgroundTasks')"
        :label="label('agents.showBackgroundTasks')"
        :description="desc('agents.showBackgroundTasks')"
      >
        <USwitch v-model="agentsShowBackgroundTasks" />
      </UFormField>
    </div>

    <div
      v-show="
        anyVis(
          'chat.claudeStreamInput',
          'chat.claudeStreamReplies',
          'chat.claudeSessionIdleTimeoutMinutes',
          'agents.mcp.strictClaudeConfig'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Claude</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.claudeStreamInput')"
          :label="label('chat.claudeStreamInput')"
          :description="desc('chat.claudeStreamInput')"
        >
          <USwitch v-model="chatClaudeStreamInput" />
        </UFormField>
        <UFormField
          v-show="vis('chat.claudeStreamReplies')"
          :label="label('chat.claudeStreamReplies')"
          :description="desc('chat.claudeStreamReplies')"
        >
          <!-- Only persistent stream sessions can stream replies. -->
          <USwitch
            v-model="chatClaudeStreamReplies"
            :disabled="!chatClaudeStreamInput"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.claudeSessionIdleTimeoutMinutes')"
          :label="label('chat.claudeSessionIdleTimeoutMinutes')"
          :description="desc('chat.claudeSessionIdleTimeoutMinutes')"
        >
          <UInput
            v-model.number="chatClaudeSessionIdleTimeoutMinutes"
            type="number"
            :min="1"
            :max="480"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('agents.mcp.strictClaudeConfig')"
          :label="label('agents.mcp.strictClaudeConfig')"
          :description="desc('agents.mcp.strictClaudeConfig')"
        >
          <USwitch v-model="agentsMcpStrictClaudeConfig" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('chat.codexMultiTurn', 'chat.codexSandbox', 'chat.cursorSandbox')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-2">Codex &amp; Cursor</p>
      <p class="type-supporting text-muted mb-4">
        Your data: Cursor's terms say it won't use your content to train AI models, or let anyone
        else, unless you've explicitly agreed.
      </p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.codexMultiTurn')"
          :label="label('chat.codexMultiTurn')"
          :description="desc('chat.codexMultiTurn')"
        >
          <USwitch v-model="chatCodexMultiTurn" />
        </UFormField>
        <UFormField
          v-show="vis('chat.codexSandbox')"
          :label="label('chat.codexSandbox')"
          :description="desc('chat.codexSandbox')"
        >
          <USwitch v-model="chatCodexSandbox" />
        </UFormField>
        <UFormField
          v-show="vis('chat.cursorSandbox')"
          :label="label('chat.cursorSandbox')"
          :description="desc('chat.cursorSandbox')"
        >
          <USwitch v-model="chatCursorSandbox" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'antigravity.enabled',
          'antigravity.status',
          'antigravity.turnTimeoutMs',
          'antigravity.apiAuth',
          'antigravity.geminiApiKey'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-1">Antigravity</p>
      <p class="text-xs text-muted mb-4">
        Gemini chat through Google's own Antigravity CLI (<code>agy acp</code>), one process per
        chat. <code>agy</code> owns your Google sign-in; Kleron never sees a token.
      </p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('antigravity.enabled')"
          :label="label('antigravity.enabled')"
          :description="desc('antigravity.enabled')"
        >
          <UAlert
            color="info"
            variant="subtle"
            icon="i-lucide-info"
            title="Subscription chat isn't in Google's published docs yet"
            description="Google documents ACP clients like Kleron, and a Gemini API key is the documented way to use one. Chat on your Google subscription works through agy, but Google's docs don't yet say it's allowed for third-party clients. Google may also have humans review your Interactions and use them to train its models."
            class="mb-3"
          />
          <USwitch v-model="antigravityEnabled" />
        </UFormField>
        <UFormField
          v-show="antigravityEnabled && vis('antigravity.status')"
          label="Status"
        >
          <UAlert
            :color="agyStatus.color"
            variant="subtle"
            :icon="agyStatus.icon"
            :title="agyStatus.title"
            :description="agyStatus.description"
            :actions="[
              {
                label: 'Re-check',
                icon: 'i-lucide-refresh-cw',
                color: 'neutral',
                variant: 'outline',
                loading: antigravityModels.loading.value,
                onClick: recheckAgy
              }
            ]"
          />
          <p class="text-xs text-muted mt-2">
            Not signed in: run <code>agy</code> in a terminal and sign in with Google, or run
            <code>agy acp --login</code>. Kleron never passes a token or disguises itself to Google.
          </p>
        </UFormField>
        <UFormField
          v-show="antigravityEnabled && vis('antigravity.turnTimeoutMs')"
          :label="label('antigravity.turnTimeoutMs')"
          :description="desc('antigravity.turnTimeoutMs')"
        >
          <UInput
            :model-value="antigravityTurnTimeoutMs"
            type="number"
            :min="30000"
            :max="600000"
            :step="10000"
            class="w-40"
            @update:model-value="setAntigravityTurnTimeoutMs($event)"
          />
        </UFormField>
        <UFormField
          v-show="vis('antigravity.apiAuth')"
          :label="label('antigravity.apiAuth')"
          :description="desc('antigravity.apiAuth')"
        >
          <USelect
            v-model="antigravityApiAuth"
            :items="ANTIGRAVITY_API_AUTH_ITEMS"
            value-key="value"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="antigravityApiAuth === 'api-key' && vis('antigravity.geminiApiKey')"
          :label="label('antigravity.geminiApiKey')"
          :description="desc('antigravity.geminiApiKey')"
        >
          <SecretInput secret-key="antigravity.geminiApiKey" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('kiro.status', 'kiro.turnTimeoutMs', 'kiro.idleTimeoutMinutes')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-1">Kiro</p>
      <p class="text-xs text-muted mb-4">
        Kiro CLI over ACP, one process per chat. Auth rides your <code>kiro-cli login</code>; Kleron
        never reads Kiro's tokens.
      </p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('kiro.status')"
          label="Status"
        >
          <UAlert
            :color="kiroStatus.color"
            variant="subtle"
            :icon="kiroStatus.icon"
            :title="kiroStatus.title"
            :description="kiroStatus.description"
            :actions="[
              {
                label: 'Re-check',
                icon: 'i-lucide-refresh-cw',
                color: 'neutral',
                variant: 'outline',
                loading: capStore.isDetecting,
                onClick: () => capStore.refresh()
              }
            ]"
          />
          <p class="text-xs text-muted mt-2">
            Sign-in or connection trouble: run <code>kiro-cli login</code>, or
            <code>kiro-cli doctor</code> to diagnose. Kiro's content collection is on by default;
            Kleron leaves it alone, so change it in Kiro's own settings.
          </p>
        </UFormField>
        <UFormField
          v-show="vis('kiro.turnTimeoutMs')"
          :label="label('kiro.turnTimeoutMs')"
          :description="desc('kiro.turnTimeoutMs')"
        >
          <UInput
            :model-value="kiroTurnTimeoutMs"
            type="number"
            :min="30000"
            :max="600000"
            :step="10000"
            class="w-40"
            @update:model-value="setKiroTurnTimeoutMs($event)"
          />
        </UFormField>
        <UFormField
          v-show="vis('kiro.idleTimeoutMinutes')"
          :label="label('kiro.idleTimeoutMinutes')"
          :description="desc('kiro.idleTimeoutMinutes')"
        >
          <UInput
            :model-value="kiroIdleTimeoutMinutes"
            type="number"
            :min="1"
            :max="480"
            class="w-32"
            @update:model-value="setKiroIdleTimeoutMinutes($event)"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('agents.httpAgentic.temperature', 'ollama.numCtx', 'ollama.keepAlive')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-1">Local Agent Loop</p>
      <p class="text-xs text-muted mb-4">
        Kleron's own tool loop that drives Ollama, OpenRouter and Vercel AI Gateway models in chat.
      </p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('agents.httpAgentic.temperature')"
          :label="label('agents.httpAgentic.temperature')"
          :description="`${desc('agents.httpAgentic.temperature')} Now ${temperature.toFixed(1)}.`"
        >
          <USlider
            v-model="temperature"
            :min="0"
            :max="2"
            :step="0.1"
            class="w-64"
          />
        </UFormField>
        <UFormField
          v-show="vis('ollama.numCtx')"
          :label="label('ollama.numCtx')"
          :description="desc('ollama.numCtx')"
        >
          <UInput
            :model-value="numCtx"
            type="number"
            :min="2048"
            :max="131072"
            :step="1024"
            class="w-40"
            @update:model-value="setNumCtx($event)"
          />
        </UFormField>
        <UFormField
          v-show="vis('ollama.keepAlive')"
          :label="label('ollama.keepAlive')"
          :description="desc('ollama.keepAlive')"
        >
          <USelect
            v-model="keepAlive"
            :items="KEEP_ALIVE_ITEMS"
            value-key="value"
            class="w-64"
          />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { KIRO_MIN_VERSION } from '@shared/capabilities'
import { OLLAMA_KEEP_ALIVE_PRESETS } from '@shared/ollama'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import SecretInput from './SecretInput.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()

const agentsPlanFlowEnabled = computed({
  get: () => settingsStore.get('agents.planFlow.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.planFlow.enabled', v)
})

const agentsShowBackgroundTasks = computed({
  get: () => settingsStore.get('agents.showBackgroundTasks') as boolean,
  set: (v: boolean) => settingsStore.set('agents.showBackgroundTasks', v)
})

// ── Claude ────────────────────────────────────────────────────────────────────

const chatClaudeStreamInput = computed({
  get: () => settingsStore.get('chat.claudeStreamInput') as boolean,
  set: (v: boolean) => settingsStore.set('chat.claudeStreamInput', v)
})

const chatClaudeStreamReplies = computed({
  get: () => settingsStore.get('chat.claudeStreamReplies') as boolean,
  set: (v: boolean) => settingsStore.set('chat.claudeStreamReplies', v)
})

const chatClaudeSessionIdleTimeoutMinutes = computed({
  get: () => settingsStore.get('chat.claudeSessionIdleTimeoutMinutes') as number,
  set: (v: number) => settingsStore.set('chat.claudeSessionIdleTimeoutMinutes', v)
})

const agentsMcpStrictClaudeConfig = computed({
  get: () => settingsStore.get('agents.mcp.strictClaudeConfig') as boolean,
  set: (v: boolean) => settingsStore.set('agents.mcp.strictClaudeConfig', v)
})

// ── Codex & Cursor ────────────────────────────────────────────────────────────

const chatCodexMultiTurn = computed({
  get: () => settingsStore.get('chat.codexMultiTurn') as boolean,
  set: (v: boolean) => settingsStore.set('chat.codexMultiTurn', v)
})

const chatCodexSandbox = computed({
  get: () => settingsStore.get('chat.codexSandbox') as boolean,
  set: (v: boolean) => settingsStore.set('chat.codexSandbox', v)
})

const chatCursorSandbox = computed({
  get: () => settingsStore.get('chat.cursorSandbox') as boolean,
  set: (v: boolean) => settingsStore.set('chat.cursorSandbox', v)
})

// ── Antigravity ───────────────────────────────────────────────────────────────

// The informed opt-in (WS40-2); the runtime settings below only show while it's on.
const antigravityEnabled = computed({
  get: () => settingsStore.get('antigravity.enabled') === true,
  set: (v: boolean) => settingsStore.set('antigravity.enabled', v)
})

const antigravityTurnTimeoutMs = computed(
  () => settingsStore.get('antigravity.turnTimeoutMs') as number
)

function setAntigravityTurnTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('antigravity.turnTimeoutMs', Math.min(600_000, Math.max(30_000, n)))
}

type AntigravityApiAuth = 'google' | 'api-key' | 'vertex'
const ANTIGRAVITY_API_AUTH_ITEMS: { label: string; value: AntigravityApiAuth; icon: string }[] = [
  { label: 'Google (chat only)', value: 'google', icon: 'simple-icons:google' },
  { label: 'Gemini API key', value: 'api-key', icon: 'i-lucide-key-round' },
  { label: 'Vertex (ADC)', value: 'vertex', icon: 'i-lucide-cloud' }
]

const antigravityModels = useAntigravityModels()

/** What agy ACP reported: installed, signed in, and on which plan. */
const agyStatus = computed(() => {
  const { health, account, models, loading } = antigravityModels
  if (loading.value && !models.value.length) {
    return {
      color: 'neutral' as const,
      icon: 'i-lucide-loader',
      title: 'Checking agy…',
      description: undefined
    }
  }
  if (health.value.state === 'degraded') {
    const notInstalled = health.value.reason === 'not-installed'
    return {
      color: (notInstalled ? 'neutral' : 'warning') as 'neutral' | 'warning',
      icon: notInstalled ? 'i-lucide-circle-x' : 'i-lucide-circle-alert',
      title:
        health.value.reason === 'not-installed'
          ? 'agy not found'
          : health.value.reason === 'not-signed-in'
            ? 'agy is not signed in'
            : "Couldn't reach agy",
      description: health.value.detail
    }
  }
  if (!account.value) {
    return {
      color: 'neutral' as const,
      icon: 'i-lucide-circle-help',
      title: 'Not checked yet',
      description: 'Re-check to start agy once and read its sign-in and models.'
    }
  }
  const { signIn, plan } = account.value
  const how =
    signIn === 'google' ? 'Google sign-in' : signIn === 'api-key' ? 'Gemini API key' : 'Vertex'
  return {
    color: 'success' as const,
    icon: 'i-lucide-circle-check',
    title: plan ? `${how} · ${plan}` : how,
    description: `${models.value.length} models available.`
  }
})

async function recheckAgy(): Promise<void> {
  await antigravityModels.listModels(true)
}

const antigravityApiAuth = computed({
  get: () => settingsStore.get('antigravity.apiAuth') as AntigravityApiAuth,
  set: (v: AntigravityApiAuth) => settingsStore.set('antigravity.apiAuth', v)
})

// ── Kiro ──────────────────────────────────────────────────────────────────────

const kiroStatus = computed(() => {
  const result = capStore.result('cli.kiro')
  if (!result) {
    return {
      color: 'neutral' as const,
      icon: 'i-lucide-loader',
      title: 'Checking for kiro-cli…',
      description: undefined
    }
  }
  if (result.available) {
    return {
      color: 'success' as const,
      icon: 'i-lucide-circle-check',
      title: result.version ? `kiro-cli ${result.version} detected` : 'kiro-cli detected',
      description: undefined
    }
  }
  if (result.version) {
    return {
      color: 'warning' as const,
      icon: 'i-lucide-circle-alert',
      title: `kiro-cli ${result.version} is too old`,
      description: capStore.hintFor('cli.kiro')
    }
  }
  return {
    color: 'neutral' as const,
    icon: 'i-lucide-circle-x',
    title: 'kiro-cli not found',
    description: `Install Kiro CLI ${KIRO_MIN_VERSION} or newer and sign in with \`kiro-cli login\`, then re-check.`
  }
})

const kiroTurnTimeoutMs = computed(() => settingsStore.get('kiro.turnTimeoutMs') as number)

function setKiroTurnTimeoutMs(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('kiro.turnTimeoutMs', Math.min(600_000, Math.max(30_000, n)))
}

const kiroIdleTimeoutMinutes = computed(
  () => settingsStore.get('kiro.idleTimeoutMinutes') as number
)

function setKiroIdleTimeoutMinutes(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('kiro.idleTimeoutMinutes', Math.min(480, Math.max(1, n)))
}

// ── Local agent loop ──────────────────────────────────────────────────────────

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

const KEEP_ALIVE_ITEMS = [...OLLAMA_KEEP_ALIVE_PRESETS]

const keepAlive = computed<string>({
  get: () => settingsStore.get('ollama.keepAlive') as string,
  set: (v: string) => settingsStore.set('ollama.keepAlive', v)
})
</script>
