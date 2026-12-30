<template>
  <!-- Pre-start Mission draft confirmation gate: renders in the Hub thread before any agent or
       worktree launches so the user explicitly approves the goal and plan. -->
  <section
    data-mission-draft-gate
    aria-label="Mission draft confirmation"
    class="mx-auto my-4 w-full max-w-2xl rounded-xl border border-primary/35 bg-default p-4 shadow-xs"
  >
    <div class="flex items-start gap-2.5">
      <UIcon
        name="i-tabler-target-arrow"
        class="mt-0.5 size-5 shrink-0 text-primary"
      />
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="type-item-title truncate text-highlighted">
            {{ title }}
          </h3>
          <UBadge
            label="Mission draft"
            color="primary"
            variant="subtle"
            size="xs"
          />
        </div>
        <p class="mt-0.5 text-xs text-muted">Nothing starts until you say so.</p>
      </div>
    </div>

    <p class="mt-3 whitespace-pre-wrap text-sm leading-6 text-default">
      {{ draft.goal }}
    </p>

    <ul
      v-if="draft.proposedMilestones.length > 0"
      class="mt-3 divide-y divide-default rounded-lg border border-default bg-elevated/30"
    >
      <li
        v-for="(ms, idx) in draft.proposedMilestones"
        :key="`${ms.title}-${idx}`"
        class="flex items-center justify-between gap-2 px-3 py-2 text-xs"
      >
        <span class="truncate font-medium text-highlighted">{{ ms.title }}</span>
        <span class="shrink-0 text-muted">{{ targetLabel(ms) }}</span>
      </li>
    </ul>

    <div
      class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-default pt-3"
    >
      <span class="text-xs text-muted">
        Agents only launch in isolated worktrees after you approve.
      </span>
      <div class="flex items-center gap-1.5">
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="starting"
          data-mission-draft-cancel
          @click="emit('cancel')"
        />
        <UButton
          label="Start Mission"
          icon="i-tabler-player-play"
          size="xs"
          color="primary"
          variant="solid"
          :loading="starting"
          data-mission-draft-confirm
          @click="emit('confirm')"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import {
  deriveMissionTitle,
  type PendingMissionDraft,
  type ProposedMissionMilestone
} from '@renderer/stores/missions'

const props = withDefaults(
  defineProps<{
    draft: PendingMissionDraft
    starting?: boolean
  }>(),
  {
    starting: false
  }
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const strip = useSpacesStrip()
const squadThreads = useSquadThreads()

const title = computed(() => deriveMissionTitle(props.draft.goal))

function targetLabel(ms: ProposedMissionMilestone): string {
  if (ms.targetKind === 'familiar' && ms.familiarId) {
    return squadThreads.nameOf(ms.familiarId)
  }
  if (ms.spaceId) {
    return strip.registry.entries.value.find((e) => e.id === ms.spaceId)?.name ?? ms.spaceId
  }
  return 'Hub'
}
</script>
