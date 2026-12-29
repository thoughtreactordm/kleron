<template>
  <UModal
    title="Rewind to this message?"
    @update:open="(open) => !open && emit('close', false)"
  >
    <template #body>
      <div class="flex flex-col gap-2 text-sm text-default">
        <p>{{ removed }} Its text goes back to the message box. Your files stay as they are.</p>
        <p
          v-for="line in more"
          :key="line"
          class="text-muted"
        >
          {{ line }}
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          autofocus
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton
          color="error"
          icon="i-tabler-arrow-back-up"
          label="Rewind"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { RewindLoss } from '@renderer/composables/useChatRewind'

const props = defineProps<{ loss: RewindLoss }>()
const emit = defineEmits<{ close: [confirmed: boolean] }>()

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

const removed = computed(() =>
  props.loss.messages === 1
    ? 'This message is removed for good.'
    : `${props.loss.messages} messages are removed for good, this one included.`
)
const more = computed(() => {
  const { delegates, queued, attachments, answers } = props.loss
  return [
    answers && `${count(answers, 'earlier answer')}, kept from a retry, will go too.`,
    delegates && `${count(delegates, 'delegate')} still at work will be cancelled.`,
    queued &&
      `${count(queued, 'queued message')} will wait until you send ${queued === 1 ? 'it' : 'them'}.`,
    attachments && `${count(attachments, 'attachment')} on it won't come back with the text.`
  ].filter((line): line is string => !!line)
})
</script>
