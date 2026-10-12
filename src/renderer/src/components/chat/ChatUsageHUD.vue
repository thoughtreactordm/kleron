<template>
  <!-- Responsive by container width, not viewport: the chat column can be narrow
       on a wide screen. As it thins, detail drops out of the row (widest-first:
       replay, cache, cost, tokens, turns) into the info popover, the bars
       shrink, and below @md only labels and percentages remain. -->
  <div
    v-if="hasContent"
    class="@container flex min-w-0 items-center justify-between gap-3 whitespace-nowrap px-2 pb-1.5 text-xs text-muted/80 font-mono"
  >
    <!-- Left: Session lifetime & turn count -->
    <div
      v-if="sessionLifetime || turnCount"
      class="flex items-center gap-1.5"
    >
      <UIcon
        name="i-lucide-timer"
        class="size-3 text-muted/60"
      />
      <span v-if="sessionLifetime">{{ sessionLifetime }}</span>
      <span
        v-if="turnCount"
        class="hidden text-muted/60 @lg:inline"
        >{{ turnCount }} {{ turnCount === 1 ? 'turn' : 'turns' }}</span
      >
    </div>
    <div
      v-else
      class="shrink-0"
    />

    <!-- Right: everything else -->
    <div class="flex min-w-0 items-center gap-3">
      <!-- Token totals -->
      <div
        v-if="tokenSummary"
        class="hidden items-center gap-1.5 text-muted/60 @2xl:flex"
      >
        <UIcon
          name="i-lucide-coins"
          class="size-3"
        />
        <span>{{ tokenSummary }}</span>
      </div>

      <!-- Cache token totals -->
      <div
        v-if="cacheSummary"
        class="hidden items-center gap-1.5 text-muted/60 @4xl:flex"
      >
        <span>cache</span>
        <span>{{ cacheSummary }}</span>
      </div>

      <!-- Dollar cost, when the stream reports one -->
      <div
        v-if="costSummary"
        class="hidden items-center gap-1.5 text-muted/60 @3xl:flex"
      >
        <span>{{ costSummary }}</span>
      </div>

      <!-- Metered credits, for brands that bill in credits instead of dollars (Kiro) -->
      <UTooltip
        v-if="creditSummary"
        :text="creditSummary.title"
      >
        <div class="hidden items-center gap-1.5 text-muted/60 @3xl:flex">
          <span>{{ creditSummary.label }}</span>
        </div>
      </UTooltip>

      <!-- Context window bar -->
      <div
        v-if="contextPct !== null"
        class="flex items-center gap-1.5"
      >
        <span class="text-muted/60">Ctx.</span>
        <UProgress
          :model-value="contextPct"
          :color="contextBarColor"
          size="xs"
          class="hidden w-12 @md:flex @3xl:w-20"
          :ui="{ base: 'h-1.5' }"
        />
        <span :class="contextTextColor">{{ contextPct }}%</span>
      </div>

      <!-- Provider plan usage: one session bar inline, sized like Ctx. Weekly,
           per-model and credit details are in the popover. -->
      <UPopover
        v-if="sessionChip || usageNotice"
        :ui="{ content: 'w-80' }"
      >
        <UTooltip :text="usageTitle">
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            :ui="{ base: 'px-1 py-0 gap-1.5 font-mono text-xs text-muted/80' }"
          >
            <template v-if="sessionChip">
              <span class="text-muted/60">{{ sessionChip.label }}</span>
              <UProgress
                :model-value="sessionChip.percentUsed"
                :color="snapshot?.isUsingOverage ? 'error' : usageColor(sessionChip.percentUsed)"
                size="xs"
                class="hidden w-12 @md:flex @3xl:w-20"
                :ui="{ base: 'h-1.5' }"
              />
              <span :class="sessionChip.textClass">{{ sessionChip.percentUsed }}%</span>
              <span
                v-if="sessionChip.countdown"
                class="hidden text-muted/60 @xl:inline"
                >{{ sessionChip.countdown }}</span
              >
              <UIcon
                v-if="hiddenAlert"
                name="i-lucide-triangle-alert"
                class="size-3"
                :class="hiddenAlert.class"
              />
            </template>
            <span
              v-else-if="provider?.signedOut"
              class="flex items-center gap-1 text-warning"
            >
              <UIcon
                name="i-lucide-log-in"
                class="size-3"
              />
              {{ usageNotice }}
            </span>
            <span
              v-else
              class="text-muted/60"
              >{{ usageNotice }}</span
            >
          </UButton>
        </UTooltip>

        <template #content>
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
                icon="i-lucide-refresh-cw"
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
            <UButton
              v-if="provider?.signedOut && brand"
              :label="signInLabel"
              icon="i-lucide-log-in"
              size="xs"
              color="warning"
              variant="subtle"
              block
              @click="signIn(brand)"
            />
            <p
              v-else-if="!popoverWindows.length && usageNotice"
              class="text-muted"
            >
              {{ usageNotice }}
            </p>

            <div
              v-for="w in popoverWindows"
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
                <span :class="textClassFor(w.percentUsed)">{{ Math.round(w.percentUsed) }}%</span>
              </div>
              <UProgress
                :model-value="w.percentUsed"
                :color="usageColor(w.percentUsed)"
                size="sm"
              />
              <div class="flex items-center justify-between gap-2 text-muted">
                <span>{{ w.subtitle }}</span>
                <span v-if="countdownFor(w)">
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

            <div
              class="flex items-center justify-between gap-2 border-t border-default pt-2 text-muted"
            >
              <span v-if="provider">{{ sourceLabel }} · updated {{ updatedAgo }}</span>
              <span v-else>from the live stream</span>
              <UButton
                v-if="provider?.statusUrl"
                label="Status page"
                size="xs"
                variant="link"
                color="neutral"
                trailing-icon="i-lucide-external-link"
                @click="openStatus"
              />
            </div>
          </div>
        </template>
      </UPopover>

      <!-- Rate-limit status pill -->
      <div
        v-if="rateLimitPill"
        class="flex items-center gap-1"
      >
        <span
          class="inline-flex items-center rounded-full px-1.5 py-0.5 type-micro leading-none"
          :class="rateLimitPill.class"
          >{{ rateLimitPill.label }}</span
        >
      </div>

      <!-- Cache miss warning: the icon stays, the text needs room -->
      <UTooltip
        v-if="cacheMissed"
        text="Cache miss: tools changed"
      >
        <div class="flex items-center gap-1 text-warning">
          <UIcon
            name="i-lucide-triangle-alert"
            class="size-3"
          />
          <span class="hidden @2xl:inline">cache miss: tools changed</span>
        </div>
      </UTooltip>

      <!-- Replay cost summary (E2) -->
      <div
        v-if="replaySummary"
        class="hidden items-center gap-1.5 text-muted/60 @5xl:flex"
      >
        <UIcon
          name="i-lucide-history"
          class="size-3"
        />
        <span>context reconstruction: {{ replaySummary }}</span>
      </div>

      <!-- Session details the row has no room for at this width -->
      <UPopover
        v-if="infoButtonClass"
        :ui="{ content: 'w-64' }"
      >
        <UButton
          icon="i-lucide-info"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Session details"
          :class="infoButtonClass"
          :ui="{ base: 'p-0.5 text-muted/60', leadingIcon: 'size-3.5' }"
        />

        <template #content>
          <div class="space-y-1.5 p-3 font-sans text-xs">
            <div class="pb-1 font-medium">Session details</div>
            <div
              v-for="row in detailRows"
              :key="row.label"
              class="flex items-center justify-between gap-3"
              :class="row.class"
            >
              <span :class="row.class ? '' : 'text-muted'">{{ row.label }}</span>
              <span class="font-mono">{{ row.value }}</span>
            </div>
          </div>
        </template>
      </UPopover>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useUsageStore } from '@renderer/stores/usage'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { timeAgo } from '@renderer/utils/timeAgo'
