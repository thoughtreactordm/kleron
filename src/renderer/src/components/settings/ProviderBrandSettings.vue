<template>
  <!-- One brand's page in Settings → Providers (spec-settings-providers PR7, PR8, PR11,
       PR12): the Account row first, then the brand's own settings, then its note. -->
  <div class="space-y-1">
    <!-- Antigravity is opt-in: its switch comes before everything else, and the rest of
         the page only shows while it is on. -->
    <UFormField
      v-if="brand === 'antigravity'"
      :id="settingRowId('antigravity.enabled')"
      :label="label('antigravity.enabled')"
      :description="desc('antigravity.enabled')"
    >
      <USwitch v-model="antigravityEnabled" />
    </UFormField>

    <UFormField
      v-if="brand !== 'antigravity' || antigravityEnabled"
      label="Account"
    >
      <template #description>
        <span
          v-if="status.detail"
          class="block"
          >{{ status.detail }}</span
        >
        <span class="block text-dimmed">{{ ACCOUNT_NOTE[brand] }}</span>
      </template>
      <div class="flex items-center justify-end gap-2">
        <UButton
          v-if="status.action"
          :label="status.action"
          icon="i-lucide-log-in"
          size="xs"
          color="warning"
          variant="subtle"
          @click="fix"
        />
        <StatusDot :status="status.dot" />
        <span class="text-sm whitespace-nowrap">{{ status.text }}</span>
        <UTooltip text="Re-check">
          <UButton
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="checking"
            :aria-label="`Re-check ${def?.name ?? brand}`"
            @click="check"
          />
        </UTooltip>
      </div>
    </UFormField>

    <!-- ── Claude ─────────────────────────────────────────────────────────── -->
    <template v-if="brand === 'claude'">
      <UFormField
        :id="settingRowId('usage.readLogin.claude')"
        :label="label('usage.readLogin.claude')"
        :description="`${desc('usage.readLogin.claude')} ${LOGIN_DISCLOSURE}`"
      >
        <USwitch v-model="readLoginClaude" />
      </UFormField>

      <p class="type-section-label text-muted pt-6">API credits</p>
      <p class="text-xs text-muted pb-1">
        A Claude Console key, separate from your Claude subscription. Chats keep the subscription;
        Familiar runs set to API credits spend from it, up to each project access's daily cap.
      </p>
      <UFormField
        :id="settingRowId('anthropic.apiKey')"
        :label="label('anthropic.apiKey')"
        :description="desc('anthropic.apiKey')"
      >
        <SecretInput secret-key="anthropic.apiKey" />
      </UFormField>

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <UFormField
        :id="settingRowId('chat.claudeStreamInput')"
        :label="label('chat.claudeStreamInput')"
        :description="desc('chat.claudeStreamInput')"
      >
        <USwitch v-model="claudeStreamInput" />
      </UFormField>
      <UFormField
        :id="settingRowId('chat.claudeStreamReplies')"
        :label="label('chat.claudeStreamReplies')"
        :description="desc('chat.claudeStreamReplies')"
      >
        <!-- Only persistent stream sessions can stream replies. -->
        <USwitch
          v-model="claudeStreamReplies"
          :disabled="!claudeStreamInput"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('chat.claudeSessionIdleTimeoutMinutes')"
        :label="label('chat.claudeSessionIdleTimeoutMinutes')"
        :description="desc('chat.claudeSessionIdleTimeoutMinutes')"
      >
        <UInputNumber
          v-model="claudeIdleMinutes"
          :min="1"
          :max="480"
          class="w-32"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('agents.mcp.strictClaudeConfig')"
        :label="label('agents.mcp.strictClaudeConfig')"
        :description="desc('agents.mcp.strictClaudeConfig')"
      >
        <USwitch v-model="strictClaudeConfig" />
      </UFormField>
    </template>

    <!-- ── Codex ──────────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'openai'">
      <UFormField
        :id="settingRowId('usage.readLogin.codex')"
        :label="label('usage.readLogin.codex')"
        :description="`${desc('usage.readLogin.codex')} ${CODEX_DISCLOSURE}`"
      >
        <USwitch v-model="readLoginCodex" />
      </UFormField>

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <UFormField
        :id="settingRowId('chat.codexMultiTurn')"
        :label="label('chat.codexMultiTurn')"
        :description="desc('chat.codexMultiTurn')"
      >
        <USwitch v-model="codexMultiTurn" />
      </UFormField>
      <UFormField
        :id="settingRowId('chat.codexSandbox')"
        :label="label('chat.codexSandbox')"
        :description="desc('chat.codexSandbox')"
      >
        <USwitch v-model="codexSandbox" />
      </UFormField>
    </template>

    <!-- ── Cursor ─────────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'cursor'">
      <UFormField
        v-if="cursorMissing"
        label="Install"
        description="Installs the Cursor `agent` CLI. Run it in a terminal, then Re-check."
      >
        <div class="flex items-center justify-end gap-1">
          <code class="text-xs text-muted bg-elevated rounded px-2 py-1 truncate max-w-72">{{
            CURSOR_INSTALL
          }}</code>
          <UTooltip text="Copy">
            <UButton
              icon="i-lucide-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Copy the install command"
              @click="copyCursorInstall"
            />
          </UTooltip>
        </div>
      </UFormField>
    </template>

    <!-- ── Antigravity ────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'antigravity' && antigravityEnabled">
      <!-- Sign in with sits beside Account (PR7): it decides what agy can reach. -->
      <UFormField
        :id="settingRowId('antigravity.apiAuth')"
        :label="label('antigravity.apiAuth')"
        :description="API_AUTH_REACH[antigravityApiAuth]"
      >
        <USelect
          v-model="antigravityApiAuth"
          :items="ANTIGRAVITY_API_AUTH_ITEMS"
          value-key="value"
          class="w-56"
        />
      </UFormField>
      <UFormField
        v-if="antigravityApiAuth === 'api-key'"
        :id="settingRowId('antigravity.geminiApiKey')"
        :label="label('antigravity.geminiApiKey')"
        :description="desc('antigravity.geminiApiKey')"
      >
        <SecretInput secret-key="antigravity.geminiApiKey" />
      </UFormField>
      <UFormField
        v-if="antigravityApiAuth === 'google'"
        :id="settingRowId('usage.readLogin.antigravity')"
        :label="label('usage.readLogin.antigravity')"
        :description="`${desc('usage.readLogin.antigravity')} ${ANTIGRAVITY_DISCLOSURE}`"
      >
        <USwitch v-model="readLoginAntigravity" />
      </UFormField>
      <UAlert
        v-if="antigravityApiAuth === 'google'"
        color="info"
        variant="subtle"
        icon="i-lucide-info"
        title="Chat and delegates — Familiars need a key or Vertex"
        description="Google's Antigravity terms allow running the unmodified agy CLI via ACP for interactive chat and subagent delegates, while Kleron still restricts unattended Familiars to a Gemini API key or Vertex. On a Google subscription, Google may also have humans review your Interactions and use them to train its models."
        class="my-2"
      />

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <UFormField
        :id="settingRowId('antigravity.turnTimeoutMs')"
        :label="label('antigravity.turnTimeoutMs')"
        :description="desc('antigravity.turnTimeoutMs')"
      >
        <UInputNumber
          v-model="antigravityTurnTimeoutSec"
          v-bind="TURN_TIMEOUT_SECONDS"
          class="w-32"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('antigravity.suspendTimeoutDuringTools')"
        :label="label('antigravity.suspendTimeoutDuringTools')"
        :description="desc('antigravity.suspendTimeoutDuringTools')"
      >
        <USwitch v-model="antigravitySuspendTimeoutDuringTools" />
      </UFormField>
      <UFormField
        :id="settingRowId('antigravity.taskLogMaxMb')"
        :label="label('antigravity.taskLogMaxMb')"
        :description="desc('antigravity.taskLogMaxMb')"
      >
        <UInputNumber
          v-model="antigravityTaskLogMaxMb"
          :min="0"
          :max="500"
          :step="5"
          class="w-32"
        />
      </UFormField>
    </template>

    <!-- ── Kiro ───────────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'kiro'">
      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <UFormField
        :id="settingRowId('kiro.turnTimeoutMs')"
        :label="label('kiro.turnTimeoutMs')"
        :description="desc('kiro.turnTimeoutMs')"
      >
        <UInputNumber
          v-model="kiroTurnTimeoutSec"
          v-bind="TURN_TIMEOUT_SECONDS"
          class="w-32"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('kiro.idleTimeoutMinutes')"
        :label="label('kiro.idleTimeoutMinutes')"
        :description="desc('kiro.idleTimeoutMinutes')"
      >
        <UInputNumber
          v-model="kiroIdleMinutes"
          :min="1"
          :max="480"
          class="w-32"
        />
      </UFormField>
    </template>

    <!-- ── Muse ───────────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'muse'">
      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <UFormField
        :id="settingRowId('muse.turnTimeoutMs')"
        :label="label('muse.turnTimeoutMs')"
        :description="desc('muse.turnTimeoutMs')"
      >
        <UInputNumber
          v-model="museTurnTimeoutSec"
          v-bind="TURN_TIMEOUT_SECONDS"
          class="w-32"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('muse.suspendTimeoutDuringTools')"
        :label="label('muse.suspendTimeoutDuringTools')"
        :description="desc('muse.suspendTimeoutDuringTools')"
      >
        <USwitch v-model="museSuspendDuringTools" />
      </UFormField>
      <UFormField
        :id="settingRowId('muse.idleTimeoutMinutes')"
        :label="label('muse.idleTimeoutMinutes')"
        :description="desc('muse.idleTimeoutMinutes')"
      >
        <UInputNumber
          v-model="museIdleMinutes"
          :min="1"
          :max="480"
          class="w-32"
        />
      </UFormField>
    </template>

    <!-- ── OpenRouter ─────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'openrouter'">
      <UFormField
        :id="settingRowId('openrouter.apiKey')"
        :label="label('openrouter.apiKey')"
      >
        <template #description>
          From
          <ULink
            as="button"
            class="underline underline-offset-2"
            @click="openKeysPage(KEYS_URL.openrouter)"
            >openrouter.ai/keys</ULink
          >. Never shown back after save.
        </template>
        <SecretInput secret-key="openrouter.apiKey" />
      </UFormField>
      <p class="type-section-label text-muted pt-6 pb-1">Advanced</p>
      <UFormField
        :id="settingRowId('openrouter.baseUrl')"
        :label="label('openrouter.baseUrl')"
        :description="`Default: ${PLACEHOLDERS.openrouterBaseUrl}`"
      >
        <UInput
          v-model="openrouterBaseUrl"
          type="url"
          :placeholder="PLACEHOLDERS.openrouterBaseUrl"
          class="w-64"
        />
      </UFormField>
      <!-- Referer and title are one attribution, so one row with the two fields stacked. -->
      <UFormField
        :id="settingRowId('openrouter.referer')"
        label="App Attribution"
        description="Optional. Sent with OpenRouter requests so your app shows in its rankings."
      >
        <div class="flex flex-col gap-1 w-64">
          <span class="text-xs text-muted">{{ label('openrouter.referer') }}</span>
          <UInput
            v-model="openrouterReferer"
            type="url"
            :placeholder="PLACEHOLDERS.openrouterReferer"
            :aria-label="label('openrouter.referer')"
          />
          <span
            :id="settingRowId('openrouter.title')"
            class="text-xs text-muted pt-1"
            >{{ label('openrouter.title') }}</span
          >
          <UInput
            v-model="openrouterTitle"
            placeholder="Kleron"
            :aria-label="label('openrouter.title')"
          />
        </div>
      </UFormField>
    </template>

    <!-- ── Vercel AI Gateway ──────────────────────────────────────────────── -->
    <template v-else-if="brand === 'vercel-gateway'">
      <UFormField
        :id="settingRowId('vercelGateway.apiKey')"
        :label="label('vercelGateway.apiKey')"
      >
        <template #description>
          From your Vercel dashboard →
          <ULink
            as="button"
            class="underline underline-offset-2"
            @click="openKeysPage(KEYS_URL.vercel)"
            >AI Gateway → API Keys</ULink
          >. Never shown back after save.
        </template>
        <SecretInput secret-key="vercelGateway.apiKey" />
      </UFormField>
      <p class="type-section-label text-muted pt-6 pb-1">Advanced</p>
      <UFormField
        :id="settingRowId('vercelGateway.baseUrl')"
        :label="label('vercelGateway.baseUrl')"
        :description="`Default: ${PLACEHOLDERS.vercelGatewayBaseUrl}`"
      >
        <UInput
          v-model="vercelGatewayBaseUrl"
          type="url"
          :placeholder="PLACEHOLDERS.vercelGatewayBaseUrl"
          class="w-64"
        />
      </UFormField>
    </template>

    <!-- Data-use notes: one muted line at the bottom of the page (PR12). -->
    <p
      v-if="NOTE[brand]"
      class="text-xs text-muted px-4 pt-6"
    >
      {{ NOTE[brand] }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, type WritableComputedRef } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import type { SettingsSchema } from '@shared/settings/types'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { PROVIDER_SIGN_IN } from '@shared/providerUsage'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import {
  settingDescription,
  settingLabel,
  settingModel
} from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { useProviderStatus } from '@renderer/composables/useProviderStatus'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { providerBrandDef } from '@renderer/utils/providerBrands'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { isWindows } from '@shared/platform'
import SecretInput from './SecretInput.vue'
import StatusDot from './StatusDot.vue'

