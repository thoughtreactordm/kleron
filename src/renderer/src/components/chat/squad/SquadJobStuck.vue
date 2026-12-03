<template>
  <!-- How a stuck job ends (U17): why, then the three ways out. -->
  <div class="flex flex-col gap-2 px-4 py-3">
    <div class="flex gap-2.5">
      <FamiliarAvatar
        v-if="look"
        :look="look"
        expression="failed"
        :size="24"
        :badge="false"
      />
      <div class="rounded-lg bg-elevated px-3 py-2 text-sm text-default">
        {{ explanation }}
      </div>
    </div>
    <SquadStuckActions
      :job="job"
      class="ms-8"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * The end of a stuck job's chat (WS37-13, U17; mock `scripts/mocks/squad2`
 * tab C): the Familiar says why it stopped, and you pick a way out here, the
 * same three as in Needs you.
 */
import { computed, onMounted } from 'vue'
import type { Job } from '@shared/familiar/squad'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import SquadStuckActions from './SquadStuckActions.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{ job: Job; familiar?: SquadRosterEntry }>()

const squad = useSquadStatusStore()
onMounted(() => squad.ensureLoaded())

const look = computed(() => (props.familiar ? squadLook(props.familiar) : null))

const explanation = computed(() => {
  const ask = squad.asks.find((a) => a.ask.kind === 'stuck' && a.ask.jobId === props.job.id)
  const note = ask?.ask.kind === 'stuck' ? ask.ask.note : (props.job.waitReason ?? 'It stopped.')
  const column = props.job.trigger === 'agent-planning' ? 'Agent Planning' : 'Agent To Do'
  const card = props.job.cardId ? ` The card is back in ${column}.` : ''
  return `${note.replace(/\.?$/, '.')}${card} The branch ${props.job.branch} has the work so far.`
})
</script>
