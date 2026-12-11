<template>
  <div
    v-if="chips.length"
    class="flex items-center gap-0.5"
  >
    <UPopover
      v-for="chip in chips"
      :key="chip.brand"
      :ui="{ content: 'w-112 max-w-[calc(100vw-2rem)]' }"
    >
      <UTooltip :text="chip.title">
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="chip.ariaLabel"
          :ui="{ base: 'h-5 gap-1 px-1.5 py-0 text-xs text-muted' }"
        >
          <UIcon
            :name="chip.icon"
            class="size-3.5 shrink-0"
          />
          <template
            v-for="item in chip.headline"
            :key="item.id"
          >
            <!-- The trailing space keeps "30d 0%" two words in the text
                 (the flex gap is only visual), matching the aria-label. -->
            <span
              v-if="item.tag"
              class="text-dimmed"
              >{{ `${item.tag} ` }}</span
            >
            <span
              class="tabular-nums"
              :class="item.textClass"
              >{{ item.value }}</span
            >
          </template>
        </UButton>
      </UTooltip>
      <template #content>
        <ProviderUsageDetails
          :brand="chip.brand"
          :provider="chip.provider"
          :windows="chip.windows"
          :now="now"
        />
      </template>
    </UPopover>
  </div>
</template>

<script setup lang="ts">
// Always-visible plan usage on the bottom bar, so limits are visible outside a
// chat: session + weekly percent for plans (Claude, Codex, Antigravity), the
// monthly allotment for Kiro, and the credit balance or key limit for API-key
// services (OpenRouter, Vercel AI Gateway). Owns the background poll: while
// mounted and enabled, main keeps these brands' pollers awake.
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import {
  compactCredit,
  compactWindowLabel,
  formatResetCountdown,
  headlineWindows,
  sortWindowsByPressure,
  windowsAsOf,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useSettingsStore } from '@renderer/stores/settings'
import { useUsageStore } from '@renderer/stores/usage'
import { ACCOUNT_BRANDS, useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { usageTextClass } from '@renderer/utils/usageText'
import { swallowTransient } from '@shared/errorStrategy'
import ProviderUsageDetails from '@renderer/components/chat/ProviderUsageDetails.vue'

const settingsStore = useSettingsStore()
const usageStore = useUsageStore()
const capStore = useCapabilitiesStore()
const { accountFor } = useProviderAccounts()

// Countdowns are minute-grained; a slow tick is plenty.
const now = ref(Date.now())
let tickHandle: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  tickHandle = setInterval(() => (now.value = Date.now()), 15_000)
})

const enabled = computed(() => settingsStore.get('chat.hud.bottomBarUsage') as boolean)

/**
 * Brands to keep polling: set up on this machine (CLI installed, key present).
 * Signed-out brands stay in so a sign-in elsewhere shows up; their fetch is a
 * local credential read. Waits for the CLI probe, since until it lands an
 * uninstalled CLI reads as installed. Main paces each fetcher (Kiro's CLI runs
 * at most every few hours).
 */
const pollBrands = computed<AgentBrand[]>(() => {
  if (!enabled.value || !capStore.hydrated) return []
  return ACCOUNT_BRANDS.filter((brand) => {
    const state = accountFor(brand)?.state
    return state !== undefined && state !== 'not-installed' && state !== 'no-key'
  })
})

watch(
  () => pollBrands.value.join(','),
  () => {
    // Background work: a failed call just means no bottom-bar figures until
    // the next chat turn wakes the poller, so it stays quiet.
    window.api.usageSetBackground([...pollBrands.value]).catch((err: unknown) => {
      console.warn('[usage] could not start background polling', err)
    })
  },
  { immediate: true }
)

onUnmounted(() => {
  if (tickHandle) clearInterval(tickHandle)
  void window.api.usageSetBackground([]).catch(swallowTransient(undefined, 'usage background stop'))
})

/** One figure on the chip: a window's percent, or a credit balance. */
interface HeadlineItem {
  id: string
  /** Short muted prefix (`5h`, `7d`); null for a credit balance. */
  tag: string | null
  value: string
  textClass: string
  /** Long form for the tooltip. */
  describe: string
}

interface UsageChip {
  brand: AgentBrand
  label: string
  icon: string
  provider: ProviderUsageSnapshot
  windows: ProviderUsageWindow[]
  headline: HeadlineItem[]
  title: string
  /** Starts with the chip's visible figures, so voice control can target it. */
  ariaLabel: string
}

function windowItem(w: ProviderUsageWindow): HeadlineItem {
  const countdown = formatResetCountdown(w.resetsAt, now.value)
  const pct = Math.round(w.percentUsed)
  return {
    id: w.id,
    tag: compactWindowLabel(w),
    value: `${pct}%`,
    textClass: usageTextClass(w.percentUsed),
    describe: `${w.label} ${pct}%${countdown ? `, resets in ${countdown}` : ''}`
  }
}

/** The figures for a brand: its headline windows, else its first credit line. */
function headlineFor(
  provider: ProviderUsageSnapshot,
  windows: ProviderUsageWindow[]
): HeadlineItem[] {
  const { session, long } = headlineWindows(windows)
  const shown = [session, long].filter((w): w is ProviderUsageWindow => w !== null)
  if (shown.length) return shown.map(windowItem)
  for (const c of provider.credits) {
    const compact = compactCredit(c)
    if (!compact) continue
    return [
      {
        id: `credit:${c.label}`,
        tag: null,
        value: compact.text,
        textClass: compact.percentUsed != null ? usageTextClass(compact.percentUsed) : '',
        describe: `${c.label} ${compact.text}`
      }
    ]
  }
  return []
}

/** One chip per polled brand that has a window or a credit balance to show. */
const chips = computed<UsageChip[]>(() =>
  pollBrands.value.flatMap((brand) => {
    const provider = usageStore.providerByBrand[brand]
    const account = accountFor(brand)
    if (!provider || provider.signedOut || provider.unmetered || !account) return []
    const windows = windowsAsOf(provider.windows, now.value)
    const headline = headlineFor(provider, windows)
    if (!headline.length) return []
    return [
      {
        brand,
        label: account.label,
        icon: account.icon,
        provider,
        windows: sortWindowsByPressure(windows),
        headline,
        title: `${account.label}: ${headline.map((h) => h.describe).join(' · ')} — click for details`,
        ariaLabel: `${headline.map((h) => (h.tag ? `${h.tag} ${h.value}` : h.value)).join(' ')} — ${account.label} plan usage`
      }
    ]
  })
)

// Once a window's reset time passes, the cached figures are stale: ask for
// fresh ones once per snapshot so the next reset time comes in (as the HUD does).
// The source is a string so it fires only when the set changes: a provider that
// keeps reporting a past reset (Antigravity) must not refresh on every tick.
const refreshedFor = new Map<AgentBrand, number>()
watch(
  () =>
    pollBrands.value
      .filter((brand) =>
        (usageStore.providerByBrand[brand]?.windows ?? []).some(
          (w) => w.resetsAt != null && w.resetsAt <= now.value
        )
      )
      .join(','),
  (key) => {
    const passed = key ? (key.split(',') as AgentBrand[]) : []
    for (const brand of passed) {
      const updatedAt = usageStore.providerByBrand[brand]?.updatedAt
      if (updatedAt == null || refreshedFor.get(brand) === updatedAt) continue
      refreshedFor.set(brand, updatedAt)
      void usageStore
        .refreshProvider(brand)
        .catch(swallowTransient(undefined, 'usage refresh after reset'))
    }
  }
)
</script>
