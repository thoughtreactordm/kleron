<template>
  <!-- `.stop`: as in DelegateRouteBadge, the host row is clickable. -->
  <span
    class="inline-flex shrink-0"
    @click.stop
    @keydown.enter.stop
    @keydown.space.stop
  >
    <UPopover
      :content="{ side: 'top', align: 'end', sideOffset: 6 }"
      :ui="{ content: 'w-96 max-w-[90vw]' }"
    >
      <UBadge
        :key="String(checks.state === 'running')"
        :label="view.label"
        :color="view.color"
        :leading-icon="view.icon"
        size="sm"
        variant="subtle"
        class="cursor-pointer"
        :ui="checks.state === 'running' ? { leadingIcon: 'animate-spin' } : undefined"
        :aria-label="`${view.label}: show details`"
      />

      <template #content>
        <div class="flex max-h-80 flex-col gap-2 overflow-y-auto p-3 text-xs">
          <p class="text-muted">{{ view.hint }}</p>
          <ul
            v-if="checks.gates?.length"
            class="flex flex-col gap-2"
          >
            <li
              v-for="(gate, i) in checks.gates"
              :key="i"
              class="flex items-start gap-1.5"
            >
              <UIcon
                :name="gateView(gate).icon"
                class="mt-px size-3.5 shrink-0"
                :class="gateView(gate).class"
              />
              <p class="min-w-0 wrap-anywhere text-default">
                <span class="font-medium text-highlighted">{{ gate.name }}</span>
                {{ gate.summary }}
              </p>
            </li>
          </ul>
        </div>
      </template>
    </UPopover>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DelegateChecks, SteeringGate } from '@shared/delegate/steering'

/** Where a delegate's post-write checks stand, with each check's verdict on this job. */
const props = defineProps<{ checks: DelegateChecks }>()

const VIEWS = {
  waiting: {
    label: 'Checks waiting',
    color: 'neutral',
    icon: 'i-tabler-clock',
    hint: 'The project checks run once the delegates are idle.'
  },
  running: {
    label: 'Checking',
    color: 'primary',
    icon: 'i-tabler-loader-2',
    hint: 'The project checks are running.'
  },
  passed: {
    label: 'Checks passed',
    color: 'success',
    icon: 'i-tabler-circle-check',
    hint: 'No new failures from this job.'
  },
  failed: {
    label: 'Checks failed',
    color: 'error',
    icon: 'i-tabler-circle-x',
    hint: 'This job caused new failures.'
  },
  unclear: {
    label: 'Checks unclear',
    color: 'warning',
    icon: 'i-tabler-help-circle',
    hint: "Kleron couldn't tell whether this job caused a failure."
  }
} as const

const view = computed(() => VIEWS[props.checks.state])

function gateView(gate: SteeringGate): { icon: string; class: string } {
  if (gate.passed) return { icon: VIEWS.passed.icon, class: 'text-success' }
  return gate.unclear
    ? { icon: VIEWS.unclear.icon, class: 'text-warning' }
    : { icon: VIEWS.failed.icon, class: 'text-error' }
}
</script>
