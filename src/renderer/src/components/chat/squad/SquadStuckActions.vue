<template>
  <!-- A stuck job's three ways out (U17). Shared by Needs you and the job chat's stuck ending. -->
  <StuckActions
    :actions="actions"
    @took-over="emit('tookOver')"
  >
    <template #default="slotProps">
      <slot v-bind="slotProps" />
    </template>
  </StuckActions>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Job } from '@shared/familiar/squad'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import StuckActions, { type StuckActionHandlers } from '../StuckActions.vue'

const props = defineProps<{ job: Pick<Job, 'id' | 'cardId' | 'chatId'> }>()
const emit = defineEmits<{ tookOver: [] }>()

const squad = useSquadStatusStore()

const actions = computed<StuckActionHandlers>(() => {
  const id = props.job.id
  return {
    retry: (hint) => squad.retryJob(id, hint),
    ...(props.job.chatId ? { takeOver: () => squad.takeOver(id) } : {}),
    ...(props.job.cardId ? { moveToTodo: () => squad.moveStuckToTodo(id) } : {})
  }
})
</script>
