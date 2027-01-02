<template>
  <!-- One brand's page in Settings → Providers: the Account row first, then the brand's own
       settings, then its note. -->
  <div class="space-y-1">
    <!-- Antigravity is opt-in: its switch comes before everything else, and the rest of
         the page only shows while it is on. -->
    <SettingsField
      v-if="brand === 'antigravity'"
      :id="settingRowId('antigravity.enabled')"
      setting-key="antigravity.enabled"
    >
      <USwitch v-model="antigravityEnabled" />
    </SettingsField>

    <SettingsField
      v-if="brand !== 'antigravity' || antigravityEnabled"
      label="Account"
      :help="ACCOUNT_NOTE[brand]"
      :inline-hint="status.detail || undefined"
    >
      <div class="flex items-center justify-end gap-2">
        <UButton
          v-if="status.action"
          :label="status.action"
          icon="i-tabler-login"
          size="xs"
          color="warning"
          variant="subtle"
          @click="fix"
        />
        <StatusDot :status="status.dot" />
        <span class="text-sm whitespace-nowrap">{{ status.text }}</span>
        <UTooltip text="Re-check">
          <UButton
            icon="i-tabler-refresh"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="checking"
            :aria-label="`Re-check ${def?.name ?? brand}`"
            @click="check"
          />
        </UTooltip>
      </div>
    </SettingsField>

    <template v-if="brand === 'claude'">
      <SettingsField
        :id="settingRowId('usage.readLogin.claude')"
        setting-key="usage.readLogin.claude"
      >
        <USwitch v-model="readLoginClaude" />
      </SettingsField>

      <p class="type-section-label text-muted pt-6">API credits</p>
      <p class="text-xs text-muted pb-1">
        Separate from your Claude subscription. Used only by Familiar runs billed on API credits.
      </p>
      <SettingsField
        :id="settingRowId('anthropic.apiKey')"
        setting-key="anthropic.apiKey"
      >
        <SecretInput secret-key="anthropic.apiKey" />
      </SettingsField>

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <SettingsField
        :id="settingRowId('chat.claudeStreamInput')"
        setting-key="chat.claudeStreamInput"
      >
        <USwitch v-model="claudeStreamInput" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('chat.claudeStreamReplies')"
        setting-key="chat.claudeStreamReplies"
      >
        <!-- Only persistent stream sessions can stream replies. -->
        <USwitch
          v-model="claudeStreamReplies"
          :disabled="!claudeStreamInput"
        />
      </SettingsField>
      <SettingsField
        :id="settingRowId('chat.claudeSessionIdleTimeoutMinutes')"
        setting-key="chat.claudeSessionIdleTimeoutMinutes"
      >
        <SettingControl setting-key="chat.claudeSessionIdleTimeoutMinutes" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('agents.mcp.strictClaudeConfig')"
        setting-key="agents.mcp.strictClaudeConfig"
      >
        <USwitch v-model="strictClaudeConfig" />
      </SettingsField>
    </template>

    <template v-else-if="brand === 'openai'">
      <SettingsField
        :id="settingRowId('usage.readLogin.codex')"
        setting-key="usage.readLogin.codex"
      >
        <USwitch v-model="readLoginCodex" />
      </SettingsField>

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <SettingsField
        :id="settingRowId('chat.codexMultiTurn')"
        setting-key="chat.codexMultiTurn"
      >
        <USwitch v-model="codexMultiTurn" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('chat.codexSandbox')"
        setting-key="chat.codexSandbox"
      >
        <USwitch v-model="codexSandbox" />
      </SettingsField>
    </template>

    <template v-else-if="brand === 'cursor'">
      <SettingsField
        v-if="cursorMissing"
        label="Install"
        help="Installs the Cursor agent CLI. Run it in a terminal, then Re-check."
      >
        <div class="flex items-center justify-end gap-1">
          <code class="text-xs text-muted bg-elevated rounded px-2 py-1 truncate max-w-72">{{
            CURSOR_INSTALL
          }}</code>
          <UTooltip text="Copy">
            <UButton
              icon="i-tabler-copy"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Copy the install command"
              @click="copyCursorInstall"
            />
          </UTooltip>
        </div>
      </SettingsField>
    </template>

    <template v-else-if="brand === 'antigravity' && antigravityEnabled">
      <!-- Sign in with sits beside Account: it decides what agy can reach. -->
      <SettingsField
        :id="settingRowId('antigravity.apiAuth')"
        setting-key="antigravity.apiAuth"
        :inline-hint="API_AUTH_REACH[antigravityApiAuth]"
      >
        <SettingControl
          setting-key="antigravity.apiAuth"
          :items="ANTIGRAVITY_API_AUTH_ITEMS"
        />
      </SettingsField>
      <SettingsField
        v-if="antigravityApiAuth === 'api-key'"
        :id="settingRowId('antigravity.geminiApiKey')"
        setting-key="antigravity.geminiApiKey"
      >
        <SecretInput secret-key="antigravity.geminiApiKey" />
      </SettingsField>
      <SettingsField
        v-if="antigravityApiAuth === 'google'"
        :id="settingRowId('usage.readLogin.antigravity')"
        setting-key="usage.readLogin.antigravity"
      >
        <USwitch v-model="readLoginAntigravity" />
      </SettingsField>
      <SettingsBanner
        :show="antigravityApiAuth === 'google'"
        tone="info"
        placement="inline"
        title="Chat and delegates only"
        description="Google sign-in works for interactive chat and delegates. Familiars require a Gemini API key or Vertex."
        detail-label="Terms & privacy"
        detail="Google's Antigravity terms allow running the unmodified agy CLI via ACP for interactive chat and delegates. On a Google subscription, Google may review your interactions and use them to train its models."
      />

      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <SettingsField
        :id="settingRowId('antigravity.turnTimeoutMs')"
        setting-key="antigravity.turnTimeoutMs"
      >
        <SettingControl
          setting-key="antigravity.turnTimeoutMs"
          :display-scale="0.001"
          unit="s"
        />
      </SettingsField>
      <SettingsField
        :id="settingRowId('antigravity.suspendTimeoutDuringTools')"
        setting-key="antigravity.suspendTimeoutDuringTools"
      >
        <USwitch v-model="antigravitySuspendTimeoutDuringTools" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('antigravity.taskLogMaxMb')"
        setting-key="antigravity.taskLogMaxMb"
      >
        <SettingControl
          setting-key="antigravity.taskLogMaxMb"
          :format-value="formatTaskLogLimit"
        />
      </SettingsField>
    </template>

    <template v-else-if="brand === 'kiro'">
      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <SettingsField
        :id="settingRowId('kiro.turnTimeoutMs')"
        setting-key="kiro.turnTimeoutMs"
      >
        <SettingControl
          setting-key="kiro.turnTimeoutMs"
          :display-scale="0.001"
          unit="s"
        />
      </SettingsField>
      <SettingsField
        :id="settingRowId('kiro.idleTimeoutMinutes')"
        setting-key="kiro.idleTimeoutMinutes"
      >
        <SettingControl setting-key="kiro.idleTimeoutMinutes" />
      </SettingsField>
    </template>

    <template v-else-if="brand === 'muse'">
      <p class="type-section-label text-muted pt-6 pb-1">Sessions</p>
      <SettingsField
        :id="settingRowId('muse.turnTimeoutMs')"
        setting-key="muse.turnTimeoutMs"
      >
        <SettingControl
          setting-key="muse.turnTimeoutMs"
          :display-scale="0.001"
          unit="s"
        />
      </SettingsField>
      <SettingsField
        :id="settingRowId('muse.suspendTimeoutDuringTools')"
        setting-key="muse.suspendTimeoutDuringTools"
      >
        <USwitch v-model="museSuspendDuringTools" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('muse.idleTimeoutMinutes')"
        setting-key="muse.idleTimeoutMinutes"
      >
        <SettingControl setting-key="muse.idleTimeoutMinutes" />
      </SettingsField>
      <SettingsField
        :id="settingRowId('muse.trustedFolders')"
        setting-key="muse.trustedFolders"
      >
        <MuseTrustedFolders />
      </SettingsField>
    </template>

    <template v-else-if="brand === 'openrouter'">
      <SettingsField
        :id="settingRowId('openrouter.apiKey')"
        setting-key="openrouter.apiKey"
      >
        <template #help>
          From
          <ULink
            as="button"
            class="underline underline-offset-2"
            @click="openKeysPage(KEYS_URL.openrouter)"
            >openrouter.ai/keys</ULink
          >. Stored encrypted and never shown back after save.
        </template>
        <SecretInput secret-key="openrouter.apiKey" />
      </SettingsField>
      <p class="type-section-label text-muted pt-6 pb-1">Advanced</p>
      <SettingsField
        :id="settingRowId('openrouter.baseUrl')"
        setting-key="openrouter.baseUrl"
        :help="`Default: ${PLACEHOLDERS.openrouterBaseUrl}`"
      >
        <UInput
          v-model="openrouterBaseUrl"
          type="url"
          :placeholder="PLACEHOLDERS.openrouterBaseUrl"
          class="w-64"
        />
      </SettingsField>
      <!-- Referer and title are one attribution, so one row with the two fields stacked. -->
      <SettingsField
        :id="settingRowId('openrouter.referer')"
        label="App Attribution"
        help="Optional headers sent with OpenRouter requests for app rankings."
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
      </SettingsField>
    </template>

    <template v-else-if="brand === 'vercel-gateway'">
      <SettingsField
        :id="settingRowId('vercelGateway.apiKey')"
        setting-key="vercelGateway.apiKey"
      >
        <template #help>
          From your Vercel dashboard →
          <ULink
            as="button"
            class="underline underline-offset-2"
            @click="openKeysPage(KEYS_URL.vercel)"
            >AI Gateway → API Keys</ULink
          >. Stored encrypted and never shown back after save.
        </template>
        <SecretInput secret-key="vercelGateway.apiKey" />
      </SettingsField>
      <p class="type-section-label text-muted pt-6 pb-1">Advanced</p>
      <SettingsField
        :id="settingRowId('vercelGateway.baseUrl')"
        setting-key="vercelGateway.baseUrl"
        :help="`Default: ${PLACEHOLDERS.vercelGatewayBaseUrl}`"
      >
        <UInput
          v-model="vercelGatewayBaseUrl"
          type="url"
          :placeholder="PLACEHOLDERS.vercelGatewayBaseUrl"
          class="w-64"
        />
      </SettingsField>
    </template>

    <!-- Data-use notes: one muted line at the bottom of the page. -->
    <p
      v-if="NOTE[brand]"
      class="text-xs text-muted px-4 pt-6"
    >
      {{ NOTE[brand] }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import type { SettingsSchema } from '@shared/settings/types'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { PROVIDER_SIGN_IN } from '@shared/providerUsage'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { settingLabel, settingModel } from '@renderer/composables/useSettingsFields'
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
import MuseTrustedFolders from './MuseTrustedFolders.vue'
import SettingControl from './SettingControl.vue'
import SettingsBanner from './SettingsBanner.vue'
import SettingsField from './SettingsField.vue'
import StatusDot from './StatusDot.vue'

const props = defineProps<{ brand: AgentBrand }>()

const label = settingLabel
const capStore = useCapabilitiesStore()
const { signIn, recheck } = useProviderAccounts()
const { statusFor } = useProviderStatus()
const antigravityModels = useAntigravityModels()
const toast = useToast()

const def = computed(() => providerBrandDef(props.brand))
const status = computed(() => statusFor(props.brand))

function formatTaskLogLimit(mb: number): string {
  return mb === 0 ? 'Off' : `${mb} MB`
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

const readLoginClaude = settingModel('usage.readLogin.claude')
const claudeStreamInput = settingModel('chat.claudeStreamInput')
const claudeStreamReplies = settingModel('chat.claudeStreamReplies')
const strictClaudeConfig = settingModel('agents.mcp.strictClaudeConfig')

const readLoginCodex = settingModel('usage.readLogin.codex')
const codexMultiTurn = settingModel('chat.codexMultiTurn')
const codexSandbox = settingModel('chat.codexSandbox')

const antigravityEnabled = settingModel('antigravity.enabled')
const readLoginAntigravity = settingModel('usage.readLogin.antigravity')
const antigravitySuspendTimeoutDuringTools = settingModel('antigravity.suspendTimeoutDuringTools')
const antigravityApiAuth = settingModel('antigravity.apiAuth')

const ANTIGRAVITY_API_AUTH_ITEMS = [
  { label: 'Google account', value: 'google', icon: 'simple-icons:google' },
  { label: 'Gemini API key', value: 'api-key', icon: 'i-tabler-key' },
  { label: 'Vertex', value: 'vertex', icon: 'i-tabler-cloud' }
]

/** What each sign-in method can reach (`antigravity.apiAuth`). */
const API_AUTH_REACH: Record<SettingsSchema['antigravity.apiAuth'], string> = {
  google:
    'Your Google subscription, through agy. Runs chat and delegates; Familiars need a key or Vertex.',
  'api-key': 'A Gemini API key from AI Studio. Runs chat, Familiars and delegates on API billing.',
  vertex:
    'Vertex AI with your gcloud application-default credentials. Runs chat, Familiars and delegates.'
}

const museSuspendDuringTools = settingModel('muse.suspendTimeoutDuringTools')

/** Cursor's documented installer for its `agent` CLI. */
const CURSOR_INSTALL = isWindows()
  ? "irm 'https://cursor.com/install?win32=true' | iex"
  : 'curl https://cursor.com/install -fsS | bash'

const cursorMissing = computed(
  () => !!capStore.result('cli.cursor') && !capStore.isAvailable('cli.cursor')
)

async function copyCursorInstall(): Promise<void> {
  if (await copyToClipboard(CURSOR_INSTALL)) {
    toast.add({ title: 'Install command copied', icon: 'i-tabler-check', color: 'neutral' })
  } else {
    notifyError({ title: "Couldn't copy the install command", description: CURSOR_INSTALL })
  }
}

const openrouterBaseUrl = settingModel('openrouter.baseUrl')
const openrouterReferer = settingModel('openrouter.referer')
const openrouterTitle = settingModel('openrouter.title')
const vercelGatewayBaseUrl = settingModel('vercelGateway.baseUrl')

function openKeysPage(url: string): void {
  void openExternal(url)
}
</script>
