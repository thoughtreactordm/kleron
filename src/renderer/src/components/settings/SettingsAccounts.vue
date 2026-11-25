<template>
  <SettingsSection section="accounts">
    <div
      v-show="vis('accounts.list')"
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
        </div>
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

const { vis } = useSettingsFields(props)
const usageStore = useUsageStore()
const { accounts, signIn, recheck } = useProviderAccounts()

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
  if (account.signIn.kind === 'app') return false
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
  if (account.signIn.kind === 'api-key') return 'Uses an API key from Providers & Keys.'
  return account.signIn.hint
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
