<template>
  <SettingsSection section="agents">
    <div
      v-show="anyVis('agents.planFlow.enabled', 'agents.showBackgroundTasks')"
      class="space-y-6"
    >
      <UFormField
        v-show="vis('agents.planFlow.enabled')"
        :label="label('agents.planFlow.enabled')"
        description="Generalize plan mode to agents like Codex — prompt-enforced read-only planning plus a blocking plan-approval card via kleron_propose_plan."
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.planFlow.enabled" />
        </template>
        <USwitch v-model="agentsPlanFlowEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.showBackgroundTasks')"
        :label="label('agents.showBackgroundTasks')"
        description="List an agent's in-flight background tasks (run_in_background Bash, sub-agents) on its Agents-panel run card."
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
          description="Send prompts to Claude Code over a persistent --input-format stream-json session instead of one run per message. Experimental."
        >
          <USwitch v-model="chatClaudeStreamInput" />
        </UFormField>
        <UFormField
          v-show="vis('chat.claudeStreamReplies')"
          :label="label('chat.claudeStreamReplies')"
          description="Show Claude's reply as it is written instead of when each block is finished. Turn off if long replies make the chat feel slow. Takes effect right away."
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
          description="Minutes of inactivity before a Claude session is considered idle. A new session ID is issued on the next send."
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
          description="Pass --strict-mcp-config to Claude sessions so only Kleron's MCP server loads, ignoring your user/project MCP configs (hermetic runs)."
        >
          <USwitch v-model="agentsMcpStrictClaudeConfig" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="vis('chat.codexMultiTurn')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Codex &amp; Cursor</p>
      <div class="space-y-6">
        <UFormField
          :label="label('chat.codexMultiTurn')"
          description="Keep chat context across turns by resuming the agent's session (`codex exec resume` for Codex). Off → each message is an independent one-shot run."
        >
          <USwitch v-model="chatCodexMultiTurn" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'antigravity.enabled',
          'antigravity.chatTransport',
          'antigravity.status',
          'antigravity.overrideIdeVersion',
          'antigravity.turnTimeoutMs',
          'antigravity.backgroundWaitMaxSeconds',
          'antigravity.endCommandsOnClose',
          'antigravity.transport',
          'antigravity.apiAuth',
          'antigravity.geminiApiKey'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-1">Antigravity</p>
      <p
        v-if="antigravityChatTransport === 'acp'"
        class="text-xs text-muted mb-4"
      >
        Gemini chat through Google's own Antigravity CLI (<code>agy acp</code>), one process per
        chat. <code>agy</code> owns your Google sign-in; Kleron never sees a token.
      </p>
      <p
        v-else
        class="text-xs text-muted mb-4"
      >
        Google Cascade agent via the local Antigravity language server. No API key — auth rides your
        existing Antigravity IDE sign-in.
      </p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('antigravity.enabled')"
          :label="label('antigravity.enabled')"
          description="Off by default. Off hides Antigravity from every model picker, and Kleron never starts agy or looks for the Antigravity language server."
        >
          <UAlert
            v-if="antigravityChatTransport === 'acp'"
            color="info"
            variant="subtle"
            icon="i-lucide-info"
            title="Subscription chat isn't in Google's published docs yet"
            description="Google documents ACP clients like Kleron, and a Gemini API key is the documented way to use one. Chat on your Google subscription works through agy, but Google's docs don't yet say it's allowed for third-party clients. Google may also have humans review your Interactions and use them to train its models."
            class="mb-3"
          />
          <UAlert
            v-else
            color="warning"
            variant="subtle"
            icon="i-lucide-shield-alert"
            title="This breaches Google's terms"
            description="Using Antigravity through third-party software like Kleron breaches Google's terms of service and can get your Antigravity and Gemini accounts suspended. Google may also have humans review your Interactions and use them to train its models, even with telemetry off. Turn this on only if you accept that risk."
            class="mb-3"
          />
          <USwitch v-model="antigravityEnabled" />
        </UFormField>
        <UFormField
          v-show="antigravityEnabled && vis('antigravity.chatTransport')"
          :label="label('antigravity.chatTransport')"
          description="How a new Gemini chat reaches Google. A running chat keeps its transport until it ends."
        >
          <USelect
            v-model="antigravityChatTransport"
            :items="ANTIGRAVITY_CHAT_TRANSPORT_ITEMS"
            value-key="value"
            class="w-72"
          />
          <p
            v-if="antigravityChatTransport === 'cascade'"
            class="text-xs text-warning mt-2"
          >
            Cascade breaches Google's terms and will be removed. Switch back to agy ACP to stay on
            Google's own CLI.
          </p>
        </UFormField>
        <UFormField
          v-show="
            antigravityEnabled && antigravityChatTransport === 'acp' && vis('antigravity.status')
          "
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
          v-show="
            antigravityEnabled &&
            antigravityChatTransport === 'cascade' &&
            vis('antigravity.overrideIdeVersion')
          "
          :label="label('antigravity.overrideIdeVersion')"
          description="Usually left blank. Only set this if the model picker shows a version-gated warning — Antigravity rejected this build as out of date."
        >
          <UInput
            :model-value="settingsStore.get('antigravity.overrideIdeVersion') as string"
            placeholder="Auto-detect installed version"
            class="w-64"
            @update:model-value="settingsStore.set('antigravity.overrideIdeVersion', $event)"
          />
        </UFormField>
        <UFormField
          v-show="antigravityEnabled && vis('antigravity.turnTimeoutMs')"
          :label="label('antigravity.turnTimeoutMs')"
          :description="
            antigravityChatTransport === 'acp'
              ? 'How long a Gemini turn may go without progress before Kleron cancels it. Default: 120000'
              : 'Wall-clock timeout for a single Cascade RPC call before it\'s treated as dead and retried. Default: 120000'
          "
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
          v-show="
            antigravityEnabled &&
            antigravityChatTransport === 'cascade' &&
            vis('antigravity.backgroundWaitMaxSeconds')
          "
          :label="label('antigravity.backgroundWaitMaxSeconds')"
          description="How long a Gemini turn that ended with timers, background commands, or subagents still running stays parked so the chat can resume when they report back. 0 ends the turn immediately. Default: 900"
        >
          <UInput
            :model-value="antigravityBackgroundWaitMaxSeconds"
            type="number"
            :min="0"
            :max="7200"
            :step="60"
            class="w-40"
            @update:model-value="setAntigravityBackgroundWaitMaxSeconds($event)"
          />
        </UFormField>
        <UFormField
          v-show="
            antigravityEnabled &&
            antigravityChatTransport === 'cascade' &&
            vis('antigravity.endCommandsOnClose')
          "
          :label="label('antigravity.endCommandsOnClose')"
          description="When a Gemini chat's session ends (you close its tab, delete it, switch its model, or it idles out), also end the background commands it started. Off leaves them running, which is what a dev server or a long build expects. The Stop button always ends them."
        >
          <USwitch v-model="antigravityEndCommandsOnClose" />
        </UFormField>
        <UFormField
          v-show="
            antigravityEnabled &&
            antigravityChatTransport === 'cascade' &&
            vis('antigravity.transport')
          "
          :label="label('antigravity.transport')"
          description="Auto follows a Gemini turn through the language server's push updates, so text appears as it's written and tool cards update at once, and falls back to polling if the stream is unavailable. Poll never subscribes. Applies from the next turn."
        >
          <USelect
            v-model="antigravityTransport"
            :items="ANTIGRAVITY_TRANSPORT_ITEMS"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('antigravity.apiAuth')"
          :label="label('antigravity.apiAuth')"
          description="How Kleron signs Google's agy CLI in. Google uses the sign-in agy already has: your subscription, which runs chat only, since its terms don't allow delegates. A Gemini API key or Vertex runs chat and Gemini delegates. Kleron never runs a delegate on your subscription: if agy falls back to it, the job is stopped. Needs the Antigravity CLI (agy) installed."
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
          description="A Gemini Developer API key from AI Studio. Chats and delegates bill the key's project."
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
          description="How long a Kiro prompt may go without settling while the process is still alive before Kleron cancels it and reports a stall. Default: 120000"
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
          description="Minutes a chat's Kiro process may sit idle before Kleron stops it to free memory. The next message resumes the same Kiro session. Default: 30"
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
          :description="`Sampling temperature (${temperature.toFixed(1)}). Lower is more focused and deterministic — better for reliable tool use; raise it for more varied prose. Does not affect Insights, tab-naming, or commit-draft features. Default: 0.3`"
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
          description="Tokens of context the local agent keeps with Ollama models. The model default is often just 4096 — too small once the tools, system prompt, and a few turns stack up, which makes the agent forget earlier messages mid-conversation. Larger windows use more memory. Default: 16384"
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
          description="How long Ollama keeps the model in memory after a request. Longer avoids the reload wait before the next turn or delegate job; shorter frees GPU memory sooner. Switching back to the Ollama default applies the next time the model loads. Default: Ollama's own setting (5 minutes)"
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

