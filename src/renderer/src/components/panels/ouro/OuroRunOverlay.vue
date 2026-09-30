<template>
  <div class="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-col gap-2 p-3">
    <div
      class="pointer-events-auto ml-auto flex w-full max-w-md flex-col gap-2 rounded-md border border-default bg-elevated/95 p-3 shadow-sm backdrop-blur-sm"
    >
      <div class="flex items-center gap-2 min-w-0">
        <UBadge
          :color="badgeColor"
          variant="subtle"
          size="sm"
          class="shrink-0"
        >
          {{ statusLabel }}
        </UBadge>
        <span class="type-micro text-muted truncate">
          Iter {{ iteration }}
          <template v-if="activeNodeId"> · {{ activeNodeId.slice(0, 8) }}</template>
        </span>
        <div class="flex-1" />
        <UTooltip :text="startTitle">
          <UButton
            icon="i-lucide-play"
            size="xs"
            color="primary"
            variant="soft"
            :disabled="!canStart"
            :loading="starting"
            @click="emit('start')"
          >
            Start
          </UButton>
        </UTooltip>
        <UTooltip text="Kill run">
          <UButton
            icon="i-lucide-octagon-x"
            size="xs"
            color="error"
            variant="solid"
            :disabled="!canKill"
            :loading="killing"
            @click="emit('kill')"
          >
            Kill
          </UButton>
        </UTooltip>
      </div>

      <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between gap-2 type-micro text-muted">
          <span>Tokens</span>
          <span class="tabular-nums text-toned">
            {{ formatTokens(tokensSpent) }}
            <template v-if="tokenCap > 0"> / {{ formatTokens(tokenCap) }}</template>
          </span>
        </div>
        <UProgress
          v-if="tokenCap > 0"
          :model-value="tokensSpent"
          :max="tokenCap"
          size="xs"
          :color="tokenPct >= 90 ? 'error' : tokenPct >= 70 ? 'warning' : 'primary'"
        />
        <div
          v-else
          class="h-1 rounded-full bg-accented"
        >
          <div
            class="h-1 rounded-full bg-primary/60"
            :style="{ width: tokensSpent > 0 ? '100%' : '0%' }"
          />
        </div>

        <div class="flex items-center justify-between gap-2 type-micro text-muted">
          <span>Cost</span>
          <span class="tabular-nums text-toned">
            {{ formatUsd(costSpent) }}
            <template v-if="costCap > 0"> / {{ formatUsd(costCap) }}</template>
          </span>
        </div>
        <UProgress
          v-if="costCap > 0"
          :model-value="costSpent"
          :max="costCap"
          size="xs"
          :color="costPct >= 90 ? 'error' : costPct >= 70 ? 'warning' : 'primary'"
        />
        <div
          v-else
          class="h-1 rounded-full bg-accented"
        >
          <div
            class="h-1 rounded-full bg-primary/60"
            :style="{ width: costSpent > 0 ? '100%' : '0%' }"
          />
        </div>
      </div>

      <p
        v-if="error"
        class="type-micro text-error"
      >
        {{ error }}
      </p>
      <p
        v-else-if="pauseReason && !gate"
        class="type-micro text-warning"
      >
        {{ pauseReason }}
      </p>

      <OuroCheckpointPrompt
        v-if="gate"
        :gate="gate"
        :deciding="deciding"
        :error="decideError"
        @decide="emit('decide', $event)"
      />

      <div
        v-if="trace.length"
        class="max-h-28 overflow-y-auto rounded border border-default bg-default/60"
      >
        <ul class="divide-y divide-default">
          <li
            v-for="entry in trace"
            :key="entry.id"
            class="flex items-start gap-2 px-2 py-1 type-micro"
          >
            <span
              class="mt-0.5 size-1.5 shrink-0 rounded-full"
              :class="toneDot(entry.tone)"
            />
            <span class="min-w-0 flex-1 truncate text-toned">
              {{ entry.label }}
              <span
                v-if="entry.detail"
                class="text-dimmed"
              >
                · {{ entry.detail }}
              </span>
            </span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { CheckpointDecisionInput, RunState } from '@shared/loop'
import {
  budgetRatio,
  formatTokens,
  formatUsd,
  runStatusLabel,
  runStatusTone,
  type TraceEntry
} from './runOverlay'
import OuroCheckpointPrompt from './OuroCheckpointPrompt.vue'
import type { CheckpointGateView } from './checkpointUx'

const props = defineProps<{
  state: RunState | null
  activeNodeId: string | null
  trace: TraceEntry[]
  tokenCap: number
  costCap: number
  canStart: boolean
  canKill: boolean
  starting: boolean
  killing: boolean
  dirty: boolean
  error?: string | null
  gate?: CheckpointGateView | null
  deciding?: boolean
  decideError?: string | null
}>()

const emit = defineEmits<{
  start: []
  kill: []
  decide: [input: CheckpointDecisionInput]
}>()

const statusLabel = computed(() => runStatusLabel(props.state?.status))
const badgeColor = computed(() => runStatusTone(props.state?.status))
const iteration = computed(() => props.state?.iteration ?? 0)
const tokensSpent = computed(() => props.state?.budgetSpent.tokens ?? 0)
const costSpent = computed(() => props.state?.budgetSpent.costUsd ?? 0)
const pauseReason = computed(() => props.state?.pauseReason || props.state?.error || null)

const tokenPct = computed(() => {
  const r = budgetRatio(tokensSpent.value, props.tokenCap)
  return r == null ? 0 : Math.round(r * 100)
})

const costPct = computed(() => {
  const r = budgetRatio(costSpent.value, props.costCap)
  return r == null ? 0 : Math.round(r * 100)
})

const startTitle = computed(() => {
  if (props.dirty) return 'Save the loop before starting a run'
  if (!props.canStart && props.starting) return 'Starting…'
  if (!props.canStart) return 'Start run'
  return 'Start run'
})

function toneDot(tone: TraceEntry['tone']): string {
  switch (tone) {
    case 'info':
      return 'bg-info'
    case 'success':
      return 'bg-success'
    case 'warning':
      return 'bg-warning'
    case 'error':
      return 'bg-error'
    default:
      return 'bg-muted'
  }
}
</script>