import { useProviderAccounts } from '@renderer/composables/useProviderAccounts'
import { agentBrandIcon, agentBrandLabel } from '@shared/agentBrands'
import {
  PROVIDER_SIGN_IN,
  formatCredit,
  formatResetCountdown,
  isOverPacing,
  KNOWN_WINDOWS,
  sessionWindowFor,
  sortWindowsByPressure,
  windowsAsOf,
  windowsForModel,
  usageColor,
  USAGE_DANGER_PCT,
  type ProviderUsageSource,
  type ProviderUsageWindow
} from '@shared/providerUsage'

const props = defineProps<{
  /**
   * The conversation this HUD reports on. Each chat panel passes its own bound
   * conversation so N mounted panels each show their OWN session lifetime,
   * tokens, cost and context bar — reading the store's focused projections
   * instead made every HUD mirror whichever thread happened to have focus.
   */
  conversationId?: string | null
}>()

const usageStore = useUsageStore()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()

// Tick once per second so the countdown updates without waiting for new events.
const now = ref(Date.now())
let tickHandle: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  tickHandle = setInterval(() => (now.value = Date.now()), 1000)
})
onUnmounted(() => {
  if (tickHandle) clearInterval(tickHandle)
})

const conversationId = computed(() => props.conversationId ?? null)

