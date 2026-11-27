<template>
  <SettingsSection section="accounts">
    <div
      v-show="anyVis('accounts.list', ...LOGIN_SETTING_KEYS)"
      class="divide-y divide-default rounded-lg border border-default"
    >
      <div
        v-for="account in accounts"
        :key="account.brand"
        class="flex items-center gap-3 px-4 py-3"
      >
        <UIcon
          :name="account.icon"
          class="size-5 shrink-0"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="type-item-title">{{ account.label }}</span>
            <UBadge
              :label="STATE_BADGE[account.state].label"
              :color="STATE_BADGE[account.state].color"
              size="sm"
              variant="subtle"
            />
          </div>
          <p class="text-xs text-muted mt-0.5 line-clamp-2">
            {{ remedyText(account) }}
          </p>
          <p
            v-if="LOGIN_DISCLOSURE[account.brand]"
            class="text-xs text-dimmed mt-0.5"
          >
            {{ LOGIN_DISCLOSURE[account.brand] }}
          </p>
        </div>
        <USwitch
          v-if="usageLoginSetting(account.brand)"
          :model-value="readsLogin(account.brand)"
          label="Plan usage"
          size="sm"
          :aria-label="`Read the ${account.label} login for plan usage`"
          @update:model-value="setReadsLogin(account.brand, $event)"
        />
        <UButton
          v-if="showSignIn(account)"
          :label="account.signIn.kind === 'api-key' ? 'Add key' : 'Sign in'"
          icon="i-lucide-log-in"
          size="xs"
          :color="account.state === 'signed-out' ? 'warning' : 'neutral'"
          variant="subtle"
          @click="signIn(account.brand)"
        />
        <UButton
          v-if="account.state !== 'not-installed' && account.state !== 'no-key'"
          icon="i-lucide-refresh-cw"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="checking.has(account.brand)"
          :aria-label="`Re-check ${account.label} sign-in`"
          @click="check(account.brand)"
        />
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import { USAGE_LOGIN_SETTING, usageLoginSetting } from '@shared/providerUsage'
import { useSettingsStore } from '@renderer/stores/settings'
import { useUsageStore } from '@renderer/stores/usage'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import {
  useProviderAccounts,
  type AccountState,
  type ProviderAccount
} from '@renderer/composables/useProviderAccounts'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { anyVis } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const usageStore = useUsageStore()
const { accounts, signIn, recheck } = useProviderAccounts()

/** Each brand's plan-usage switch (`USAGE_LOGIN_SETTING`), spelled out so settings search finds them here. */
const LOGIN_SETTING_KEYS: ReadonlyArray<
  (typeof USAGE_LOGIN_SETTING)[keyof typeof USAGE_LOGIN_SETTING]
> = ['usage.readLogin.claude', 'usage.readLogin.codex', 'usage.readLogin.antigravity']

/** What the brand's "Plan usage" switch lets Kleron do, in one line. */
const LOGIN_DISCLOSURE: Partial<Record<AgentBrand, string>> = {
  claude:
    'Plan usage reads the Claude Code login and sends it only to api.anthropic.com/api/oauth/usage.',
  openai:
    'Plan usage reads the Codex login (~/.codex/auth.json) and sends it only to chatgpt.com/backend-api/wham/usage.',
  antigravity:
    'Plan usage runs `agy -p /usage` on its own Google sign-in, which starts no agent turn.'
}

/** Whether the brand's usage may read its login; on unless the user turned it off. */
function readsLogin(brand: AgentBrand): boolean {
  const key = usageLoginSetting(brand)
  return !key || settingsStore.get(key) !== false
}

function setReadsLogin(brand: AgentBrand, on: boolean): void {
  const key = usageLoginSetting(brand)
  if (key) settingsStore.set(key, on)
}

const STATE_BADGE: Record<
  AccountState,
  { label: string; color: 'success' | 'warning' | 'error' | 'neutral' }
> = {
  'signed-in': { label: 'Signed in', color: 'success' },
  'signed-out': { label: 'Signed out', color: 'warning' },
  'not-installed': { label: 'Not installed', color: 'neutral' },
  'no-key': { label: 'No key', color: 'neutral' },
  'not-running': { label: 'Not running', color: 'neutral' },
  'reading-off': { label: 'Not read', color: 'neutral' },
  unchecked: { label: 'Checking…', color: 'neutral' },
  error: { label: "Couldn't check", color: 'error' }
}

function showSignIn(account: ProviderAccount): boolean {
  return account.state === 'signed-out' || account.state === 'no-key'
}

/**
 * The plan when signed in, else the reason (fetcher errors already name their
 * remedy), else how this brand signs in.
 */
function remedyText(account: ProviderAccount): string {
  if (account.state === 'signed-in') return account.detail ?? 'Plan not reported'
  if (account.detail) return account.detail
  if (account.signIn.kind === 'cli') return `Signs in with \`${account.signIn.command}\`.`
  return 'Uses an API key from Providers & Keys.'
}

const checking = ref(new Set<AgentBrand>())

async function check(brand: AgentBrand): Promise<void> {
  checking.value = new Set(checking.value).add(brand)
  try {
    await recheck(brand)
  } finally {
    const next = new Set(checking.value)
    next.delete(brand)
    checking.value = next
  }
}

// Opening the tab checks every brand that is set up but has no snapshot yet.
onMounted(() => {
  for (const account of accounts.value) {
    if (account.state === 'unchecked') usageStore.providerFor(account.brand)
  }
})
</script>
