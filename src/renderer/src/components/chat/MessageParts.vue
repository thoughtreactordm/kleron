<template>
  <!-- By index, however short the reply: adding a segment only ever changes the last block. -->
  <div
    v-for="block in blocks"
    :key="block.index"
    class="chat-reply-block"
    :class="spacingClass"
    :style="{ '--chat-block-height': `${block.height}px` }"
  >
    <template
      v-for="{ seg, idx } in block.rows"
      :key="idx"
    >
      <!-- Text (markdown) — stable per-block chunks so tables/fences/blockquotes fade in once -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
      <div
        v-if="seg.kind === 'text'"
        :data-chat-seg="idx"
        class="chat-markdown chat-entrance text-base leading-relaxed"
        :class="[
          textSpacingClass(idx),
          {
            'chat-markdown--spin-off': spinOffAllowed && messageId,
            'chat-after-round': verbosityMode !== 'quiet' && segments[idx - 1]?.kind === 'round'
          }
        ]"
        @click="onTextClick"
      >
        <template
          v-for="chunk in renderedTextChunks.get(seg.part)"
          :key="chunk.key"
        >
          <div
            v-if="chunk.pending"
            class="my-3 flex items-center gap-2 rounded-md border border-default/60 bg-elevated/40 px-3 py-2 text-sm text-muted"
            aria-hidden="true"
          >
            <UIcon
              :name="chunk.pending.icon"
              class="size-4 shrink-0 animate-pulse text-primary motion-reduce:animate-none"
            />
            <span class="truncate">{{ chunk.pending.label }}</span>
            <template v-if="chunk.pending.detail">
              <span class="shrink-0 text-dimmed">·</span>
              <span class="shrink-0 tabular-nums text-dimmed">{{ chunk.pending.detail }}</span>
            </template>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -- markdown-it output with html:false -->
          <div
            v-else
            class="chat-markdown-chunk"
            :class="{ 'chat-block-reveal': chunk.reveal }"
            v-html="chunk.html"
          />
        </template>
      </div>

      <div
        v-else-if="seg.kind === 'choice'"
        :data-chat-seg="idx"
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
            class="mt-px shrink-0 tabular-nums"
          />
          <span class="flex-1 text-sm leading-relaxed text-default">{{ choice.text }}</span>
          <UIcon
            v-if="seg.part.selectedKey === choice.key"
            name="i-tabler-check"
            class="mt-0.5 size-4 shrink-0 text-primary"
          />
        </button>
      </div>

      <div
        v-else-if="seg.kind === 'binary-choice'"
        :data-chat-seg="idx"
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

      <ChatPlanCard
        v-else-if="seg.kind === 'plan'"
        :data-chat-seg="idx"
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

      <div
        v-else-if="seg.kind === 'error'"
        :data-chat-seg="idx"
        class="chat-entrance rounded-lg border border-error/30 bg-error/5 px-3 py-2 text-sm text-error"
      >
        <div class="group/err flex items-start gap-2">
          <UIcon
            name="i-tabler-alert-circle"
            class="mt-0.5 size-4 shrink-0"
          />
          <pre
            class="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed"
            >{{ seg.part.text }}</pre>
          <IconButton
            v-if="spinOffAllowed && messageId"
            label="Spin off side chat"
            icon="i-tabler-layout-board-split"
            size="xs"
            variant="ghost"
            color="error"
            class="shrink-0 opacity-0 transition-opacity group-hover/err:opacity-100 focus-visible:opacity-100"
            @click="spinOffError(seg.part.text)"
          />
        </div>
        <div
          v-if="seg.part.action && conversationId"
          class="mt-2 pl-6"
        >
          <MuseTrustAction
            :conversation-id="conversationId"
            :folder="seg.part.action.folder"
            :disabled="convIsStreaming"
          />
        </div>
      </div>

      <ChatDiffCard
        v-else-if="seg.kind === 'diff'"
        :data-chat-seg="idx"
        class="chat-entrance"
        variant="summary"
        :baseline-sha="seg.part.baselineSha"
        :cwd="seg.part.cwd"
        :files="seg.part.files"
        :omitted="seg.part.omitted"
        :base-missing="seg.part.baseMissing"
      />

      <ChatDiffCard
        v-else-if="seg.kind === 'diff-slice'"
        :data-chat-seg="idx"
        class="chat-entrance"
        variant="slice"
        :files="seg.files"
        :rejected="seg.rejected"
        :rejection-reason="seg.rejectionReason"
      />

      <CompactionDividerRow
        v-else-if="seg.kind === 'compaction'"
        :data-chat-seg="idx"
        class="chat-entrance"
        in-reply
        :part="seg.part"
        :message-id="messageId!"
      />

      <ChatArtifactCard
        v-else-if="seg.kind === 'artifact'"
        :data-chat-seg="idx"
        class="chat-entrance"
        :artifact-id="seg.part.artifactId"
        :artifact-type="seg.part.artifactType"
        :title="seg.part.title"
        :version="seg.part.version"
      />

      <figure
        v-else-if="seg.kind === 'image'"
        :data-chat-seg="idx"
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
          class="border-t border-default px-3 py-1.5 text-xs text-muted"
        >
          {{ seg.part.caption }}
        </figcaption>
      </figure>

      <!-- A round is reasoning and tool activity between text chunks. Quiet suppresses rounds; compact
           auto-collapses finished ones; default and verbose keep them expanded with tool cards. -->
      <template v-else-if="seg.kind === 'round' && verbosityMode !== 'quiet'">
        <Transition
          name="chat-round"
          mode="out-in"
        >
          <UCollapsible
            v-if="autoCollapseRounds"
            :key="'collapsed-' + idx"
            :data-chat-seg="idx"
            class="group chat-density-round"
            :class="roundPaddingClass"
          >
            <UButton
              variant="ghost"
              color="neutral"
              size="sm"
              icon="i-tabler-sparkles"
              trailing-icon="i-tabler-chevron-right"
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
                />
              </div>
            </template>
          </UCollapsible>
          <div
            v-else
            :key="'expanded-' + idx"
            :data-chat-seg="idx"
            class="chat-density-round"
            :class="[roundPartsGapClass, roundPaddingClass]"
          >
            <template v-if="useToolCards">
              <RoundCardList
                :parts="seg.parts"
                :await-results="seg.awaitResults"
                :streaming="streaming"
                :running-thought="idx === segments.length - 1 ? runningThought : null"
              />
            </template>
            <template v-else>
              <RoundPart
                v-for="(rp, rIdx) in seg.parts"
                :key="rIdx"
                :part="rp"
                :thought-running="rp === runningThought"
              />
            </template>
          </div>
        </Transition>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'
