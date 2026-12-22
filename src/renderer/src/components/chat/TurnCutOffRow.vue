<template>
  <!-- A turn that something other than Stop ended: why, and a way to pick it up again. -->
  <div class="chat-msg-root flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
    <p class="flex min-w-0 items-start gap-1.5 text-sm text-muted">
      <UIcon
        name="i-tabler-plug-connected-x"
        class="mt-0.5 size-4 shrink-0 text-warning"
      />
      <span>{{ text }}</span>
    </p>
    <UButton
      v-if="canContinue"
      label="Continue"
      icon="i-tabler-player-play"
      size="xs"
      color="primary"
      variant="soft"
      :loading="sending"
      @click="resume"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SessionStopReason } from '@shared/sessionStop'
import { cutOffText } from '@shared/turnCutOff'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{ reason: SessionStopReason; messageId: string }>()

const chatStore = useChatStore()
const backgroundTasks = useBackgroundTasksStore()
const { conversationId } = useChatConversation()
const { continueTurn } = useChatSend()

/** Only the newest row offers Continue; a chat that has moved on just keeps the reason. */
const isLatest = computed(() => chatStore.cutOffFor(conversationId.value)?.id === props.messageId)
const canContinue = computed(
  () => isLatest.value && !!conversationId.value && !chatStore.isReadOnlyFor(conversationId.value)
)

const text = computed(() => {
  const reason = cutOffText(props.reason)
  if (!isLatest.value) return reason
  const { running, queued } = backgroundTasks.delegateCounts(conversationId.value)
  const open = running + queued
  if (!open) return reason
  return `${reason} ${open} ${open === 1 ? 'delegate is' : 'delegates are'} still running.`
})

const sending = ref(false)
async function resume(): Promise<void> {
  const convId = conversationId.value
  if (!convId || sending.value) return
  sending.value = true
  try {
    await continueTurn(convId, props.reason)
  } catch (error) {
    notifyError({ title: "Couldn't continue the turn", error })
  } finally {
    sending.value = false
  }
}
</script>