const effectiveTerminalId = computed(() => chatStore.usageTerminalIdFor(conversationId.value))

const snapshot = computed(() => usageStore.get(effectiveTerminalId.value))

const replayCost = computed(() => usageStore.getReplayCost(conversationId.value))

const contextPct = computed<number | null>(() => {
  const s = snapshot.value
  if (s?.contextPercentUsed != null) return Math.min(100, Math.round(s.contextPercentUsed))
  if (!s?.contextUsedTokens || !s.contextLimit) return null
  // Clamp to 100: before the authoritative window arrives the fallback
  // denominator can undershoot the true window on turn 1, so never render a
  // nonsensical >100% figure. Genuine saturation still reads as 100%.
  return Math.min(100, Math.round((s.contextUsedTokens / s.contextLimit) * 100))
})

function positive(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`
  return String(tokens)
}

const tokenSummary = computed<string | null>(() => {
  const s = snapshot.value
  const input = positive(s?.inputTokens)
  const output = positive(s?.outputTokens)
  if (input == null && output == null) return null
  if (input != null && output != null)
    return `${formatTokens(input)} in / ${formatTokens(output)} out`
  if (input != null) return `${formatTokens(input)} in`
  return `${formatTokens(output!)} out`
})

const cacheSummary = computed<string | null>(() => {
  const s = snapshot.value
  const cacheCreate = positive(s?.cacheCreateTokens)
  const cacheRead = positive(s?.cacheReadTokens)
  const total = (cacheCreate ?? 0) + (cacheRead ?? 0)
  return total > 0 ? formatTokens(total) : null
})

const costSummary = computed<string | null>(() => {
  const rawCost = positive(snapshot.value?.costUsd)
  if (rawCost == null) return null
  // F14: subtract replay cost so context reconstruction dollars are not shown twice
  const replay = replayCost.value?.costUsd ?? 0
  const cost = Math.max(0, rawCost - replay)
  if (cost <= 0) return null
  return `$${cost < 1 ? cost.toFixed(4) : cost.toFixed(2)}`
})

function formatCredits(value: number): string {
  return value < 1 ? value.toFixed(3) : value.toFixed(2)
}

/** Session credits inline; the last turn and its share of the plan in the tooltip. */
const creditSummary = computed<{ label: string; title: string } | null>(() => {
  const s = snapshot.value
  const total = positive(s?.creditsUsed)
  if (total == null) return null
  const unit = s?.creditUnit ?? 'credits'
  const turn = positive(s?.turnCreditsUsed)
  const allotment = provider.value?.credits.find((c) => c.unit === 'credits')?.total
  const share =
    turn != null && allotment ? ` (${((turn / allotment) * 100).toFixed(2)}% of plan)` : ''
  const last = turn != null ? `Last turn ${formatCredits(turn)} ${unit}${share}. ` : ''
  return {
    label: `${formatCredits(total)} ${unit}`,
    title: `${last}Session total ${formatCredits(total)} ${unit}.`
  }
})

const contextBarColor = computed<'success' | 'warning' | 'error'>(() => {
  const pct = contextPct.value ?? 0
  if (pct < 50) return 'success'
  if (pct < 75) return 'warning'
  return 'error'
})

const contextTextColor = computed(() => {
  const pct = contextPct.value ?? 0
  if (pct < 50) return 'text-success'
  if (pct < 75) return 'text-warning'
  return 'text-error'
})

const turnCount = computed(() => {
  const total = snapshot.value?.turnCount
  if (total == null) return null
  // F14: exclude replayed turns so retry reconstruction does not inflate turn count
  const replayTurns = replayCost.value?.turnCount ?? 0
  const net = total - replayTurns
  return net > 0 ? net : null
})

const sessionLifetime = computed<string | null>(() => {
  const s = snapshot.value
  if (!s?.sessionStartedAt) return null
  const elapsedMs = now.value - s.sessionStartedAt
  if (elapsedMs < 0) return null
  const totalSec = Math.floor(elapsedMs / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const sec = totalSec % 60
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m${String(sec).padStart(2, '0')}s`
  return `${sec}s`
})

