<template>
  <LazyTooltip
    :active="!!blocked"
    :text="blocked ?? ''"
  >
    <span
      class="ml-1 flex items-center text-xs tabular-nums text-muted"
      role="group"
      aria-label="Answers to this question"
    >
      <UButton
        ref="earlier"
        class="hit-target relative"
        icon="i-tabler-chevron-left"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Earlier answer"
        :disabled="!!blocked || answers.shown === 1"
        @click="go(-1)"
      />
      <span aria-live="polite">{{ answers.shown }} of {{ answers.total }}</span>
      <UButton
        ref="later"
        class="hit-target relative"
        icon="i-tabler-chevron-right"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Later answer"
        :disabled="!!blocked || answers.shown === answers.total"
        @click="go(1)"
      />
    </span>
  </LazyTooltip>
</template>

<script lang="ts">
/** The reply is swapped with its arrows, so the arrow just pressed gets its focus back here. */
let pressed: 1 | -1 | null = null
</script>

<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue'
import type { AnswerVersions } from '@shared/chatDb'
import { answerSwitchBlocked, switchAnswer } from '@renderer/composables/useAnswerVersions'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'

const props = defineProps<{
  answers: AnswerVersions
  settled?: boolean
}>()

const { conversationId } = useChatConversation()

const { remote = false } = useChatEmbed()

const blocked = computed(() => {
  if (props.settled) return 'The chat went on from this answer, so it stays.'
  if (remote) return 'Switch between answers at your desk.'
  return answerSwitchBlocked(conversationId.value)
})

function go(by: 1 | -1): void {
  pressed = by
  void switchAnswer(conversationId.value, by)
}

const earlier = useTemplateRef<{ $el: HTMLElement }>('earlier')
const later = useTemplateRef<{ $el: HTMLElement }>('later')
onMounted(() => {
  if (!pressed || props.settled) return
  const { shown, total } = props.answers
  const button = pressed === 1 ? (shown < total ? later : earlier) : shown > 1 ? earlier : later
  button.value?.$el.focus()
  pressed = null
})
</script>
