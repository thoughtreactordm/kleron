<template>
  <template
    v-for="row in visible"
    :key="row.msg.id"
  >
    <USeparator
      v-if="row.time.day"
      :label="row.time.day"
      class="py-2"
      :ui="{ label: 'text-xs font-medium text-muted' }"
    />
    <p
      v-if="row.time.time"
      class="text-center text-xs tabular-nums text-dimmed"
      :title="row.time.full"
    >
      {{ row.time.time }}
    </p>
    <ChatMessageItem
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
</template>

<script setup lang="ts">
// Isolates the message-thread render from the chat composer. Because this
// component's only reactive dependency is `messages`, a keystroke in the prompt
// (which re-renders the parent Chat.vue) leaves this child's props referentially
// unchanged, so Vue skips it entirely — avoiding O(messages) vnode work per
// keystroke. The thread still re-renders when messages mutate (e.g. streaming).
//
// It mounts newest-first (WS25-21): the latest rows at once, the older ones in
// idle chunks, so opening a thread is never one long mount.
import { computed } from 'vue'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useTranscriptBackfill } from '@renderer/composables/useTranscriptBackfill'
import type {
  ChoicePart,
  BinaryChoicePart,
  PlanPart
} from '@renderer/composables/useMessageSegments'
import { foldStopMarkers } from '@renderer/utils/conversationHistory'
import { timeMarks, type TimeMark } from '@renderer/utils/chatTimeMarks'
import { isJobLineMessage } from '@shared/familiar/squadThread'
import type { ChatMessage } from '../../types'
import ChatMessageItem from './ChatMessageItem.vue'

const props = defineProps<{
  messages: ChatMessage[]
  /** Show day dividers and time labels (a Familiar's thread spans days). */
  timestamps?: boolean
}>()

// Stop markers are persisted rows of their own but render as a badge on the
// message they follow, so they get no row here. Job lines show their own time.
const rows = computed(() => {
  const folded = foldStopMarkers(props.messages)
  const marks: TimeMark[] = props.timestamps
    ? timeMarks(
        folded.map((r) => r.msg),
        isJobLineMessage
      )
    : []
  return folded.map((r, i) => ({ ...r, time: marks[i] ?? {} }))
})

const { conversationId } = useChatConversation()
const { visible, ensureMounted } = useTranscriptBackfill(rows, (row) => row.msg.id, {
  resetKey: () => conversationId.value,
  onChunk: () => emit('backfill')
})

defineExpose({ ensureMounted })

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry'): void
  /** Older rows were just mounted above the ones on screen. */
  (e: 'backfill'): void
}>()
</script>