// ── Provider plan usage ────────────────────────────────────────────────────

const showProviderUsage = computed(() => settingsStore.get('chat.hud.providerUsage') as boolean)

const brand = computed(() =>
  conversationId.value ? (chatStore.conversationBrand(conversationId.value) ?? null) : null
)

const brandLabel = computed(() => (brand.value ? agentBrandLabel(brand.value) : 'Provider'))
const brandIcon = computed(() => (brand.value ? agentBrandIcon(brand.value) : undefined))

/**
 * Account-level snapshot from main's poller, once the brand has been used.
 * `providerFor` fires one IPC request the first time a brand is asked for; the
 * guard set is non-reactive and the result lands in reactive state, so this
 * computed settles after one round trip and never loops.
 */
const provider = computed(() =>
  showProviderUsage.value ? usageStore.providerFor(brand.value) : null
)

/**
 * Claude's stream reports the same windows per turn (`rate_limit_event`); use
 * them until the account poll lands, and as the fallback when it fails.
 */
const streamWindows = computed<ProviderUsageWindow[]>(() => {
  const s = snapshot.value
  const out: ProviderUsageWindow[] = []
  if (!s) return out
  if (s.fiveHourPercentUsed != null) {
    const meta = KNOWN_WINDOWS.five_hour
    out.push({
      id: 'stream:five_hour',
      label: meta?.label ?? 'Session',
      subtitle: meta?.subtitle ?? '5-hour window',
      percentUsed: Math.max(0, Math.min(100, s.fiveHourPercentUsed)),
      resetsAt: s.fiveHourResetsAt != null ? s.fiveHourResetsAt * 1000 : null,
      windowMinutes: meta?.minutes ?? 5 * 60
    })
  }
  if (s.sevenDayPercentUsed != null) {
    const meta = KNOWN_WINDOWS.seven_day
    out.push({
      id: 'stream:seven_day',
      label: meta?.label ?? 'Weekly',
      subtitle: meta?.subtitle ?? '7-day window',
      percentUsed: Math.max(0, Math.min(100, s.sevenDayPercentUsed)),
      resetsAt: s.sevenDayResetsAt != null ? s.sevenDayResetsAt * 1000 : null,
      windowMinutes: meta?.minutes ?? 7 * 24 * 60
    })
  }
  return out
})

const windows = computed<ProviderUsageWindow[]>(() => {
  if (!showProviderUsage.value) return []
  const p = provider.value
  return windowsAsOf(p?.windows.length ? p.windows : streamWindows.value, now.value)
})

// Once a window's reset time passes, the provider's figures are stale: ask for
// fresh ones, once per snapshot, so the next reset time and usage come in.
let refreshedFor = 0
watch(
  () => (provider.value?.windows ?? []).some((w) => w.resetsAt != null && w.resetsAt <= now.value),
  (passed) => {
    const p = provider.value
    if (!passed || !p || !brand.value || refreshedFor === p.updatedAt) return
    refreshedFor = p.updatedAt
    void usageStore.refreshProvider(brand.value).catch(() => {})
  }
)

