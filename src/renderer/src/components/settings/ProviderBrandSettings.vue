<template>
  <!-- One brand's page in Settings → Providers (spec-settings-providers PR7, PR8): the
       Account row, then the brand's own settings, moved here as they were from the old
       Accounts, Providers & Keys and Agent Runtimes tabs. WS45-17 redesigns the pages. -->
  <div class="space-y-1">
    <UFormField label="Account">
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

    <!-- ── Antigravity ────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'antigravity'">
      <UFormField
        :id="settingRowId('antigravity.enabled')"
        :label="label('antigravity.enabled')"
        :description="desc('antigravity.enabled')"
      >
        <USwitch v-model="antigravityEnabled" />
      </UFormField>
      <UAlert
        color="info"
        variant="subtle"
        icon="i-lucide-info"
        title="Subscription chat isn't in Google's published docs yet"
        description="Google documents ACP clients like Kleron, and a Gemini API key is the documented way to use one. Chat on your Google subscription works through agy, but Google's docs don't yet say it's allowed for third-party clients. Google may also have humans review your Interactions and use them to train its models."
        class="my-2"
      />
      <UFormField
        :id="settingRowId('antigravity.apiAuth')"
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
        v-if="antigravityApiAuth === 'api-key'"
        :id="settingRowId('antigravity.geminiApiKey')"
        :label="label('antigravity.geminiApiKey')"
        :description="desc('antigravity.geminiApiKey')"
      >
        <SecretInput secret-key="antigravity.geminiApiKey" />
      </UFormField>
      <UFormField
        v-if="antigravityEnabled"
        :id="settingRowId('antigravity.turnTimeoutMs')"
        :label="label('antigravity.turnTimeoutMs')"
        :description="desc('antigravity.turnTimeoutMs')"
      >
        <UInputNumber
          v-model="antigravityTurnTimeoutMs"
          :min="30000"
          :max="600000"
          :step="10000"
          class="w-40"
        />
      </UFormField>
    </template>

    <!-- ── Kiro ───────────────────────────────────────────────────────────── -->
    <template v-else-if="brand === 'kiro'">
      <UFormField
        :id="settingRowId('kiro.turnTimeoutMs')"
        :label="label('kiro.turnTimeoutMs')"
        :description="desc('kiro.turnTimeoutMs')"
      >
        <UInputNumber
          v-model="kiroTurnTimeoutMs"
          :min="30000"
          :max="600000"
          :step="10000"
          class="w-40"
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
      <UFormField
        :id="settingRowId('openrouter.referer')"
        :label="label('openrouter.referer')"
        :description="desc('openrouter.referer')"
      >
        <UInput
          v-model="openrouterReferer"
          type="url"
          :placeholder="PLACEHOLDERS.openrouterReferer"
          class="w-64"
        />
      </UFormField>
      <UFormField
        :id="settingRowId('openrouter.title')"
        :label="label('openrouter.title')"
        :description="desc('openrouter.title')"
      >
        <UInput
          v-model="openrouterTitle"
          placeholder="Kleron"
          class="w-64"
        />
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
import { settingDescription, settingLabel } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { useProviderStatus } from '@renderer/composables/useProviderStatus'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { providerBrandDef } from '@renderer/utils/providerBrands'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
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

const def = computed(() => providerBrandDef(props.brand))
const status = computed(() => statusFor(props.brand))

function setting<K extends keyof SettingsSchema>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settingsStore.get(key),
    set: (v) => void settingsStore.set(key, v)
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
  openrouter: 'Uses the API key below.',
  'vercel-gateway': 'Uses the API key below.'
}

const LOGIN_DISCLOSURE =
  'Plan usage runs `claude -p /usage`, which starts no agent turn. Kleron never reads the login.'
const CODEX_DISCLOSURE =
  'Plan usage runs `codex login status` and reads the limits in Codex session logs. Kleron never reads the login.'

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
      await antigravityModels.listModels(true)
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

const readLoginClaude = setting('usage.readLogin.claude')
const claudeStreamInput = setting('chat.claudeStreamInput')
const claudeStreamReplies = setting('chat.claudeStreamReplies')
const claudeIdleMinutes = setting('chat.claudeSessionIdleTimeoutMinutes')
const strictClaudeConfig = setting('agents.mcp.strictClaudeConfig')

// ── Codex ───────────────────────────────────────────────────────────────────

const readLoginCodex = setting('usage.readLogin.codex')
const codexMultiTurn = setting('chat.codexMultiTurn')
const codexSandbox = setting('chat.codexSandbox')

// ── Antigravity ─────────────────────────────────────────────────────────────

const antigravityEnabled = setting('antigravity.enabled')
const antigravityTurnTimeoutMs = setting('antigravity.turnTimeoutMs')
const antigravityApiAuth = setting('antigravity.apiAuth')

const ANTIGRAVITY_API_AUTH_ITEMS = [
  { label: 'Google (chat only)', value: 'google', icon: 'simple-icons:google' },
  { label: 'Gemini API key', value: 'api-key', icon: 'i-lucide-key-round' },
  { label: 'Vertex (ADC)', value: 'vertex', icon: 'i-lucide-cloud' }
]

// ── Kiro ────────────────────────────────────────────────────────────────────

const kiroTurnTimeoutMs = setting('kiro.turnTimeoutMs')
const kiroIdleMinutes = setting('kiro.idleTimeoutMinutes')

// ── Gateways ────────────────────────────────────────────────────────────────

const openrouterBaseUrl = setting('openrouter.baseUrl')
const openrouterReferer = setting('openrouter.referer')
const openrouterTitle = setting('openrouter.title')
const vercelGatewayBaseUrl = setting('vercelGateway.baseUrl')

function openKeysPage(url: string): void {
  void openExternal(url)
}
</script>