import { useTranscript, useTranscriptBackfill } from '@renderer/composables/useTranscriptBackfill'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensity, ChatVerbosityMode } from '@shared/settings/schema'
import RoundPart from './RoundPart.vue'
import RoundCardList from './RoundCardList.vue'
import ChatDiffCard from './ChatDiffCard.vue'
import ChatPlanCard from './ChatPlanCard.vue'
import MuseTrustAction from './MuseTrustAction.vue'
import ChatArtifactCard from './ChatArtifactCard.vue'
import CompactionDividerRow from './CompactionDividerRow.vue'
import type {
  Segment,
  TextPart,
  RenderedTextChunk,
  ChoicePart,
  BinaryChoicePart,
  PlanPart,
  RoundInnerPart,
  ThinkingPart
} from '@renderer/composables/useMessageSegments'

const BLOCK_SIZE = 25
/** Segments mounted at once: enough to fill the panel. */
const SEGMENT_TAIL = 10
/** Segments mounted per idle callback, about 40 ms of work on a slow machine. */
const SEGMENT_CHUNK = 6

const props = defineProps<{
  segments: Segment[]
  spacingClass: string
  renderedTextChunks: Map<TextPart, RenderedTextChunk[]>
  isRoundCollapsed: boolean
  /** Whether the parent message is still streaming (controls round rendering). */
  streaming: boolean
  runningThought: ThinkingPart | null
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
const { conversationId, messageId } = useChatConversation()
const convIsStreaming = computed(() => chatStore.isStreamingFor(conversationId.value))

/** Roughly how tall a segment draws, for the scroll height of blocks not drawn yet. */
function estimatedHeight(seg: Segment): number {
  if (seg.kind === 'round') return verbosityMode.value === 'quiet' ? 0 : 110
  if (seg.kind !== 'diff-slice') return 110
  const [file] = seg.files
  return Math.min(90 + 20 * (file.additions + file.deletions), 315)
}

// Rows keep their index in the whole reply: keys, blocks and `data-chat-seg` go by it.
const rows = computed(() => props.segments.map((seg, idx) => ({ seg, idx })))
const transcript = useTranscript()
const { visible, mountTo } = useTranscriptBackfill(rows, (row) => String(row.idx), {
  tail: SEGMENT_TAIL,
  chunk: SEGMENT_CHUNK,
  onChunk: () => transcript?.onChunk()
})

const mountSegment = (seg: number): Promise<void> => mountTo(String(seg))
if (transcript && messageId.value) {
  const id = messageId.value
  transcript.replies.set(id, mountSegment)
  onScopeDispose(() => {
    if (transcript.replies.get(id) === mountSegment) transcript.replies.delete(id)
  })
}

const blocks = computed(() => {
  const first = visible.value[0]?.idx ?? 0
  const out: { index: number; height: number; rows: { seg: Segment; idx: number }[] }[] = []
  for (const row of rows.value) {
    const index = Math.floor(row.idx / BLOCK_SIZE)
    if (out.at(-1)?.index !== index) out.push({ index, height: 0, rows: [] })
    const block = out[out.length - 1]
    // Counts segments still to mount: a height that changed with each one would switch off
    // Chromium's scroll anchoring for a reader inside the block.
    block.height += estimatedHeight(row.seg)
    if (row.idx >= first) block.rows.push(row)
  }
  return out.filter((block) => block.rows.length > 0)
})

const { canSpinOff, spinOff } = useChatSpinOff()
const spinOffAllowed = canSpinOff(conversationId)

/** Text-part clicks: a code block's spin-off button here, everything else delegated. */
function onTextClick(event: MouseEvent): void {
  const btn = (event.target as HTMLElement | null)?.closest<HTMLElement>('.code-spin-off-btn')
  if (!btn) {
    props.onMarkdownClick(event)
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const pre = btn.closest('.code-block-wrapper')?.querySelector('pre')
  const code = (pre?.querySelector('code') ?? pre)?.textContent?.trim() ?? ''
  if (!code || !conversationId.value || !messageId.value) return
  void spinOff({
    conversationId: conversationId.value,
    messageId: messageId.value,
    kind: 'code-block',
    text: code
  })
}

function spinOffError(text: string): void {
  if (!conversationId.value || !messageId.value) return
  void spinOff({
    conversationId: conversationId.value,
    messageId: messageId.value,
    kind: 'error',
    text
  })
}

const verbosityMode = computed(
  () => (settingsStore.get('chat.verbosityMode') as ChatVerbosityMode) ?? 'default'
)
const density = computed(() => (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy')

/**
 * Card-style tool calls for standard (`default`) + `verbose`. `compact` keeps
 * the laid-back chip row; `quiet` suppresses rounds entirely. Thinking never
 * reaches here outside `verbose`: `useMessageSegments` filters it out.
 */
const useToolCards = computed(
  () => verbosityMode.value === 'default' || verbosityMode.value === 'verbose'
)

const autoCollapseRounds = computed(
  () => verbosityMode.value === 'compact' && props.isRoundCollapsed
)

/** Clearance before a text segment that follows a round or card. */
function textSpacingClass(idx: number): string {
  if (idx === 0) return ''
  if (density.value === 'spacious') return 'mt-4'
  if (density.value === 'cozy') return 'mt-2'
  return ''
}

/** Vertical breathing room around a round (Tight 1×, Cozy 1.5×, Spacious 2×). */
const roundPaddingClass = computed(() => {
  switch (density.value) {
    case 'spacious':
      return 'py-4'
    case 'cozy':
      return 'py-3'
    default:
      return 'py-2'
  }
})

/** Gap between thinking / tool rows inside a round. */
const roundPartsGapClass = computed(() => {
  switch (density.value) {
    case 'spacious':
      return 'space-y-3'
    case 'cozy':
      return 'space-y-2.5'
    default:
      return 'space-y-1.5'
  }
})
</script>
