<template>
  <template
    v-for="row in visible"
    :key="row.msg.id"
  >
    <USeparator
      v-if="row.time.day"
      :label="row.time.day"
      data-testid="chat-day-divider"
      class="py-2"
      :ui="{ label: 'text-xs font-medium text-muted' }"
    />
    <USeparator
      v-else-if="row.time.time && familiar"
      :label="row.time.time"
      :title="row.time.full"
      data-testid="chat-time-divider"
      class="py-1.5"
      :ui="{ label: 'type-micro tabular-nums text-dimmed', border: 'border-default/50' }"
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
      :answers="answers.get(row.msg.id)?.answers"
      :answers-settled="answers.get(row.msg.id)?.settled"
      @select-choice="(part, key) => emit('selectChoice', part, key)"
      @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
      @approve-plan="(part) => emit('approvePlan', part)"
      @reject-plan="(part) => emit('rejectPlan', part)"
      @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
      @retry="(confirmed) => emit('retry', confirmed)"
    />
  </template>
</template>

<script setup lang="ts">
// Isolates the thread from the composer: a keystroke re-renders the parent Chat.vue but leaves
// these props unchanged, so Vue skips this child, avoiding O(messages) work per keystroke. It
// mounts newest-first, older rows in idle chunks, so opening a thread is never one long mount.
import { computed, nextTick } from 'vue'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import {
  provideTranscript,
  useTranscriptBackfill,
  type TranscriptContext
} from '@renderer/composables/useTranscriptBackfill'
import type {
  ChoicePart,
  BinaryChoicePart,
  PlanPart
} from '@renderer/composables/useMessageSegments'
import { foldStopMarkers, type StopMarkKind } from '@renderer/utils/conversationHistory'
import { timeMarks, type TimeMark } from '@renderer/utils/chatTimeMarks'
import {
  SQUAD_FEED_TIME_GAP_MS,
  foldSquadFeedRows,
  type SquadFeedRow
} from '@shared/familiar/squadFeed'
import type { AnswerVersions } from '@shared/chatDb'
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
        props.familiar ? () => false : isJobLineMessage,
        undefined,
        props.familiar ? SQUAD_FEED_TIME_GAP_MS : undefined
      )
    : []
  return feedRows.map((r, i) => ({ ...r, time: marks[i] ?? {} }))
})

const answers = computed(() => {
  const under = new Map<string, { answers: AnswerVersions; settled: boolean }>()
  let turn: { answers?: AnswerVersions; end: string } | null = null
  const close = (settled: boolean): void => {
    if (turn?.answers) under.set(turn.end, { answers: turn.answers, settled })
  }
  for (const m of props.messages) {
    if (m.role === 'user') {
      close(true)
      turn = { answers: m.answers, end: m.id }
    } else if (m.role === 'agent' && turn) turn.end = m.id
  }
  close(false)
  return under
})

const { conversationId } = useChatConversation()
const onChunk = (): void => emit('backfill')
const { visible, ensureMounted: ensureMessage } = useTranscriptBackfill(rows, (row) => row.msg.id, {
  resetKey: () => conversationId.value,
  onChunk
})
const replies: TranscriptContext['replies'] = new Map()
provideTranscript({ onChunk, replies })

async function ensureMounted(messageId: string, seg?: number): Promise<void> {
  ensureMessage(messageId)
  if (seg === undefined) return
  await nextTick()
  await replies.get(messageId)?.(seg)
}

defineExpose({ ensureMounted })

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry', confirmed?: boolean): void
  /** Older rows, or older segments of a reply, were just mounted above the ones on screen. */
  (e: 'backfill'): void
}>()
</script>
