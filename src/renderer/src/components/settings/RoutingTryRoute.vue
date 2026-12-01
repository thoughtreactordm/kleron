<template>
  <UCard :ui="{ body: 'space-y-4' }">
    <div class="flex flex-wrap items-center gap-3">
      <USelect
        v-model="taskClass"
        :items="classItems"
        value-key="value"
        class="w-36"
        aria-label="Task class"
      />
      <UFieldGroup aria-label="Complexity">
        <UButton
          v-for="n in COMPLEXITIES"
          :key="n"
          :label="String(n)"
          size="sm"
          :color="complexity === n ? 'primary' : 'neutral'"
          :variant="complexity === n ? 'solid' : 'outline'"
          :aria-pressed="complexity === n"
          class="w-8 justify-center"
          @click="complexity = n"
        />
      </UFieldGroup>
      <span class="text-xs text-muted">{{ COMPLEXITY_HINT[complexity] }}</span>
      <span class="flex-1" />
      <UCheckbox
        v-model="unsure"
        label="Profiler unsure"
      />
    </div>

    <p
      v-if="!status"
      class="text-sm text-muted"
    >
      Checking which models can run…
    </p>
    <template v-else>
      <ol class="space-y-1.5">
        <li
          v-for="(step, i) in result.reasons"
          :key="i"
          class="flex items-start gap-2 text-sm text-muted"
        >
          <UIcon
            name="i-lucide-chevron-right"
            class="size-4 shrink-0 mt-0.5 text-dimmed"
          />
          <span>{{ step }}</span>
        </li>
      </ol>

      <div
        class="flex flex-wrap items-center gap-3 rounded-md px-3 py-2"
        :class="result.pick ? 'bg-elevated/60' : 'bg-error/10'"
      >
        <UIcon
          :name="result.pick ? 'i-lucide-corner-down-right' : 'i-lucide-circle-x'"
          class="size-4"
          :class="result.pick ? 'text-primary' : 'text-error'"
        />
        <template v-if="result.pick">
          <span class="font-mono text-sm text-highlighted">{{ result.pick.model }}</span>
          <UBadge
            :color="TIER_COLOR[result.pick.tier]"
            variant="subtle"
            size="sm"
            :label="TIER_LABEL[result.pick.tier]"
          />
        </template>
        <span
          v-else
          class="text-sm text-error"
          >No model on this ladder can take it</span
        >
        <span class="flex-1" />
        <span
          v-if="result.fallback"
          class="text-xs text-muted"
          >on failure → <span class="font-mono">{{ result.fallback }}</span></span
        >
      </div>
    </template>

    <p class="text-xs text-dimmed">
      Runs the router's own decision on this profile. The peer cap, delegate budgets and Familiar
      runs aren't simulated.
    </p>
  </UCard>
</template>

<script setup lang="ts">
// Try a route (spec-settings-routing RS10): the router's pure decision
// (`decideRoute`, the same code `kleron_delegate_route` runs after profiling),
// fed a profile built from the inputs and the ladder status main already reports.

import { computed, ref } from 'vue'
import {
  RouteError,
  TASK_CLASSES,
  decideRoute,
  routeCandidates,
  type Complexity,
  type LadderStatus,
  type RoutingProfile,
  type TaskClass,
  type Tier
} from '@shared/delegate/route'
import { TIER_COLOR, TIER_LABEL } from '@renderer/utils/delegateTier'

const props = defineProps<{
  profile: RoutingProfile
  /** The ladder status for `profile` (runnable + capabilities); undefined while it loads. */
  status?: LadderStatus
}>()

const COMPLEXITIES: Complexity[] = [1, 2, 3, 4, 5]
const COMPLEXITY_HINT: Record<Complexity, string> = {
  1: 'trivial',
  2: 'simple',
  3: 'moderate',
  4: 'hard',
  5: 'expert'
}
const classItems = TASK_CLASSES.map((c) => ({ value: c, label: c }))

const taskClass = ref<TaskClass>('codegen')
const complexity = ref<Complexity>(3)
const unsure = ref(false)

interface TryResult {
  reasons: string[]
  pick?: { model: string; tier: Tier }
  fallback?: string
}

const result = computed<TryResult>(() => {
  const p = props.profile
  const entries = new Map(props.status?.entries.map((e) => [e.id, e]) ?? [])
  const reasons: string[] = []
  try {
    const decision = decideRoute(
      {
        candidates: routeCandidates(
          p.ladder,
          props.status?.issues ?? [],
          (id) => entries.get(id)?.runnable === true,
          reasons
        ),
        capabilities: (id) => {
          const e = entries.get(id)
          return e && { tools: e.tools, vision: e.vision, contextLength: e.contextLength }
        },
        minTier: p.minTier,
        confidenceThreshold: p.confidenceThreshold,
        preferLocal: p.preferLocal,
        // No prompt or preload, so nothing measured forces a capability.
        hard: { write: false, vision: false, longCtx: false, tokenEstimate: 0 }
      },
      {
        taskClass: taskClass.value,
        complexity: complexity.value,
        // The heuristic profiler's rule: code generation writes files.
        needsWrite: taskClass.value === 'codegen',
        needsVision: false,
        needsLongCtx: false,
        confidence: unsure.value ? 0 : 1
      },
      reasons
    )
    return {
      reasons: decision.reasons,
      pick: { model: decision.model, tier: decision.tier },
      fallback: p.escalateOnFailure ? decision.escalationPath[0] : undefined
    }
  } catch (err) {
    if (err instanceof RouteError) return { reasons: err.reasons }
    throw err
  }
})
</script>
