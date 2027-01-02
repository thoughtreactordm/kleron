<template>
  <!-- A Familiar's job line, or a Hub message sent to the squad. -->
  <div
    v-if="msg.role === 'system' && squadPart"
    :data-message-id="msg.id"
    class="chat-msg-root"
    :class="grouped ? 'pt-0.5 pb-1' : 'py-1'"
    v-bind="fileRefAuxOpen"
  >
    <SquadJobLine
      v-if="squadPart.type === 'squad-job-line'"
      :line="squadPart.line"
      :familiar="familiar"
      :grouped="grouped"
      :steps="jobSteps"
      :msg="msg"
      :on-markdown-click="onMarkdownClick"
    />
    <SquadRouteCard
      v-else
      :text="squadPart.text"
      :outcome="squadPart.outcome"
    />
  </div>

  <!-- A chat card stuck in Verify. -->
  <VerifyStuckRow
    v-else-if="msg.role === 'system' && verifyStuckPart"
    :data-message-id="msg.id"
    :event="verifyStuckPart.event"
  />

  <!-- A turn cut off by something other than Stop -->
  <TurnCutOffRow
    v-else-if="msg.role === 'system' && cutOffPart"
    :data-message-id="msg.id"
    :reason="cutOffPart.reason"
    :not-continued="cutOffPart.notContinued"
    :message-id="msg.id"
  />

  <!-- A context compaction. -->
  <CompactionDividerRow
    v-else-if="msg.role === 'system' && compactionPart"
    :data-message-id="msg.id"
    :part="compactionPart"
    :message-id="msg.id"
  />

  <!-- A mid-chat agent handoff (spec-mid-chat-agent-handoff AH7) -->
  <HandoffDividerRow
    v-else-if="msg.role === 'system' && handoffPart"
    :data-message-id="msg.id"
    :part="handoffPart"
  />

  <div
    v-else-if="msg.role === 'system'"
    :data-message-id="msg.id"
    class="chat-msg-root flex justify-center py-2"
  >
    <p class="text-sm text-muted">{{ displayTextOf(msg) }}</p>
  </div>

  <!-- A squad job's brief, folded. -->
  <SquadJobBrief
    v-else-if="jobChat && isJobBrief(msg)"
    :msg="msg"
    :on-markdown-click="onMarkdownClick"
    v-bind="fileRefAuxOpen"
  />

  <UserMessage
    v-else-if="msg.role === 'user'"
    :data-message-id="msg.id"
    :msg="msg"
    :cancelled="stopMark === 'cancelled'"
    :steered-by="jobChat?.steered(msg) ? jobChat.name.value : undefined"
    :user-context="userContext"
    :answers="answers"
    :answers-settled="answersSettled"
    :on-markdown-click="onMarkdownClick"
    v-bind="fileRefAuxOpen"
  />

  <!-- data-message-id falls through to the UChatMessage root; chat-search
       hits scroll to it (Chat.vue `revealMessage`). -->
  <template v-else>
    <AgentMessage
      :data-message-id="msg.id"
      :msg="msg"
      :stopped="stopMark === 'stopped'"
      :familiar="familiar"
      :grouped="grouped"
      :edit-proposed="editProposed"
      :answers="answers"
      :answers-settled="answersSettled"
      :on-markdown-click="onMarkdownClick"
      v-bind="fileRefAuxOpen"
      @select-choice="(part, key) => emit('selectChoice', part, key)"
      @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
      @approve-plan="(part) => emit('approvePlan', part)"
      @reject-plan="(part) => emit('rejectPlan', part)"
      @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
      @retry="(confirmed) => emit('retry', confirmed)"
    />
    <!-- The open reply's context is being compacted. -->
    <div
      v-if="compacting"
      class="flex items-center gap-1.5 px-4 py-1 text-xs text-muted"
      role="status"
    >
      <UIcon
        name="i-tabler-loader-2"
        class="size-3.5 animate-spin"
      />
      Compacting context…
    </div>
  </template>

  <!-- File reference preview overlay (shared across all message roles).
       Rendered via Teleport so it escapes any overflow:hidden ancestors.
       Uses position:fixed relative to viewport. -->
  <Teleport to="body">
    <div
      v-if="activeFileRef"
      class="file-ref-overlay"
      :style="fileRefOverlayStyle"
    >
      <ChatFileReference
        :file-path="activeFileRef.filePath"
        :line="activeFileRef.line"
        @close="closePreview"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useFileRefPreview } from '@renderer/composables/useFileRefPreview'
