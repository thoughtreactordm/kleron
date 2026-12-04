<template>
  <template
    v-for="(seg, idx) in segments"
    :key="idx"
  >
    <!-- Text (markdown) -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
    <div
      v-if="seg.kind === 'text'"
      class="chat-markdown chat-entrance text-base leading-relaxed"
      :class="textSpacingClass(idx)"
      @click="onMarkdownClick"
      v-html="renderedTextHtml.get(seg.part)"
    />

    <!-- Multiple choice -->
    <div
      v-else-if="seg.kind === 'choice'"
      class="chat-entrance flex flex-col gap-1.5 pt-1"
    >
      <button
        v-for="choice in seg.part.choices"
        :key="choice.key"
        class="flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-all duration-200"
        :class="[
          seg.part.selectedKey === choice.key
            ? 'border-primary bg-primary/10'
            : seg.part.selectedKey
              ? 'border-default bg-default opacity-40'
              : 'border-default bg-default hover:bg-elevated'
        ]"
        :disabled="convIsStreaming || !!seg.part.selectedKey"
        @click="emit('selectChoice', seg.part, choice.key)"
      >
        <UBadge
          :label="choice.key"
          size="sm"
          :variant="seg.part.selectedKey === choice.key ? 'solid' : 'soft'"
          color="primary"
          class="mt-px shrink-0 font-mono"
        />
        <span class="flex-1 text-sm leading-relaxed text-default">{{ choice.text }}</span>
        <UIcon
          v-if="seg.part.selectedKey === choice.key"
          name="i-lucide-check"
          class="mt-0.5 size-4 shrink-0 text-primary"
        />
      </button>
    </div>

    <!-- Binary choice (Yes / No) -->
    <div
      v-else-if="seg.kind === 'binary-choice'"
      class="chat-entrance flex gap-2 pt-1"
    >
      <button
        class="rounded-lg border px-4 py-2 type-item-title transition-all duration-200"
        :class="[
          seg.part.selectedKey === 'yes'
            ? 'border-primary bg-primary/10 text-primary'
            : seg.part.selectedKey
              ? 'border-default bg-default text-muted opacity-40'
              : 'border-default bg-default text-default hover:bg-elevated hover:border-primary'
        ]"
        :disabled="convIsStreaming || !!seg.part.selectedKey"
        @click="emit('selectBinaryChoice', seg.part, 'yes')"
      >
        Yes
      </button>
      <button
        class="rounded-lg border px-4 py-2 type-item-title transition-all duration-200"
        :class="[
          seg.part.selectedKey === 'no'
            ? 'border-primary bg-primary/10 text-primary'
            : seg.part.selectedKey
              ? 'border-default bg-default text-muted opacity-40'
              : 'border-default bg-default text-default hover:bg-elevated hover:border-primary'
        ]"
        :disabled="convIsStreaming || !!seg.part.selectedKey"
        @click="emit('selectBinaryChoice', seg.part, 'no')"
      >
        No
      </button>
    </div>

    <!-- Plan card -->
    <ChatPlanCard
      v-else-if="seg.kind === 'plan'"
      class="chat-entrance"
      :content="seg.part.content"
      :status="seg.part.status"
      :file-path="seg.part.filePath"
      :disabled="
        convIsStreaming ||
        seg.part.status !== 'pending' ||
        !chatStore.isPlanPartLive(conversationId, seg.part)
      "
      @approve="emit('approvePlan', seg.part)"
      @reject="emit('rejectPlan', seg.part)"
      @open-markdown="emit('openPlanMarkdown', seg.part)"
    />

    <!-- Agent error -->
    <div
      v-else-if="seg.kind === 'error'"
      class="chat-entrance rounded-lg border border-error/30 bg-error/5 px-3 py-2 text-sm text-error"
    >
      <div class="flex items-start gap-2">
        <UIcon
          name="i-lucide-alert-circle"
          class="mt-0.5 size-4 shrink-0"
        />
        <pre class="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{{
          seg.part.text
        }}</pre>
      </div>
    </div>

    <!-- End-of-turn net/summary diff card -->
    <ChatDiffCard
      v-else-if="seg.kind === 'diff'"
      class="chat-entrance"
      variant="summary"
      :baseline-sha="seg.part.baselineSha"
      :cwd="seg.part.cwd"
      :files="seg.part.files"
      :omitted="seg.part.omitted"
      :base-missing="seg.part.baseMissing"
    />

    <!-- Mid-stream per-edit slice (WS10-7) -->
    <ChatDiffCard
      v-else-if="seg.kind === 'diff-slice'"
      class="chat-entrance"
      variant="slice"
      :files="seg.files"
    />

    <!-- Inline artifact reference (WS14-7) -->
    <ChatArtifactCard
      v-else-if="seg.kind === 'artifact'"
      class="chat-entrance"
      :artifact-id="seg.part.artifactId"
      :artifact-type="seg.part.artifactType"
      :title="seg.part.title"
      :version="seg.part.version"
    />

    <!-- A plan for the owner's OK (WS43-10, K44) -->
    <div
      v-else-if="seg.kind === 'plan-approval'"
      class="chat-entrance flex flex-col gap-2 rounded-lg border border-default bg-elevated/40 px-3 py-2.5"
    >
      <span class="flex items-center gap-2 text-xs text-muted">
        <UIcon
          name="i-lucide-list-checks"
          class="size-3.5 text-primary"
        />
        Plan for your OK
      </span>
      <PlanApproval
        :task-id="seg.part.plan.taskId"
        :plan-id="seg.part.plan.planId"
      />
    </div>

    <!-- Inline preview screenshot (WS18-3) — visible proof of the agent's capture -->
    <figure
      v-else-if="seg.kind === 'image'"
      class="chat-entrance my-1 inline-block overflow-hidden rounded-lg border border-default bg-elevated"
    >
      <img
        :src="seg.part.dataUri"
        :alt="seg.part.caption || seg.part.filename || 'Agent screenshot'"
        class="block max-h-96 max-w-full object-contain"
        loading="lazy"
      />
      <figcaption
        v-if="seg.part.caption"
        class="border-t border-default px-3 py-1.5 font-mono text-xs text-muted"
      >
        {{ seg.part.caption }}
      </figcaption>
    </figure>

    <!-- Round: reasoning + tool activity between text chunks.
         Quiet suppresses rounds. Compact auto-collapses finished rounds.
         default/spacious/verbose stay expanded with tool cards. -->
    <template v-else-if="seg.kind === 'round' && densityMode !== 'quiet'">
      <Transition
        name="chat-round"
        mode="out-in"
      >
        <UCollapsible
          v-if="autoCollapseRounds"
          :key="'collapsed-' + idx"
          class="group chat-density-round"
          :class="roundPaddingClass"
        >
          <UButton
            variant="ghost"
            color="neutral"
            size="sm"
            icon="i-lucide-sparkles"
            trailing-icon="i-lucide-chevron-right"
            :label="roundSummary(seg.parts)"
            :ui="{
              trailingIcon: 'transition-transform group-data-[state=open]:rotate-90'
            }"
          />
          <template #content>
            <div
              class="mt-1 ml-2 border-l-2 border-default pl-3"
              :class="roundPartsGapClass"
            >
              <RoundPart
                v-for="(rp, rIdx) in seg.parts"
                :key="rIdx"
                :part="rp"
                :streaming="false"
              />
            </div>
          </template>
        </UCollapsible>
        <div
          v-else
          :key="'expanded-' + idx"
          class="chat-density-round"
          :class="[roundPartsGapClass, roundPaddingClass]"
        >
          <template v-if="useToolCards">
            <RoundCardList
              :parts="seg.parts"
              :await-results="seg.awaitResults"
              :streaming="streaming"
              :keep-expanded="keepToolCardsExpanded"
            />
          </template>
          <template v-else>
            <RoundPart
              v-for="(rp, rIdx) in seg.parts"
              :key="rIdx"
              :part="rp"
              :streaming="streaming"
            />
          </template>
        </div>
      </Transition>
    </template>
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensityMode } from '@shared/settings/schema'
import RoundPart from './RoundPart.vue'
import RoundCardList from './RoundCardList.vue'
import ChatDiffCard from './ChatDiffCard.vue'
import ChatPlanCard from './ChatPlanCard.vue'
import ChatArtifactCard from './ChatArtifactCard.vue'
import PlanApproval from '../kanban/PlanApproval.vue'
import type {
  Segment,
  TextPart,
  ChoicePart,
  BinaryChoicePart,
  PlanPart,
  RoundInnerPart
} from '@renderer/composables/useMessageSegments'