const { vis, anyVis, label } = useSettingsFields(props)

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

const antigravityBackgroundWaitMaxSeconds = computed(
  () => settingsStore.get('antigravity.backgroundWaitMaxSeconds') as number
)

function setAntigravityBackgroundWaitMaxSeconds(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('antigravity.backgroundWaitMaxSeconds', Math.min(7200, Math.max(0, n)))
}

const antigravityEndCommandsOnClose = computed({
  get: () => settingsStore.get('antigravity.endCommandsOnClose') as boolean,
  set: (v: boolean) => settingsStore.set('antigravity.endCommandsOnClose', v)
})

const ANTIGRAVITY_TRANSPORT_ITEMS: { label: string; value: 'auto' | 'poll'; icon: string }[] = [
  { label: 'Auto (push, poll fallback)', value: 'auto', icon: 'i-lucide-radio' },
  { label: 'Poll only', value: 'poll', icon: 'i-lucide-timer-reset' }
]

const antigravityTransport = computed({
  get: () => settingsStore.get('antigravity.transport') as 'auto' | 'poll',
  set: (v: 'auto' | 'poll') => settingsStore.set('antigravity.transport', v)
})

type AntigravityApiAuth = 'google' | 'api-key' | 'vertex'
const ANTIGRAVITY_API_AUTH_ITEMS: { label: string; value: AntigravityApiAuth; icon: string }[] = [
  { label: 'Google (chat only)', value: 'google', icon: 'simple-icons:google' },
  { label: 'Gemini API key', value: 'api-key', icon: 'i-lucide-key-round' },
  { label: 'Vertex (ADC)', value: 'vertex', icon: 'i-lucide-cloud' }
]

type AntigravityChatTransport = 'acp' | 'cascade'
const ANTIGRAVITY_CHAT_TRANSPORT_ITEMS: {
  label: string
  value: AntigravityChatTransport
  icon: string
}[] = [
  { label: "agy ACP (Google's Antigravity CLI)", value: 'acp', icon: 'i-lucide-terminal' },
  { label: 'Cascade (language server, breaches terms)', value: 'cascade', icon: 'i-lucide-server' }
]

const antigravityChatTransport = computed({
  get: () => settingsStore.get('antigravity.chatTransport') as AntigravityChatTransport,
  set: (v: AntigravityChatTransport) => settingsStore.set('antigravity.chatTransport', v)
})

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
