<template>
  <!-- A stuck job's three ways out (U17): Give a hint and retry, Take over (U14),
       Move to To Do. Shared by Needs you and the job chat's stuck ending. -->
  <div class="flex flex-col gap-1.5">
    <UTextarea
      v-if="hinting"
      v-model="hint"
      autoresize
      autofocus
      :rows="2"
      :maxrows="6"
      size="sm"
      placeholder="What should it try differently?"
      aria-label="Your hint"
    />
    <div class="flex flex-wrap gap-1.5">
      <template v-if="hinting">
        <UButton
          icon="i-lucide-rotate-ccw"
          label="Retry"
          size="xs"
          color="primary"
          variant="soft"
          :loading="busy === 'retry'"
          :disabled="!!busy || !hint.trim()"
          @click="retry"
        />
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!!busy"
          @click="hinting = false"
        />
      </template>
      <template v-else>
        <UButton
          icon="i-lucide-lightbulb"
          label="Give a hint and retry"
          size="xs"
          color="primary"
          variant="soft"
          :disabled="!!busy"
          @click="hinting = true"
        />
        <UButton
          v-if="job.chatId"
          icon="i-lucide-hand"
          label="Take over"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="busy === 'take'"
          :disabled="!!busy"
          @click="takeOver"
        />
        <UButton
          v-if="job.cardId"
          icon="i-lucide-undo-2"
          label="Move to To Do"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="busy === 'todo'"
          :disabled="!!busy"
          @click="moveToTodo"
        />
        <slot :busy="!!busy" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { Job } from '@shared/familiar/squad'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

const props = defineProps<{ job: Pick<Job, 'id' | 'cardId' | 'chatId'> }>()
const emit = defineEmits<{ tookOver: [] }>()

const squad = useSquadStatusStore()
const { busy, run } = useBusyAction()
const hinting = ref(false)
const hint = ref('')

async function retry(): Promise<void> {
  const ok = await run('retry', "Couldn't retry the job", () =>
    squad.retryJob(props.job.id, hint.value)
  )
  if (ok) hinting.value = false
}

async function takeOver(): Promise<void> {
  if (await run('take', "Couldn't take the job over", () => squad.takeOver(props.job.id))) {
    emit('tookOver')
  }
}

function moveToTodo(): Promise<boolean> {
  return run('todo', "Couldn't move the card to To Do", () => squad.moveStuckToTodo(props.job.id))
}
</script>
