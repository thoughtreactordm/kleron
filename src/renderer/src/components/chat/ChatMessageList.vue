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
      v-if="row.time.time && !familiar"
      class="text-center text-xs tabular-nums text-dimmed"
      :title="row.time.full"
    >
      {{ row.time.time }}
    </p>
    <ChatMessageItem
      :msg="row.msg"
      :stop-mark="row.mark"
      :familiar="familiar"
      :grouped="row.grouped"
      :job-steps="row.jobSteps"
      :user-context="row.userContext"
      :edit-proposed="row.editProposed"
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
import { foldStopMarkers, type StopMarkKind } from '@renderer/utils/conversationHistory'
import { timeMarks, type TimeMark } from '@renderer/utils/chatTimeMarks'
import { foldSquadFeedRows, type SquadFeedRow } from '@shared/familiar/squadFeed'
import { isJobLineMessage, type SquadRosterEntry } from '@shared/familiar/squadThread'
import type { ChatMessage } from '../../types'
import ChatMessageItem from './ChatMessageItem.vue'

const props = defineProps<{
  messages: ChatMessage[]
  /** Show day dividers and time labels (a Familiar's thread spans days). */
  timestamps?: boolean
  /** When set, renders this thread as a conversational Familiar feed. */
  familiar?: SquadRosterEntry | null
}>()

// Stop markers are persisted rows of their own but render as a badge on the
// message they follow, so they get no row here. In a Familiar thread, job
// lifecycle lines fold per jobId and consecutive Familiar posts group by model.
const rows = computed(() => {
  const folded = foldStopMarkers(props.messages)
  const feedRows: SquadFeedRow<ChatMessage, StopMarkKind>[] = props.familiar
    ? foldSquadFeedRows(folded)
    : folded.map((r) => ({ ...r, grouped: false }))
  const marks: TimeMark[] = props.timestamps
    ? timeMarks(
        feedRows.map((r) => r.msg),
        isJobLineMessage
      )
    : []
  return feedRows.map((r, i) => ({ ...r, time: marks[i] ?? {} }))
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