const props = defineProps<{ brand: AgentBrand }>()

const label = settingLabel
const desc = settingDescription
const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()
const { signIn, recheck } = useProviderAccounts()
const { statusFor } = useProviderStatus()
const antigravityModels = useAntigravityModels()
const toast = useToast()

const def = computed(() => providerBrandDef(props.brand))
const status = computed(() => statusFor(props.brand))

type MsKey = 'antigravity.turnTimeoutMs' | 'kiro.turnTimeoutMs' | 'muse.turnTimeoutMs'

/** PR11: turn timeouts are stored in ms but shown and edited in seconds. */
const TURN_TIMEOUT_SECONDS = { min: 30, max: 600, step: 10 } as const

function secondsOf(key: MsKey): WritableComputedRef<number> {
  return computed({
    get: () => Math.round(settingsStore.get(key) / 1000),
    set: (s) => {
      // A cleared field emits null; keep the stored value rather than writing NaN.
      if (typeof s !== 'number' || !Number.isFinite(s)) return
      void settingsStore.set(key, s * 1000)
    }
  })
}

/** How each brand signs in, under its Account row. */
const ACCOUNT_NOTE: Partial<Record<AgentBrand, string>> = {
  claude: 'Signs in with `claude auth login`. Kleron never stores CLI logins.',
  openai: 'Signs in with `codex login`. Kleron never stores CLI logins.',
  cursor: "Uses the Cursor `agent` CLI's own sign-in.",
  antigravity:
    'agy owns your Google sign-in; Kleron never sees a token. To sign in, run `agy` in a terminal, or `agy acp --login`.',
  kiro: "Signs in with `kiro-cli login`. Kleron never reads Kiro's tokens.",
  muse: 'Signs in with `muse login`. Kleron never reads Muse tokens.',
  openrouter: 'Uses the API key below.',
  'vercel-gateway': 'Uses the API key below.'
}

