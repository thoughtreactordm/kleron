<template>
  <!-- After Take over (U14): the chat is yours, and the header gives way to a note. -->
  <div
    v-if="jc.takenOver.value"
    class="type-supporting flex items-center gap-2 border-b border-default px-4 py-2 text-muted"
  >
    <FamiliarAvatar
      v-if="look"
      :look="look"
      expression="idle"
      :size="16"
      :badge="false"
      class="shrink-0"
    />
    <p class="min-w-0 flex-1">
      You took over from {{ jc.name.value }}{{ tookOverAt ? ` at ${tookOverAt}` : '' }}.
      {{ job?.cardId ? 'The card is In Progress under you, and the' : 'The' }} worktree and branch
      <span
        v-if="job?.branch"
        class="font-mono text-xs"
        >{{ job.branch }}</span
      >
      stay.
    </p>
  </div>

  <header
    v-else-if="job"
    class="flex items-center gap-2.5 border-b border-default px-4 py-2"
  >
    <FamiliarAvatar
      v-if="look"
      :look="look"
      :expression="expression"
      :size="26"
      :badge="false"
    />
    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 items-center gap-2">
        <span class="truncate type-item-title text-highlighted">{{ job.title }}</span>
        <UBadge
          :label="state.label"
          :color="state.color"
          variant="subtle"
          size="sm"
          class="shrink-0"
        />
      </div>
      <!-- A Hub job (the brief) has no space, branch or worktree: it reads every space. -->
      <p
        v-if="!job.spaceId"
        class="type-micro truncate text-muted"
        :title="modelLine ?? undefined"
      >
        {{ jc.name.value }}'s job in the Hub · every space · read-only · unattended<template
          v-if="modelLine"
        >
          · <span class="font-mono">{{ modelLine }}</span>
        </template>
      </p>
      <p
        v-else
        class="type-micro truncate text-muted"
        :title="modelLine ?? undefined"
      >
        {{ jc.name.value }}'s job in {{ spaceName }} ·
        <UIcon
          name="i-lucide-git-branch"
          class="size-3 align-[-2px]"
        />
        <span class="font-mono">{{ job.branch }}</span> · worktree · unattended<template
          v-if="modelLine"
        >
          · <span class="font-mono">{{ modelLine }}</span>
        </template>
      </p>
    </div>
    <!-- A stuck job's ending carries its own Take over, with the other ways out. -->
    <UButton
      v-if="jc.canTakeOver.value && job.state !== 'stuck'"
      label="Take over"
      icon="i-lucide-hand"
      size="xs"
      color="neutral"
      variant="soft"
      :loading="busy === 'take'"
      :disabled="!!busy"
      @click="takeOver"
    />
    <UTooltip
      v-if="jc.canStop.value"
      text="Stop the job"
    >
      <UButton
        icon="i-lucide-square"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Stop the job"
        :loading="busy === 'stop'"
        :disabled="!!busy"
        @click="stop"
      />
    </UTooltip>
    <UTooltip
      v-if="job.cardId"
      text="Open card"
    >
      <UButton
        icon="i-lucide-square-kanban"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Open card"
        @click="jc.openCard()"
      />
    </UTooltip>
  </header>
</template>

<script setup lang="ts">
/**
 * The top of a squad job's chat (WS37-13, spec-familiar-squad §4; mock
 * `scripts/mocks/squad2` tab C): whose job it is, where it runs, and Take
 * over, Stop and Open card. After Take over it is a one-line note.
 */
import { computed } from 'vue'
import { useTimestamp } from '@vueuse/core'
import { formatJobModelLine, type JobState } from '@shared/familiar/squad'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import type { SquadJobChat } from '@renderer/composables/useSquadJobChat'

const props = defineProps<{ jobChat: SquadJobChat }>()

const jc = props.jobChat
const job = computed(() => jc.job.value)
const modelLine = computed(() => formatJobModelLine(job.value))
const strip = useSpacesStrip()
const { busy, run } = useBusyAction()

// A computed look: a new object each render rebuilds the SVG and eats clicks.
const look = computed(() => (jc.familiar.value ? squadLook(jc.familiar.value) : null))

const spaceName = computed(
  () => strip.registry.entries.value.find((e) => e.id === job.value?.spaceId)?.name ?? 'this space'
)

const now = useTimestamp({ interval: 30_000 })

type BadgeColor = 'neutral' | 'success' | 'warning' | 'error' | 'info'

const STATE: Record<
  JobState,
  { label: string; color: BadgeColor; expression: FamiliarExpression }
> = {
  queued: { label: 'Queued', color: 'neutral', expression: 'idle' },
  running: { label: 'Running', color: 'success', expression: 'working' },
  parked: { label: 'Parked', color: 'warning', expression: 'asleep' },
  stuck: { label: 'Stuck', color: 'warning', expression: 'failed' },
  'in-review': { label: 'In review', color: 'info', expression: 'done' },
  done: { label: 'Done', color: 'neutral', expression: 'done' },
  'taken-over': { label: 'Yours', color: 'neutral', expression: 'idle' },
  cancelled: { label: 'Cleared', color: 'neutral', expression: 'idle' }
}

const state = computed(() => {
  const j = job.value!
  const base = STATE[j.state]
  // An earlier attempt's chat: the job carried on in a newer one.
  if (!jc.current.value && j.state !== 'done') {
    return { ...base, label: 'Earlier attempt', color: 'neutral' as const }
  }
  if (j.state === 'running' && j.startedAt) {
    return { ...base, label: `Running · ${runningFor(now.value - j.startedAt)}` }
  }
  return base
})

/** Minutes are enough for a job, and the badge ticks every half minute. */
function runningFor(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000))
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

const expression = computed(() => STATE[job.value!.state].expression)

const tookOverAt = computed(() => {
  const at = job.value?.endedAt
  return at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null
})

function takeOver(): Promise<boolean> {
  return run('take', "Couldn't take the job over", () => jc.takeOver())
}

function stop(): Promise<boolean> {
  return run('stop', "Couldn't stop the job", () => jc.stop())
}
</script>
