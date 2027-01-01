// Shared provider-usage chip derivation and ref-counted background polling registry.
// Both BottomBarPlanUsage and Hub UsageStrip consume this so thresholds, headlines, popovers,
// and polling lifecycle stay in lockstep — polling only stops when the last consumer unmounts.

import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import {
  compactCredit,
  compactWindowLabel,
  formatResetCountdown,
  headlineWindows,
  sortWindowsByPressure,
  usageColor,
  windowsAsOf,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { swallowTransient } from '@shared/errorStrategy'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useUsageStore } from '@renderer/stores/usage'
import { ACCOUNT_BRANDS, useProviderAccounts } from '@renderer/composables/useProviderAccounts'

export type UsageTone = 'error' | 'warning' | 'normal'

export interface HeadlineItem {
  id: string
  /** Short muted prefix (`5h`, `7d`); null for a credit balance. */
  tag: string | null
  value: string
  tone: UsageTone
  /** Text colour class for compact bottom-bar chips (`text-error` | `text-warning` | `''`). */
  textClass: string
  /** Text colour class for elevated strip rows (`text-error` | `text-warning` | `'text-toned'`). */
  stripTextClass: string
  /** Long form for the tooltip. */
  describe: string
}

export interface UsageChip {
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

export function usageTone(percentUsed: number | null | undefined): UsageTone {
  if (percentUsed == null) return 'normal'
  const color = usageColor(percentUsed)
  if (color === 'error') return 'error'
  if (color === 'warning') return 'warning'
  return 'normal'
}

export function usageToneClass(
  percentUsed: number | null | undefined,
  normalClass: '' | 'text-toned' = ''
): string {
  const tone = usageTone(percentUsed)
  if (tone === 'error') return 'text-error'
  if (tone === 'warning') return 'text-warning'
  return normalClass
}

export function windowItem(w: ProviderUsageWindow, now: number): HeadlineItem {
  const countdown = formatResetCountdown(w.resetsAt, now)
  const pct = Math.round(w.percentUsed)
  return {
    id: w.id,
    tag: compactWindowLabel(w),
    value: `${pct}%`,
    tone: usageTone(w.percentUsed),
    textClass: usageToneClass(w.percentUsed, ''),
    stripTextClass: usageToneClass(w.percentUsed, 'text-toned'),
    describe: `${w.label} ${pct}%${countdown ? `, resets in ${countdown}` : ''}`
  }
}

/** The figures for a brand: its headline windows, else its first credit line. */
export function headlineFor(
  provider: ProviderUsageSnapshot,
  windows: ProviderUsageWindow[],
  now: number
): HeadlineItem[] {
  const { session, long } = headlineWindows(windows)
  const shown = [session, long].filter((w): w is ProviderUsageWindow => w !== null)
  if (shown.length) return shown.map((w) => windowItem(w, now))
  for (const c of provider.credits) {
    const compact = compactCredit(c)
    if (!compact) continue
    return [
      {
        id: `credit:${c.label}`,
        tag: null,
        value: compact.text,
        tone: usageTone(compact.percentUsed),
        textClass: usageToneClass(compact.percentUsed, ''),
        stripTextClass: usageToneClass(compact.percentUsed, 'text-toned'),
        describe: `${c.label} ${compact.text}`
      }
    ]
  }
  return []
}

// Ref-counted background polling registry shared across all mounted consumers (BottomBarPlanUsage,
// Hub UsageStrip). Main's `usage:background` accepts the active brand list and replaces it, so we
// merge every consumer's brands and only clear with `[]` when no consumer needs polling anymore.
const consumerBrands = new Map<symbol, readonly AgentBrand[]>()
const refreshedFor = new Map<AgentBrand, number>()
const sharedNow = ref(Date.now())
let tickHandle: ReturnType<typeof setInterval> | null = null
let lastSentKey: string | null = null

function startClock(): void {
  if (tickHandle) return
  sharedNow.value = Date.now()
  tickHandle = setInterval(() => {
    sharedNow.value = Date.now()
  }, 15_000)
}

function stopClock(): void {
  if (!tickHandle) return
  clearInterval(tickHandle)
  tickHandle = null
}

function unionBrands(): AgentBrand[] {
  const active = new Set<AgentBrand>()
  for (const brands of consumerBrands.values()) {
    for (const brand of brands) active.add(brand)
  }
  return ACCOUNT_BRANDS.filter((brand) => active.has(brand))
}

function syncBackgroundPolling(): void {
  if (consumerBrands.size === 0) {
    stopClock()
    const shouldStop = lastSentKey !== null && lastSentKey !== ''
    lastSentKey = null
    if (shouldStop) {
      void window.api
        .usageSetBackground([])
        .catch(swallowTransient(undefined, 'usage background stop'))
    }
    return
  }

  const union = unionBrands()
  const nextKey = union.join(',')
  if (nextKey === lastSentKey) return
  lastSentKey = nextKey
  window.api.usageSetBackground(union).catch((err: unknown) => {
    console.warn('[usage] could not update background polling', err)
  })
}

/** Test-only reset for module-level polling state between suites. */
export function _resetPlanUsagePollingForTests(): void {
  consumerBrands.clear()
  refreshedFor.clear()
  stopClock()
  lastSentKey = null
}

export interface PlanUsageChipsOptions {
  /** Whether this consumer is enabled (e.g. its visibility setting). Defaults to `true`. */
  enabled?: MaybeRefOrGetter<boolean>
}

export interface PlanUsageChipsApi {
  pollBrands: ComputedRef<AgentBrand[]>
  chips: ComputedRef<UsageChip[]>
  now: Readonly<Ref<number>>
}

export function usePlanUsageChips(options: PlanUsageChipsOptions = {}): PlanUsageChipsApi {
  const usageStore = useUsageStore()
  const capStore = useCapabilitiesStore()
  const { accountFor } = useProviderAccounts()

  const consumerId = Symbol('planUsageConsumer')
  startClock()

  const enabled = computed(() =>
    options.enabled === undefined ? true : Boolean(toValue(options.enabled))
  )

  /**
   * Brands set up here (CLI installed, key present). Signed-out brands stay in so a sign-in
   * elsewhere shows up. Waits for the CLI probe, since an uninstalled CLI reads as installed until
   * then. Main paces each fetcher (Kiro's CLI runs at most every few hours).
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
      consumerBrands.set(consumerId, [...pollBrands.value])
      syncBackgroundPolling()
    },
    { immediate: true }
  )

  /** One chip per polled brand that has a window or a credit balance to show. */
  const chips = computed<UsageChip[]>(() =>
    pollBrands.value.flatMap((brand) => {
      const provider = usageStore.providerByBrand[brand]
      const account = accountFor(brand)
      if (!provider || provider.signedOut || provider.unmetered || !account) return []
      const windows = windowsAsOf(provider.windows, sharedNow.value)
      const headline = headlineFor(provider, windows, sharedNow.value)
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

  // Past a window's reset time the cached figures are stale, so ask for fresh ones once per
  // snapshot. The string source fires only when the set changes: Antigravity keeps reporting a past
  // reset and must not refresh every tick.
  watch(
    () =>
      pollBrands.value
        .filter((brand) =>
          (usageStore.providerByBrand[brand]?.windows ?? []).some(
            (w) => w.resetsAt != null && w.resetsAt <= sharedNow.value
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

  if (getCurrentScope()) {
    onScopeDispose(() => {
      consumerBrands.delete(consumerId)
      syncBackgroundPolling()
    })
  }

  return { pollBrands, chips, now: sharedNow }
}