const LOGIN_DISCLOSURE =
  'Plan usage runs `claude -p /usage`, which starts no agent turn. Kleron never reads the login.'
const CODEX_DISCLOSURE =
  'Plan usage runs `codex login status` and reads the limits in Codex session logs. Kleron never reads the login.'
const ANTIGRAVITY_DISCLOSURE =
  'Plan usage runs `agy usage --json` on its own Google sign-in, which starts no agent turn. Kleron never reads the login.'

const NOTE: Partial<Record<AgentBrand, string>> = {
  cursor:
    "Your data: Cursor's terms say it won't use your content to train AI models, or let anyone else, unless you've explicitly agreed.",
  kiro: "Sign-in or connection trouble: run `kiro-cli doctor`. Kiro's content collection is on by default; Kleron leaves it alone, so change it in Kiro's own settings.",
  openrouter:
    "Your data: OpenRouter doesn't keep your prompts unless you turn on prompt logging in your OpenRouter account. If you do, its terms give OpenRouter a broad licence to use them."
}

// URLs in component props stay in script: vue-tsc 3.3.12+ turns the `//` into a
// comment and stops type-checking the rest of the template (vuejs/language-tools#6322).
const PLACEHOLDERS = {
  openrouterBaseUrl: 'https://openrouter.ai/api/v1',
  openrouterReferer: 'https://kleron.app',
  vercelGatewayBaseUrl: 'https://ai-gateway.vercel.sh/v1'
} as const
const KEYS_URL = {
  openrouter: 'https://openrouter.ai/keys',
  vercel: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys'
} as const

