<template>
  <div class="mt-2 flex min-w-0 items-center gap-2 pt-1.5 text-sm leading-5 text-muted">
    <!-- Polite live region: announces phase transitions without spamming every 1s timer tick. -->
    <span
      class="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      >{{ announcedStatus }}</span
    >

    <UIcon
      :name="status.icon"
      aria-hidden="true"
      class="size-4 shrink-0"
      :class="iconClass"
    />

    <div class="flex min-w-0 items-baseline gap-2">
      <span
        aria-hidden="true"
        class="busy-shimmer min-w-0 truncate"
        >{{ status.label }}</span
      >

      <template v-if="status.detail">
        <span
          aria-hidden="true"
          class="shrink-0 text-dimmed/60"
          >·</span
        >
        <span
          aria-hidden="true"
          class="min-w-0 max-w-48 truncate text-dimmed"
          >{{ status.detail }}</span
        >
      </template>

      <span
        aria-hidden="true"
        class="shrink-0 text-dimmed/60"
        >·</span
      >

      <span
        aria-hidden="true"
        class="shrink-0 tabular-nums text-dimmed"
        >{{ elapsedLabel }}</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatElapsedTimer, type LiveBusyStatus } from '@shared/chat/liveActivity'
import { useSharedNow } from '@renderer/composables/useSubagentStatus'

const props = defineProps<{
  status: LiveBusyStatus
}>()

const now = useSharedNow()

const elapsedLabel = computed(() => formatElapsedTimer(now.value - props.status.startedAt))

const iconClass = computed(() => {
  if (props.status.phase === 'connecting') {
    return 'animate-spin motion-reduce:animate-none text-primary'
  }
  if (props.status.phase === 'waiting-permission') {
    return 'text-warning'
  }
  return 'animate-pulse motion-reduce:animate-none text-primary'
})

// Announce initial status on mount and subsequent phase transitions only.
const announcedStatus = ref(props.status.label)

watch(
  () => props.status.phase,
  (nextPhase, prevPhase) => {
    if (nextPhase !== prevPhase) {
      announcedStatus.value = props.status.label
    }
  }
)
</script>

<style scoped>
.busy-shimmer {
  color: var(--ui-text-muted);
  background-image: linear-gradient(
    100deg,
    var(--ui-text-muted) 0%,
    var(--ui-text-muted) 38%,
    var(--ui-text-highlighted) 50%,
    var(--ui-text-muted) 62%,
    var(--ui-text-muted) 100%
  );
  background-size: 240% 100%;
  background-position: 100% 0;
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: busy-label-shimmer 2.2s linear infinite;
}

@keyframes busy-label-shimmer {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -140% 0;
  }
}

@media (prefers-reduced-motion: reduce), (forced-colors: active) {
  .busy-shimmer {
    animation: none;
    background-image: none;
    -webkit-text-fill-color: currentcolor;
  }
}
</style>