/**
 * The conversation's model. Claude reports it on every usage event; other
 * runtimes (Antigravity) don't emit usage events, so fall back to the model of
 * the agent selected for this conversation.
 */
const conversationModel = computed<string | null>(
  () => snapshot.value?.model ?? chatStore.agentConfigFor(conversationId.value)?.model ?? null
)

/** Windows for this conversation's model: a pooled provider shows only its pool. */
const modelWindows = computed(() => windowsForModel(windows.value, conversationModel.value))

const popoverWindows = computed(() => sortWindowsByPressure(modelWindows.value))

// Literal class names, so Tailwind keeps them. Below the warning level the
// percent stays in the default text colour.
const TEXT_CLASS: Record<'success' | 'warning' | 'error', string> = {
  success: '',
  warning: 'text-warning',
  error: 'text-error'
}

function textClassFor(pct: number): string {
  return TEXT_CLASS[usageColor(pct)]
}

function countdownFor(w: ProviderUsageWindow): string | null {
  return formatResetCountdown(w.resetsAt, now.value)
}

const sessionWindow = computed(() => sessionWindowFor(windows.value, conversationModel.value))

/** The one inline bar: the session window, or null when there is none to draw. */
const sessionChip = computed(() => {
  const w = sessionWindow.value
  if (!w) return null
  const pct = Math.round(w.percentUsed)
  const overage = snapshot.value?.isUsingOverage
  return {
    label: w.label,
    percentUsed: pct,
    countdown: countdownFor(w),
    textClass: overage ? 'text-error' : textClassFor(pct)
  }
})

/**
 * Flags pressure the inline bar can't show: another window (usually a weekly
 * cap) at or above the danger level, or overage. Details are in the popover.
 */
const hiddenAlert = computed<{ class: string; text: string } | null>(() => {
  const shown = sessionWindow.value
  const hot = sortWindowsByPressure(modelWindows.value).find(
    (w) => w.id !== shown?.id && w.percentUsed >= USAGE_DANGER_PCT
  )
  if (hot) return { class: 'text-error', text: `${hot.label} ${Math.round(hot.percentUsed)}%` }
  if (snapshot.value?.isUsingOverage) return { class: 'text-warning', text: 'using overage' }
  return null
})

/** Short state for brands with no windows to draw yet. */
const usageNotice = computed<string | null>(() => {
  if (!showProviderUsage.value || !brand.value) return null
  const p = provider.value
  if (!p) return null
  if (p.unmetered) return null
  if (p.signedOut) return `${brandLabel.value}: not signed in`
  if (p.notStarted) return 'plan usage after first request'
  if (p.windows.length) return null
  if (p.credits.length) {
    const c = p.credits[0]
    return `${c.label.toLowerCase()} ${formatCredit(c)}`
  }
  if (p.error) return 'plan usage unavailable'
  return null
})

const usageTitle = computed(() => {
  const base = brand.value ? `${brandLabel.value} plan usage` : 'Plan usage'
  const alert = hiddenAlert.value ? ` (${hiddenAlert.value.text})` : ''
  return `${base}${alert} — click for details`
})

const SOURCE_LABELS: Record<ProviderUsageSource, string> = {
  'oauth-api': 'account API',
  'session-log': 'CLI session log',
  'language-server': 'language server',
  'api-key': 'API key',
  'ide-state': 'IDE login',
  'cli-command': 'CLI command',
  none: 'no source'
}

const sourceLabel = computed(() => (provider.value ? SOURCE_LABELS[provider.value.source] : ''))

const updatedAgo = computed(() => {
  void now.value
  const p = provider.value
  if (!p) return ''
  return timeAgo(p.updatedAt)
})

const refreshing = ref(false)
async function refresh(): Promise<void> {
  if (!brand.value || refreshing.value) return
  refreshing.value = true
  try {
    await usageStore.refreshProvider(brand.value)
  } finally {
    refreshing.value = false
  }
}