// ── Account ─────────────────────────────────────────────────────────────────

/** Sign in runs the CLI login in a terminal; Add key focuses the key field on this page. */
function fix(): void {
  const remedy = PROVIDER_SIGN_IN[props.brand]
  if (remedy?.kind !== 'api-key') {
    void signIn(props.brand)
    return
  }
  const row = document.getElementById(settingRowId(remedy.secret))
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  row?.querySelector('input')?.focus()
}

const checking = ref(false)

async function check(): Promise<void> {
  checking.value = true
  try {
    if (props.brand === 'antigravity') {
      await Promise.all([antigravityModels.listModels(true), recheck('antigravity')])
      return
    }
    // A CLI installed since launch only shows up after a fresh probe.
    if (props.brand in BRAND_CAPABILITY) await capStore.refresh()
    // recheck reports its own failures.
    if (PROVIDER_SIGN_IN[props.brand]) await recheck(props.brand)
  } catch (error) {
    notifyError({
      title: `Couldn't re-check ${def.value?.name ?? props.brand}`,
      error,
      actions: [{ label: 'Retry', onClick: () => void check() }]
    })
  } finally {
    checking.value = false
  }
}

// ── Claude ──────────────────────────────────────────────────────────────────

const readLoginClaude = settingModel('usage.readLogin.claude')
const claudeStreamInput = settingModel('chat.claudeStreamInput')
const claudeStreamReplies = settingModel('chat.claudeStreamReplies')
const claudeIdleMinutes = settingModel('chat.claudeSessionIdleTimeoutMinutes')
const strictClaudeConfig = settingModel('agents.mcp.strictClaudeConfig')

