<template>
  <!-- A chat card stuck in Verify (K49): why, the digest, then the three ways out. -->
  <div class="flex flex-col gap-2 px-4 py-3">
    <div class="flex flex-col gap-1.5 rounded-lg bg-elevated px-3 py-2 text-sm text-default">
      <p class="flex items-center gap-1.5">
        <UIcon
          name="i-tabler-shield-exclamation"
          class="size-4 shrink-0 text-error"
        />
        {{ explanation }}
      </p>
      <pre class="max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted">{{
        event.digest
      }}</pre>
    </div>
    <p
      v-if="outcome"
      class="text-xs text-muted"
    >
      {{ outcome }}
    </p>
    <StuckActions
      v-else
      :actions="actions"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * Verify stopped sending a chat card's digest back (WS43-9, K49): the same
 * three ways out a stuck squad job has (U17). A hint and retry sends the
 * digest again with your hint; Take over and To Do release the chat.
 */
import { computed, ref } from 'vue'
import { VERIFY_MAX_FAILURES, type VerifyChatEvent, type VerifyStuckAction } from '@shared/checks'
import StuckActions, { type StuckActionHandlers } from './StuckActions.vue'

const props = defineProps<{ event: VerifyChatEvent }>()

const outcome = ref<string | null>(null)

const explanation = computed(
  () =>
    `Checks failed ${props.event.failures} times in a row on "${props.event.cardTitle}" ` +
    `(the limit is ${VERIFY_MAX_FAILURES}), so they aren't sent back any more. The card is in In Progress.`
)

async function act(action: VerifyStuckAction, done: string, hint?: string): Promise<void> {
  const { pmRoot, cardId, conversationId } = props.event
  await window.api.verifyStuckAction({ pmRoot, cardId, conversationId, action, hint })
  outcome.value = done
}

const actions: StuckActionHandlers = {
  retry: (hint) => act('retry', 'Retrying with your hint.', hint),
  takeOver: () => act('take-over', "It's yours: the card stays in In Progress, off this chat."),
  moveToTodo: () => act('todo', 'Moved to To Do.')
}
</script>
