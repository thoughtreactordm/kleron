<template>
  <!-- Stuck work's three ways out (U17): Give a hint and retry, Take over (U14),
       Move to To Do. A stuck squad job's (SquadStuckActions) and a chat card's
       stuck in Verify (VerifyStuckRow). A way the caller doesn't pass is hidden. -->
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
          icon="i-tabler-rotate"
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
          icon="i-tabler-bulb"
          label="Give a hint and retry"
          size="xs"
          color="primary"
          variant="soft"
          :disabled="!!busy"
          @click="hinting = true"
        />
        <UButton
          v-if="actions.takeOver"
          icon="i-tabler-hand-stop"
          label="Take over"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="busy === 'take'"
          :disabled="!!busy"
          @click="takeOver"
        />
        <UButton
          v-if="actions.moveToTodo"
          icon="i-tabler-arrow-back-up"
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
import { useBusyAction } from '@renderer/composables/useBusyAction'

export interface StuckActionHandlers {
  retry(hint: string): Promise<unknown>
  takeOver?: () => Promise<unknown>
  moveToTodo?: () => Promise<unknown>
}

const props = defineProps<{ actions: StuckActionHandlers }>()
const emit = defineEmits<{ tookOver: [] }>()

const { busy, run } = useBusyAction()
const hinting = ref(false)
const hint = ref('')

async function retry(): Promise<void> {
  if (await run('retry', "Couldn't retry", () => props.actions.retry(hint.value))) {
    hinting.value = false
  }
}

async function takeOver(): Promise<void> {
  const take = props.actions.takeOver
  if (take && (await run('take', "Couldn't take it over", take))) emit('tookOver')
}

async function moveToTodo(): Promise<void> {
  const move = props.actions.moveToTodo
  if (move) await run('todo', "Couldn't move the card to To Do", move)
}
</script>