// ── Codex ───────────────────────────────────────────────────────────────────

const readLoginCodex = settingModel('usage.readLogin.codex')
const codexMultiTurn = settingModel('chat.codexMultiTurn')
const codexSandbox = settingModel('chat.codexSandbox')

// ── Antigravity ─────────────────────────────────────────────────────────────

const antigravityEnabled = settingModel('antigravity.enabled')
const readLoginAntigravity = settingModel('usage.readLogin.antigravity')
const antigravityTurnTimeoutSec = secondsOf('antigravity.turnTimeoutMs')
const antigravitySuspendTimeoutDuringTools = settingModel('antigravity.suspendTimeoutDuringTools')
const antigravityTaskLogMaxMb = settingModel('antigravity.taskLogMaxMb')
const antigravityApiAuth = settingModel('antigravity.apiAuth')

const ANTIGRAVITY_API_AUTH_ITEMS = [
  { label: 'Google account', value: 'google', icon: 'simple-icons:google' },
  { label: 'Gemini API key', value: 'api-key', icon: 'i-lucide-key-round' },
  { label: 'Vertex', value: 'vertex', icon: 'i-lucide-cloud' }
]

/** What each sign-in method can reach (spec-settings-providers, `antigravity.apiAuth`). */
const API_AUTH_REACH: Record<SettingsSchema['antigravity.apiAuth'], string> = {
  google:
    'Your Google subscription, through agy. Runs chat and delegates; Familiars need a key or Vertex.',
  'api-key': 'A Gemini API key from AI Studio. Runs chat, Familiars and delegates on API billing.',
  vertex:
    'Vertex AI with your gcloud application-default credentials. Runs chat, Familiars and delegates.'
}

// ── Kiro ────────────────────────────────────────────────────────────────────

const kiroTurnTimeoutSec = secondsOf('kiro.turnTimeoutMs')
const kiroIdleMinutes = settingModel('kiro.idleTimeoutMinutes')

// ── Muse ────────────────────────────────────────────────────────────────────

const museTurnTimeoutSec = secondsOf('muse.turnTimeoutMs')
const museSuspendDuringTools = settingModel('muse.suspendTimeoutDuringTools')
const museIdleMinutes = settingModel('muse.idleTimeoutMinutes')

// ── Cursor ──────────────────────────────────────────────────────────────────

/** Cursor's documented installer for its `agent` CLI. */
const CURSOR_INSTALL = isWindows()
  ? "irm 'https://cursor.com/install?win32=true' | iex"
  : 'curl https://cursor.com/install -fsS | bash'

const cursorMissing = computed(
  () => !!capStore.result('cli.cursor') && !capStore.isAvailable('cli.cursor')
)

async function copyCursorInstall(): Promise<void> {
  if (await copyToClipboard(CURSOR_INSTALL)) {
    toast.add({ title: 'Install command copied', icon: 'i-lucide-check', color: 'neutral' })
  } else {
    notifyError({ title: "Couldn't copy the install command", description: CURSOR_INSTALL })
  }
}

// ── Gateways ────────────────────────────────────────────────────────────────

const openrouterBaseUrl = settingModel('openrouter.baseUrl')
const openrouterReferer = settingModel('openrouter.referer')
const openrouterTitle = settingModel('openrouter.title')
const vercelGatewayBaseUrl = settingModel('vercelGateway.baseUrl')

function openKeysPage(url: string): void {
  void openExternal(url)
}
</script>