import type {
  ChoicePart,
  BinaryChoicePart,
  PlanPart
} from '@renderer/composables/useMessageSegments'
import { displayTextOf, type StopMarkKind } from '@renderer/utils/conversationHistory'
import type { AnswerVersions } from '@shared/chatDb'
import type { SquadDocEditTarget } from '@shared/familiar/squad'
import type {
  SquadJobLine as SquadJobLineData,
  SquadRosterEntry
} from '@shared/familiar/squadThread'
import type { ChatMessage, ChatMessagePart } from '../../types'
import UserMessage from './UserMessage.vue'
import AgentMessage from './AgentMessage.vue'
import ChatFileReference from './ChatFileReference.vue'
import SquadJobLine from './squad/SquadJobLine.vue'
import SquadRouteCard from './squad/SquadRouteCard.vue'
import SquadJobBrief from './squad/SquadJobBrief.vue'
import VerifyStuckRow from './VerifyStuckRow.vue'
import TurnCutOffRow from './TurnCutOffRow.vue'
import CompactionDividerRow from './CompactionDividerRow.vue'
import HandoffDividerRow from './HandoffDividerRow.vue'
import { useUsageStore } from '@renderer/stores/usage'
import { isJobBrief, useSquadJobChat } from '@renderer/composables/useSquadJobChat'

const props = defineProps<{
  msg: ChatMessage
  /** A user Stop marker folded onto this message (see `foldStopMarkers`). */
  stopMark?: StopMarkKind
  familiar?: SquadRosterEntry | null
  /** True when this Familiar item continues the previous Familiar item on the same model. */
  grouped?: boolean
  /** Chronological steps folded into a single living job row. */
  jobSteps?: SquadJobLineData[]
  /** Quiet context label on a user message (e.g. `Sent to WS43-12`). */
  userContext?: string
  /** Target proposed via `kleron_squad_propose_edit` on this Familiar reply. */
  editProposed?: SquadDocEditTarget
  answers?: AnswerVersions
  answersSettled?: boolean
}>()

type SquadPart = Extract<ChatMessagePart, { type: 'squad-job-line' | 'squad-route' }>

const squadPart = computed(
  () =>
    props.msg.parts?.find(
      (p): p is SquadPart => p.type === 'squad-job-line' || p.type === 'squad-route'
    ) ?? null
)
const verifyStuckPart = computed(
  () =>
    props.msg.parts?.find(
      (p): p is Extract<ChatMessagePart, { type: 'verify-stuck' }> => p.type === 'verify-stuck'
    ) ?? null
)
const cutOffPart = computed(
  () =>
    props.msg.parts?.find(
      (p): p is Extract<ChatMessagePart, { type: 'cut-off' }> => p.type === 'cut-off'
    ) ?? null
)
const compactionPart = computed(
  () =>
    props.msg.parts?.find(
      (p): p is Extract<ChatMessagePart, { type: 'compaction-divider' }> =>
        p.type === 'compaction-divider'
    ) ?? null
)
const handoffPart = computed(
  () =>
    props.msg.parts?.find(
      (p): p is Extract<ChatMessagePart, { type: 'handoff-divider' }> =>
        p.type === 'handoff-divider'
    ) ?? null
)
const usageStore = useUsageStore()
/** Only the streaming reply shows the pill, so it sits in the live turn. */
const compacting = computed(
  () =>
    props.msg.role === 'agent' &&
    !!props.msg.streaming &&
    usageStore.isCompactingTerminal(props.msg.terminalId)
)
const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry', confirmed?: boolean): void
}>()

// Shared file-reference preview overlay + delegated markdown click handler.
// Owned here so user, agent-text, and fallback markdown all funnel into one
// overlay instance.
const { activeFileRef, fileRefOverlayStyle, onMarkdownClick, fileRefAuxOpen, closePreview } =
  useFileRefPreview()

/** The squad job this chat belongs to, if any. */
const jobChat = useSquadJobChat()
</script>

<!-- Markdown prose styling (`.chat-markdown`) lives in the global stylesheet
     `assets/chat-markdown.css`, not here. The v-html wrappers are rendered by child components, so
     scoped rules in this file would not reach them. -->

<!-- Scoped: .file-ref-overlay is rendered within this component's template -->
<style scoped>
.file-ref-overlay {
  position: fixed;
  z-index: 50;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
}
</style>
