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
      <ol class="space-y-2">
        <li
          v-for="(step, i) in result.steps"
          :key="i"
          class="flex items-center gap-2.5 text-sm"
        >
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-full"
            :class="STEP_LOOK[step.kind].chip"
          >
            <UIcon
              :name="STEP_LOOK[step.kind].icon"
              class="size-3.5"
            />
          </span>
          <span :class="step.kind === 'skip' ? 'text-muted' : 'text-default'">{{
            step.label
          }}</span>
          <UBadge
            v-if="step.tier && step.kind !== 'skip'"
            :color="TIER_COLOR[step.tier]"
            variant="subtle"
            size="sm"
            :label="TIER_LABEL[step.tier]"
          />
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
  type RouteStep,
  type RouteStepKind,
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

/** Icon and chip tint per step: the starting policy is neutral, rules that move the route are primary. */
const STEP_LOOK: Record<RouteStepKind, { icon: string; chip: string }> = {
  policy: { icon: 'i-lucide-table-2', chip: 'bg-elevated text-muted' },
  skip: { icon: 'i-lucide-circle-slash', chip: 'bg-elevated/60 text-dimmed' },
  ceiling: { icon: 'i-lucide-arrow-down-to-line', chip: 'bg-primary/10 text-primary' },
  floor: { icon: 'i-lucide-arrow-up-from-line', chip: 'bg-primary/10 text-primary' },
  bump: { icon: 'i-lucide-gauge', chip: 'bg-primary/10 text-primary' },
  clamp: { icon: 'i-lucide-fold-vertical', chip: 'bg-primary/10 text-primary' },
  local: { icon: 'i-lucide-hard-drive', chip: 'bg-primary/10 text-primary' },
  climb: { icon: 'i-lucide-chevrons-up', chip: 'bg-primary/10 text-primary' },
  pick: { icon: 'i-lucide-check', chip: 'bg-primary/10 text-primary' },
  none: { icon: 'i-lucide-circle-x', chip: 'bg-error/10 text-error' }
}

interface TryResult {
  /** The steps taken; a normal pick is left to the result row. */
  steps: RouteStep[]
  pick?: { model: string; tier: Tier }
  fallback?: string
}

const result = computed<TryResult>(() => {
  const p = props.profile
  const entries = new Map(props.status?.entries.map((e) => [e.id, e]) ?? [])
  const trail = { reasons: [] as string[], steps: [] as RouteStep[] }
  // A normal pick shows in the result row; a short-circuit keeps its step, which says why.
  const steps = (keepPick = false): RouteStep[] =>
    trail.steps.filter((st) => keepPick || st.kind !== 'pick')
  try {
    const decision = decideRoute(
      {
        candidates: routeCandidates(
          p.ladder,
          props.status?.issues ?? [],
          (id) => entries.get(id)?.runnable === true,
          trail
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
      trail
    )
    return {
      steps: steps(decision.shortCircuit),
      pick: { model: decision.model, tier: decision.tier },
      fallback: p.escalateOnFailure ? decision.escalationPath[0] : undefined
    }
  } catch (err) {
    if (err instanceof RouteError) return { steps: steps() }
    throw err
  }
})
</script>