const { signIn } = useProviderAccounts()

const signInLabel = computed(() => {
  const remedy = brand.value ? PROVIDER_SIGN_IN[brand.value] : undefined
  if (remedy?.kind === 'cli') return `Sign in (${remedy.command})`
  if (remedy?.kind === 'api-key') return 'Add API key'
  return 'Re-check sign-in'
})

function openStatus(): void {
  const url = provider.value?.statusUrl
  if (url) void window.api.openExternal(url)
}

const rateLimitPill = computed<{ label: string; class: string } | null>(() => {
  const s = snapshot.value
  if (!s?.rateLimitStatus || s.rateLimitStatus === 'allowed') return null
  const [status, windowType] = s.rateLimitStatus.split(':')
  const resetsAt =
    windowType === 'seven_day'
      ? (s.sevenDayResetsAt ?? s.fiveHourResetsAt)
      : (s.fiveHourResetsAt ?? s.sevenDayResetsAt)
  if (resetsAt && resetsAt * 1000 <= now.value) return null
  if (status === 'rate_limited') return { label: 'RATE LIMITED', class: 'bg-error/20 text-error' }
  if (status === 'throttled') return { label: 'THROTTLED', class: 'bg-warning/20 text-warning' }
  return null
})

const cacheMissed = computed(() => snapshot.value?.cacheMissReason === 'tools_changed')

const replaySummary = computed<string | null>(() => {
  const r = replayCost.value
  if (!r || (r.costUsd <= 0 && r.turnCount <= 0)) return null
  return `$${r.costUsd.toFixed(4)} (${r.turnCount} ${r.turnCount === 1 ? 'turn' : 'turns'})`
})

/** Everything the info popover lists; the inline row drops these as it narrows. */
const detailRows = computed(() => {
  const s = snapshot.value
  const rows: { label: string; value: string; class?: string }[] = []
  if (sessionLifetime.value) rows.push({ label: 'Session', value: sessionLifetime.value })
  if (turnCount.value) rows.push({ label: 'Turns', value: String(turnCount.value) })
  if (tokenSummary.value) rows.push({ label: 'Tokens', value: tokenSummary.value })
  const cacheRead = positive(s?.cacheReadTokens)
  const cacheCreate = positive(s?.cacheCreateTokens)
  if (cacheRead != null) rows.push({ label: 'Cache read', value: formatTokens(cacheRead) })
  if (cacheCreate != null) rows.push({ label: 'Cache write', value: formatTokens(cacheCreate) })
  if (costSummary.value) rows.push({ label: 'Cost', value: costSummary.value })
  if (creditSummary.value) rows.push({ label: 'Credits', value: creditSummary.value.label })
  if (replaySummary.value)
    rows.push({ label: 'Context reconstruction', value: replaySummary.value })
  if (cacheMissed.value)
    rows.push({ label: 'Cache miss', value: 'tools changed', class: 'text-warning' })
  return rows
})

/**
 * Shows the info button below the widest breakpoint at which a present detail is
 * still hidden inline, so it disappears once the row can carry everything.
 * Literal class names, so Tailwind keeps them.
 */
const infoButtonClass = computed<string | null>(() => {
  if (replaySummary.value) return '@5xl:hidden'
  if (cacheSummary.value) return '@4xl:hidden'
  if (costSummary.value || creditSummary.value) return '@3xl:hidden'
  if (tokenSummary.value) return '@2xl:hidden'
  if (turnCount.value) return '@lg:hidden'
  return null
})

const hasContent = computed(
  () =>
    !!replaySummary.value ||
    !!sessionChip.value ||
    !!usageNotice.value ||
    (!!snapshot.value &&
      (contextPct.value !== null ||
        !!tokenSummary.value ||
        !!cacheSummary.value ||
        !!costSummary.value ||
        !!creditSummary.value ||
        !!sessionLifetime.value ||
        !!rateLimitPill.value ||
        cacheMissed.value))
)
</script>
