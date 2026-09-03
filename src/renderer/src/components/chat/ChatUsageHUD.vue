<template>
  <div
    v-if="hasContent"
    class="flex items-center justify-between px-2 pb-1.5 text-xs text-muted/80 font-mono"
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
        class="text-muted/60"
        >{{ turnCount }} {{ turnCount === 1 ? 'turn' : 'turns' }}</span
      >
    </div>
    <div
      v-else
      class="shrink-0"
    />

    <!-- Right: everything else -->
    <div class="flex items-center gap-3">
      <!-- Token totals -->
      <div
        v-if="tokenSummary"
        class="flex items-center gap-1.5 text-muted/60"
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
        class="flex items-center gap-1.5 text-muted/60"
      >
        <span>cache</span>
        <span>{{ cacheSummary }}</span>
      </div>

      <!-- Dollar cost, when the stream reports one -->
      <div
        v-if="costSummary"
        class="flex items-center gap-1.5 text-muted/60"
      >
        <span>{{ costSummary }}</span>
      </div>

      <!-- Context window bar -->
      <div
        v-if="contextPct !== null"
        class="flex items-center gap-1.5"
      >
        <span class="text-muted/60">ctx</span>
        <div class="h-1.5 w-24 overflow-hidden rounded-full bg-elevated">
          <div
            class="h-full transition-[width] duration-300 ease-out"
            :class="contextBarColor"
            :style="{ width: `${contextPct}%` }"
          />
        </div>
        <span :class="contextTextColor">{{ contextPct }}%</span>
      </div>

      <!-- 5h window usage bar -->
      <div
        v-if="fiveHourPct !== null || resetCountdown !== null"
        class="flex items-center gap-1.5"
      >
        <span class="text-muted/60">5h</span>
        <template v-if="fiveHourPct !== null">
          <div class="h-1.5 w-16 overflow-hidden rounded-full bg-elevated">
            <div
              class="h-full transition-[width] duration-300 ease-out"
              :class="fiveHourBarColor"
              :style="{ width: `${Math.min(100, fiveHourPct)}%` }"
            />
          </div>
          <span :class="fiveHourTextColor">{{ fiveHourPct }}%</span>
        </template>
        <span class="text-muted/60">{{ resetCountdown }}</span>
        <span
          v-if="snapshot?.isUsingOverage"
          class="text-warning"
          >overage</span
        >
      </div>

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

      <!-- Cache miss warning -->
      <div
        v-if="snapshot?.cacheMissReason === 'tools_changed'"
        class="flex items-center gap-1 text-warning"
      >
        <UIcon
          name="i-lucide-triangle-alert"
          class="size-3"
        />
        <span>cache miss: tools changed</span>
      </div>

      <!-- Replay cost summary (E2) -->
      <div
        v-if="replayCost"
        class="flex items-center gap-1.5 text-muted/60"
      >
        <UIcon
          name="i-lucide-history"
          class="size-3"
        />
        <span
          >context reconstruction: ${{ replayCost.costUsd.toFixed(4) }} ({{ replayCost.turnCount }}
          {{ replayCost.turnCount === 1 ? 'turn' : 'turns' }})</span
        >
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useUsageStore } from '@renderer/stores/usage'
import { useChatStore } from '@renderer/stores/chat'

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
  const cost = positive(snapshot.value?.costUsd)
  if (cost == null) return null
  return `$${cost < 1 ? cost.toFixed(4) : cost.toFixed(2)}`
})

const contextBarColor = computed(() => {
  const pct = contextPct.value ?? 0
  if (pct < 50) return 'bg-success'
  if (pct < 75) return 'bg-warning'
  return 'bg-error'
})

const contextTextColor = computed(() => {
  const pct = contextPct.value ?? 0
  if (pct < 50) return 'text-success'
  if (pct < 75) return 'text-warning'
  return 'text-error'
})

const turnCount = computed(() => snapshot.value?.turnCount ?? null)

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

const fiveHourPct = computed<number | null>(() => {
  const s = snapshot.value
  if (s?.fiveHourPercentUsed != null) return Math.round(s.fiveHourPercentUsed)
  if (s?.fiveHourResetsAt) return null
  return null
})

const fiveHourBarColor = computed(() => {
  if (snapshot.value?.isUsingOverage) return 'bg-error'
  const pct = fiveHourPct.value ?? 0
  if (pct < 50) return 'bg-success'
  if (pct < 80) return 'bg-warning'
  return 'bg-error'
})

const fiveHourTextColor = computed(() => {
  if (snapshot.value?.isUsingOverage) return 'text-error'
  const pct = fiveHourPct.value ?? 0
  if (pct < 50) return ''
  if (pct < 80) return 'text-warning'
  return 'text-error'
})

const rateLimitPill = computed<{ label: string; class: string } | null>(() => {
  const s = snapshot.value
  if (!s?.rateLimitStatus) return null
  if (s.fiveHourResetsAt && s.fiveHourResetsAt * 1000 <= now.value) return null
  if (s.rateLimitStatus === 'rate_limited')
    return { label: 'RATE LIMITED', class: 'bg-error/20 text-error' }
  if (s.rateLimitStatus === 'throttled')
    return { label: 'THROTTLED', class: 'bg-warning/20 text-warning' }
  return null
})

const resetCountdown = computed<string | null>(() => {
  const s = snapshot.value
  if (!s?.fiveHourResetsAt) return null
  const remainingMs = s.fiveHourResetsAt * 1000 - now.value
  if (remainingMs <= 0) return 'resets now'
  const totalSec = Math.floor(remainingMs / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`
  const s2 = totalSec % 60
  return `${m}m${String(s2).padStart(2, '0')}s`
})

const hasContent = computed(
  () =>
    !!replayCost.value ||
    (!!snapshot.value &&
      (contextPct.value !== null ||
        !!tokenSummary.value ||
        !!cacheSummary.value ||
        !!costSummary.value ||
        fiveHourPct.value !== null ||
        resetCountdown.value !== null ||
        !!sessionLifetime.value ||
        !!rateLimitPill.value ||
        snapshot.value.cacheMissReason === 'tools_changed'))
)
</script>
