<template>
  <div
    v-if="hasContent"
    class="flex items-center gap-3 px-2 pb-1.5 text-xs text-muted/80 font-mono"
  >
    <!-- Context window bar -->
    <div
      v-if="contextPct !== null"
      class="flex items-center gap-1.5"
    >
      <span class="text-muted/60">session</span>
      <div class="h-1.5 w-24 overflow-hidden rounded-full bg-elevated">
        <div
          class="h-full transition-[width] duration-300 ease-out"
          :class="contextBarColor"
          :style="{ width: `${Math.min(100, contextPct)}%` }"
        />
      </div>
      <span :class="contextTextColor">{{ contextPct }}%</span>
    </div>

    <!-- 5h reset countdown -->
    <div
      v-if="resetCountdown"
      class="flex items-center gap-1.5"
    >
      <span class="text-muted/60">5h</span>
      <span :class="overageColor">{{ resetCountdown }}</span>
      <span
        v-if="snapshot?.isUsingOverage"
        class="text-warning"
        >overage</span
      >
    </div>

    <!-- Replay cost summary (E2) — shown during and after history replay -->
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
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useUsageStore } from '@renderer/stores/usage'
import { useChatStore } from '@renderer/stores/chat'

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

const snapshot = computed(() => usageStore.get(chatStore.activeTerminalId))

const replayCost = computed(() => usageStore.getReplayCost(chatStore.currentConversationId))

const contextPct = computed<number | null>(() => {
  const s = snapshot.value
  if (!s?.contextUsedTokens || !s.contextLimit) return null
  return Math.round((s.contextUsedTokens / s.contextLimit) * 100)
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

const overageColor = computed(() => (snapshot.value?.isUsingOverage ? 'text-warning' : ''))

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
    (!!snapshot.value && (contextPct.value !== null || !!resetCountdown.value))
)
</script>