const props = defineProps<{
  segments: Segment[]
  renderedTextHtml: Map<TextPart, string>
  isRoundCollapsed: boolean
  /** Whether the parent message is still streaming (controls round rendering). */
  streaming: boolean
  roundSummary: (parts: RoundInnerPart[]) => string
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick: (event: MouseEvent) => void
}>()

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
}>()

const chatStore = useChatStore()
const settingsStore = useSettingsStore()

// Choice / plan buttons gate on THIS panel's thread. Reading the store's
// focused `isStreaming` disabled a quiet thread's cards whenever any other
// conversation happened to be mid-turn.
const { conversationId } = useChatConversation()
const convIsStreaming = computed(() => chatStore.isStreamingFor(conversationId.value))

const densityMode = computed(() => settingsStore.get('chat.densityMode') as ChatDensityMode)

/**
 * Card-style tool calls for default + spacious + verbose. Compact keeps the
 * laid-back chip row; quiet suppresses rounds entirely. Thinking never reaches
 * here outside verbose: useMessageSegments filters it out of the rounds.
 */
const useToolCards = computed(
  () =>
    densityMode.value === 'default' ||
    densityMode.value === 'spacious' ||
    densityMode.value === 'verbose'
)

/** Spacious keeps tool-card bodies open so airy layout isn't empty shells. */
const keepToolCardsExpanded = computed(() => densityMode.value === 'spacious')

/** Only compact auto-collapses finished rounds into a summary chip. */
const autoCollapseRounds = computed(() => densityMode.value === 'compact' && props.isRoundCollapsed)

/** Spacious: modest clearance after an open round box (box itself separates). */
function textSpacingClass(idx: number): string {
  if (densityMode.value !== 'spacious') return ''
  const prev = props.segments[idx - 1]
  if (prev?.kind === 'round') return 'mt-5'
  if (idx > 0) return 'mt-5'
  return ''
}

/** Vertical breathing room around a round so tool activity separates from prose. */
const roundPaddingClass = computed(() => {
  switch (densityMode.value) {
    case 'spacious':
      return 'py-3'
    case 'compact':
      return 'py-1.5'
    default:
      return 'py-2'
  }
})

/** Gap between thinking / tool rows inside a round. */
const roundPartsGapClass = computed(() => {
  switch (densityMode.value) {
    case 'spacious':
      return 'space-y-2'
    case 'compact':
    case 'quiet':
      return 'space-y-1'
    default:
      return 'space-y-1.5'
  }
})
</script>
