<template>
  <ChatMessageItem
    v-for="row in rows"
    :key="row.msg.id"
    :msg="row.msg"
    :stop-mark="row.mark"
    @select-choice="(part, key) => emit('selectChoice', part, key)"
    @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
    @approve-plan="(part) => emit('approvePlan', part)"
    @reject-plan="(part) => emit('rejectPlan', part)"
    @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
    @retry="emit('retry')"
  />
</template>

<script setup lang="ts">
// Isolates the message-thread render from the chat composer. Because this
// component's only reactive dependency is `messages`, a keystroke in the prompt
// (which re-renders the parent Chat.vue) leaves this child's props referentially
// unchanged, so Vue skips it entirely — avoiding O(messages) vnode work per
// keystroke. The thread still re-renders when messages mutate (e.g. streaming).
import { computed } from 'vue'
import type {
  ChoicePart,
  BinaryChoicePart,
  PlanPart
} from '@renderer/composables/useMessageSegments'
import { foldStopMarkers } from '@renderer/utils/conversationHistory'
import type { ChatMessage } from '../../types'
import ChatMessageItem from './ChatMessageItem.vue'

const props = defineProps<{ messages: ChatMessage[] }>()

// Stop markers are persisted rows of their own but render as a badge on the
// message they follow, so they get no row here.
const rows = computed(() => foldStopMarkers(props.messages))

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry'): void
}>()
</script>
