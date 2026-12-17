<template>
  <!-- Hover-only feedback bar for Familiar thread messages and job updates
       (spec-familiar-conversational-feed CF7). Silent 👍 persists on the
       message with zero LLM turn; 👎 / Teach opens an inline note that sends
       a conversational turn so the Familiar compiles its own memory. -->
  <div class="flex flex-col gap-1.5">
    <div class="flex min-h-6 items-center gap-1.5">
      <UButton
        v-if="reaction === 'up'"
        icon="i-lucide-thumbs-up"
        label="1"
        color="success"
        variant="soft"
        size="xs"
        aria-label="Remove thumbs up"
        @click="toggleReaction('up')"
      />
      <UButton
        v-if="reaction === 'down'"
        icon="i-lucide-thumbs-down"
        color="warning"
        variant="soft"
        size="xs"
        aria-label="Remove thumbs down"
        @click="toggleReaction('down')"
      />

      <div
        class="flex items-center gap-0.5 transition-opacity"
        :class="
          teachOpen
            ? 'opacity-100'
            : 'pointer-events-none opacity-0 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
        "
      >
        <UTooltip text="Good (silent note)">
          <UButton
            v-if="reaction !== 'up'"
            icon="i-lucide-thumbs-up"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Thumbs up"
            @click="toggleReaction('up')"
          />
        </UTooltip>
        <UTooltip text="Correct or teach">
          <UButton
            v-if="reaction !== 'down'"
            icon="i-lucide-thumbs-down"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Thumbs down"
            @click="toggleReaction('down')"
          />
        </UTooltip>
        <UButton
          icon="i-lucide-pen-line"
          label="Teach"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-expanded="teachOpen"
          @click="toggleTeach"
        />
      </div>
    </div>

    <form
      v-if="teachOpen"
      class="flex max-w-xl items-center gap-1.5"
      @submit.prevent="submitTeach"
    >
      <UInput
        v-model="draft"
        autofocus
        :aria-label="`Feedback for ${familiar.name}`"
        :placeholder="`Tell ${familiar.name} what to do differently or add to its playbook…`"
        size="xs"
        class="flex-1"
        @keydown.escape="toggleTeach"
      />
      <UButton
        type="submit"
        label="Send"
        color="primary"
        size="xs"
        :loading="sending"
        :disabled="!draft.trim()"
      />
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import type { ChatMessage, ChatMessagePart } from '@renderer/types'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  msg: ChatMessage
  familiar: SquadRosterEntry
}>()

const chatStore = useChatStore()
const { conversationId } = useChatConversation()
const squadThreads = useSquadThreads()

const reaction = computed<'up' | 'down' | null>(() => {
  const part = props.msg.parts?.find(
    (p): p is Extract<ChatMessagePart, { type: 'squad-reaction' }> => p.type === 'squad-reaction'
  )
  return part?.reaction ?? null
})

const teachOpen = ref(false)
const draft = ref('')
const sending = ref(false)

async function toggleReaction(kind: 'up' | 'down'): Promise<void> {
  const convId = conversationId.value
  if (!convId) return
  const next = reaction.value === kind ? null : kind
  const withoutOld = (props.msg.parts ?? []).filter((p) => p.type !== 'squad-reaction')
  const updatedParts: ChatMessagePart[] = next
    ? [...withoutOld, { type: 'squad-reaction', reaction: next, at: Date.now() }]
    : withoutOld
  const target = chatStore.getMessagesFor(convId).find((m) => m.id === props.msg.id)
  if (target) target.parts = updatedParts
  if (kind === 'down' && next === 'down') {
    teachOpen.value = true
  }
  try {
    await chatStore.persistMessage(convId, target ?? { ...props.msg, parts: updatedParts })
  } catch (error) {
    notifyError({ title: "Couldn't save reaction", error })
  }
}

function toggleTeach(): void {
  teachOpen.value = !teachOpen.value
  if (!teachOpen.value) draft.value = ''
}

async function submitTeach(): Promise<void> {
  const text = draft.value.trim()
  if (!text || sending.value) return
  sending.value = true
  try {
    await squadThreads.deliver(text, props.familiar.id, 'name')
    draft.value = ''
    teachOpen.value = false
  } catch (error) {
    notifyError({ title: `Couldn't send note to ${props.familiar.name}`, error })
  } finally {
    sending.value = false
  }
}
</script>
