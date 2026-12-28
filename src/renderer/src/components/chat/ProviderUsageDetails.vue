<template>
  <div class="space-y-3 p-3 font-sans text-xs">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 font-medium">
        <UIcon
          v-if="brandIcon"
          :name="brandIcon"
          class="size-3.5"
        />
        <span>{{ brandLabel }} plan usage</span>
        <UBadge
          v-if="provider?.planName"
          size="xs"
          variant="subtle"
          color="neutral"
          >{{ provider.planName }}</UBadge
        >
      </div>
      <UButton
        icon="i-tabler-refresh"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="refreshing"
        :disabled="!brand"
        aria-label="Refresh plan usage"
        @click="refresh"
      />
    </div>

    <p
      v-if="provider?.error"
      class="text-warning"
    >
      {{ provider.error }}
    </p>
    <template v-if="provider?.readingOff">
      <p class="text-muted">
        Kleron is set not to read your {{ brandLabel }} login, so it can't fetch plan limits. Your
        account isn't affected.
      </p>
      <UButton
        label="Usage reading settings"
        icon="i-tabler-settings"
        size="xs"
        color="neutral"
        variant="subtle"
        block
        @click="openUsageSettings"
      />
    </template>
    <UButton
      v-else-if="provider?.signedOut && brand"
      :label="signInLabel"
      icon="i-tabler-login"
      size="xs"
      color="warning"
      variant="subtle"
      block
      @click="signIn(brand)"
    />
    <p
      v-else-if="!windows.length && notice"
      class="text-muted"
    >
      {{ notice }}
    </p>
    <template v-if="provider?.planChangedTo && brand">
      <p class="text-muted">
        Your plan may have changed to {{ provider.planChangedTo }}. Sign in again to refresh it.
      </p>
      <UButton
        :label="signInLabel"
        icon="i-tabler-login"
        size="xs"
        color="neutral"
        variant="subtle"
        block
        @click="signIn(brand)"
      />
    </template>

    <div
      v-for="w in windows"
      :key="w.id"
      class="space-y-1"
    >
      <div class="flex items-center justify-between gap-2">
        <span :class="w.active ? 'font-medium' : ''">
          {{ w.label }}
          <span
            v-if="w.active"
            class="text-muted"
            >· binding</span
          >
        </span>
        <span :class="usageTextClass(w.percentUsed)">{{ Math.round(w.percentUsed) }}%</span>
      </div>
      <UProgress
        :model-value="w.percentUsed"
        :color="usageColor(w.percentUsed)"
        size="sm"
      />
      <div class="flex items-center justify-between gap-3 text-muted">
        <span class="truncate">{{ w.subtitle }}</span>
        <span
          v-if="countdownFor(w)"
          class="shrink-0 whitespace-nowrap"
        >
          resets in {{ countdownFor(w) }}
          <span
            v-if="isOverPacing(w, now)"
            class="text-warning"
            >· ahead of pace</span
          >
        </span>
      </div>
    </div>

    <div
      v-for="c in provider?.credits ?? []"
      :key="c.label"
      class="flex items-center justify-between gap-2"
    >
      <span>{{ c.label }}</span>
      <span>{{ formatCredit(c) }}</span>
    </div>

    <div class="flex items-center justify-between gap-2 border-t border-default pt-2 text-muted">
      <span v-if="provider">{{ sourceLabel }} · updated {{ updatedAgo }}</span>
      <span v-else>from the live stream</span>
      <UButton
        v-if="provider?.statusUrl"
        label="Status page"
        size="xs"
        variant="link"
        color="neutral"
        trailing-icon="i-tabler-external-link"
        @click="openStatus"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
// The plan-usage popover body: one brand's windows, credits, sign-in remedy and
// source. Shared by the chat HUD chip and the bottom-bar readout.
import { computed, ref } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandIcon, agentBrandLabel } from '@shared/agentBrands'
import {
  PROVIDER_SIGN_IN,
  formatCredit,
  formatResetCountdown,
  isOverPacing,
  usageColor,
  usageLoginSetting,
  type ProviderUsageSnapshot,
  type ProviderUsageSource,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { useUsageStore } from '@renderer/stores/usage'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import { usageTextClass } from '@renderer/utils/usageText'
import { openExternal } from '@renderer/utils/openExternal'

const props = defineProps<{
  brand: AgentBrand | null
  /** The account snapshot; null when the windows come from the live stream. */
  provider: ProviderUsageSnapshot | null
  /** Windows to list, already filtered and ordered by the caller. */
  windows: ProviderUsageWindow[]
  /** Short state shown when there are no windows (not started, credits only…). */
  notice?: string | null
  /** The caller's clock tick, so countdowns stay in step with the trigger. */
  now: number
}>()

const usageStore = useUsageStore()
const { signIn } = useProviderAccounts()

const brandLabel = computed(() => (props.brand ? agentBrandLabel(props.brand) : 'Provider'))
const brandIcon = computed(() => (props.brand ? agentBrandIcon(props.brand) : undefined))

/** The brand's page in Settings → Providers, at its plan-usage switch when it has one. */
function openUsageSettings(): void {
  const brand = props.brand
  if (!brand) return openSettingsAt({ section: 'providers' })
  openSettingsAt({ section: 'providers', item: brand, key: usageLoginSetting(brand) })
}

function countdownFor(w: ProviderUsageWindow): string | null {
  return formatResetCountdown(w.resetsAt, props.now)
}

const signInLabel = computed(() => {
  const remedy = props.brand ? PROVIDER_SIGN_IN[props.brand] : undefined
  if (remedy?.kind === 'cli') return `Sign in (${remedy.command})`
  if (remedy?.kind === 'api-key') return 'Add API key'
  return 'Re-check sign-in'
})

const SOURCE_LABELS: Record<ProviderUsageSource, string> = {
  'oauth-api': 'account API',
  'session-log': 'CLI session log',
  'api-key': 'API key',
  'ide-state': 'IDE login',
  'cli-command': 'CLI command',
  none: 'no source'
}

const sourceLabel = computed(() => (props.provider ? SOURCE_LABELS[props.provider.source] : ''))

const updatedAgo = computed(() => {
  void props.now
  return props.provider ? timeAgo(props.provider.updatedAt) : ''
})

const refreshing = ref(false)
async function refresh(): Promise<void> {
  const brand = props.brand
  if (!brand || refreshing.value) return
  refreshing.value = true
  try {
    await usageStore.refreshProvider(brand)
  } catch (err) {
    notifyError({
      title: `Couldn't refresh ${agentBrandLabel(brand)} plan usage`,
      error: err,
      actions: [{ label: 'Retry', onClick: () => void refresh() }]
    })
  } finally {
    refreshing.value = false
  }
}

function openStatus(): void {
  const url = props.provider?.statusUrl
  if (url) void openExternal(url)
}
</script>
