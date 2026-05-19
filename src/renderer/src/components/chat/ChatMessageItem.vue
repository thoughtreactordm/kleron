<template>
  <!-- System: centered muted -->
  <div
    v-if="msg.role === 'system'"
    class="flex justify-center py-2"
  >
    <p class="text-sm text-muted">{{ msg.content }}</p>
  </div>

  <!-- User message -->
  <UChatMessage
    v-else-if="msg.role === 'user'"
    :id="msg.id"
    role="user"
    :parts="[]"
    side="right"
    :variant="msg.gagGif ? 'naked' : 'soft'"
  >
    <template #content>
      <img
        v-if="msg.gagGif"
        :src="msg.gagGif.previewUrl"
        :alt="msg.gagGif.title"
        class="max-w-[400px] rounded-[var(--ui-radius)] bg-muted object-cover"
        :style="gagGifStyle"
        loading="eager"
      />

      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events vuejs-accessibility/no-static-element-interactions -->
      <div
        v-else-if="userTextToRender"
        class="chat-markdown text-base leading-relaxed"
        @click="onMarkdownClick"
        v-html="userHtml"
      />
    </template>
  </UChatMessage>

  <!-- Agent message -->
  <UChatMessage
    v-else
    :id="msg.id"
    role="assistant"
    :parts="[]"
    side="left"
    variant="ghost"
  >
    <template #content>
      <div class="group/msg space-y-2">
        <UBadge
          v-if="msg.agentLabel"
          :label="msg.agentLabel"
          :icon="msg.agentIcon"
          size="md"
          variant="subtle"
          color="secondary"
          class="w-fit"
        />

        <!-- Structured parts grouped into segments (text | choice | round) -->
        <template v-if="segments.length > 0">
          <template
            v-for="(seg, idx) in segments"
            :key="idx"
          >
            <!-- Text (markdown) -->
            <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events vuejs-accessibility/no-static-element-interactions -->
            <div
              v-if="seg.kind === 'text'"
              class="chat-markdown text-base leading-relaxed"
              @click="onMarkdownClick"
              v-html="renderedTextHtml.get(seg.part)"
            />

            <!-- Multiple choice -->
            <div
              v-else-if="seg.kind === 'choice'"
              class="flex flex-col gap-1.5 pt-1"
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
                :disabled="chatStore.isStreaming || !!seg.part.selectedKey"
                @click="onChoice(seg.part, choice.key)"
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
              class="flex gap-2 pt-1"
            >
              <button
                class="rounded-lg border px-4 py-2 text-sm font-medium transition-all duration-200"
                :class="[
                  seg.part.selectedKey === 'yes'
                    ? 'border-primary bg-primary/10 text-primary'
                    : seg.part.selectedKey
                      ? 'border-default bg-default text-muted opacity-40'
                      : 'border-default bg-default text-default hover:bg-elevated hover:border-primary'
                ]"
                :disabled="chatStore.isStreaming || !!seg.part.selectedKey"
                @click="onBinaryChoice(seg.part, 'yes')"
              >
                Yes
              </button>
              <button
                class="rounded-lg border px-4 py-2 text-sm font-medium transition-all duration-200"
                :class="[
                  seg.part.selectedKey === 'no'
                    ? 'border-primary bg-primary/10 text-primary'
                    : seg.part.selectedKey
                      ? 'border-default bg-default text-muted opacity-40'
                      : 'border-default bg-default text-default hover:bg-elevated hover:border-primary'
                ]"
                :disabled="chatStore.isStreaming || !!seg.part.selectedKey"
                @click="onBinaryChoice(seg.part, 'no')"
              >
                No
              </button>
            </div>

            <!-- Plan card -->
            <ChatPlanCard
              v-else-if="seg.kind === 'plan'"
              :content="seg.part.content"
              :status="seg.part.status"
              :file-path="seg.part.filePath"
              :disabled="chatStore.isStreaming || seg.part.status !== 'pending'"
              @approve="emit('approvePlan', seg.part)"
              @reject="emit('rejectPlan', seg.part)"
              @open-markdown="emit('openPlanMarkdown', seg.part)"
            />

            <!-- Diff card -->
            <ChatDiffCard
              v-else-if="seg.kind === 'diff'"
              :baseline-sha="seg.part.baselineSha"
              :cwd="seg.part.cwd"
              :files="seg.part.files"
            />

            <!-- Round: reasoning + tool activity between text chunks.
                 Renders flat while streaming, collapses behind a single
                 disclosure once the message has finished streaming. -->
            <template v-else-if="seg.kind === 'round'">
              <UCollapsible
                v-if="isRoundCollapsed"
                class="group"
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
                  <div class="ml-2 mt-1 space-y-2 border-l-2 border-default pl-3">
                    <RoundPart
                      v-for="(rp, rIdx) in seg.parts"
                      :key="rIdx"
                      :part="rp"
                      :streaming="false"
                    />
                  </div>
                </template>
              </UCollapsible>
              <template v-else>
                <RoundPart
                  v-for="(rp, rIdx) in seg.parts"
                  :key="rIdx"
                  :part="rp"
                  :streaming="msg.streaming === true"
                />
              </template>
            </template>
          </template>
        </template>

        <!-- Fallback: plain content -->
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events vuejs-accessibility/no-static-element-interactions -->
        <div
          v-else-if="msg.content"
          class="chat-markdown text-base leading-relaxed"
          @click="onMarkdownClick"
          v-html="fallbackContentHtml"
        />

        <!-- Streaming indicator — playful animated phrase -->
        <GeneratingIndicator
          v-if="msg.streaming"
          :rotation="rotationTick"
          :progress="progressState"
          class="pt-1"
        />

        <!-- Action bar: copy + retry — revealed on hover, hidden while streaming -->
        <div
          v-if="!msg.streaming"
          class="pointer-events-none flex items-center gap-0.5 opacity-0 transition-opacity group-hover/msg:pointer-events-auto group-hover/msg:opacity-100"
        >
          <UTooltip :text="isMsgCopied ? 'Copied!' : 'Copy'">
            <UButton
              :icon="isMsgCopied ? 'i-lucide-check' : 'i-lucide-copy'"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="copyMessage"
            />
          </UTooltip>
          <UTooltip
            v-if="isLastAssistantMessage"
            text="Retry"
          >
            <UButton
              icon="i-lucide-rotate-ccw"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="chatStore.isStreaming"
              @click="emit('retry')"
            />
          </UTooltip>
        </div>
      </div>
    </template>
  </UChatMessage>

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
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { useChatStore } from '@renderer/stores/chat'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import type { ChatMessage, ChatMessagePart } from '../../types'
import RoundPart from './RoundPart.vue'
import GeneratingIndicator, { type ProgressState } from './GeneratingIndicator.vue'
import ChatFileReference from './ChatFileReference.vue'
import ChatDiffCard from './ChatDiffCard.vue'
import ChatPlanCard from './ChatPlanCard.vue'

type TextPart = Extract<ChatMessagePart, { type: 'text' }>
type ChoicePart = Extract<ChatMessagePart, { type: 'multiple-choice' }>
type BinaryChoicePart = Extract<ChatMessagePart, { type: 'binary-choice' }>
type PlanPart = Extract<ChatMessagePart, { type: 'plan' }>
type DiffPart = Extract<ChatMessagePart, { type: 'diff-card' }>
type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

type Segment =
  | { kind: 'text'; part: TextPart }
  | { kind: 'choice'; part: ChoicePart }
  | { kind: 'binary-choice'; part: BinaryChoicePart }
  | { kind: 'plan'; part: PlanPart }
  | { kind: 'diff'; part: DiffPart }
  | { kind: 'round'; parts: RoundInnerPart[] }

const props = defineProps<{ msg: ChatMessage }>()
const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry'): void
}>()

const chatStore = useChatStore()

/**
 * Rendered HTML for user messages. Prefers `displayContent` (set when the
 * submission was a `/command` with a `display-text` frontmatter override),
 * otherwise renders the raw `content` through markdown so inline code, bold,
 * lists etc. show up in the transcript just like agent replies.
 */
const userTextToRender = computed(() => {
  const display = props.msg.displayContent ?? props.msg.content
  return display.trim()
})

const userHtml = computed(() => renderMarkdown(userTextToRender.value))

const gagGifStyle = computed(() => {
  const gif = props.msg.gagGif
  if (!gif?.width || !gif.height) return { minWidth: '200px', minHeight: '150px' }
  const width = Math.min(gif.width, 400)
  return {
    width: `${width}px`,
    aspectRatio: `${gif.width} / ${gif.height}`
  }
})

/**
 * Group the message parts into segments suitable for rendering.
 *
 * - `text` / `multiple-choice` parts pass through as their own segments.
 * - Consecutive `thinking` / `tool-use` / `tool-result` parts collapse into
 *   a single `round` segment. Consecutive identical tool-use calls inside a
 *   round are condensed with a `count` for a cleaner badge display.
 *
 * The round segment is what lets the template hide the full reasoning/tool
 * activity behind a single disclosure once the message stops streaming.
 */
const segments = computed<Segment[]>(() => {
  const parts = props.msg.parts
  if (!parts || parts.length === 0) return []
  const out: Segment[] = []
  let currentRound: RoundInnerPart[] | null = null

  const flushRound = (): void => {
    if (currentRound && currentRound.length > 0) {
      out.push({ kind: 'round', parts: currentRound })
    }
    currentRound = null
  }

  for (const part of parts) {
    if (part.type === 'text') {
      flushRound()
      out.push({ kind: 'text', part })
      continue
    }
    if (part.type === 'multiple-choice') {
      flushRound()
      out.push({ kind: 'choice', part })
      continue
    }
    if (part.type === 'binary-choice') {
      flushRound()
      out.push({ kind: 'binary-choice', part })
      continue
    }
    if (part.type === 'plan') {
      flushRound()
      out.push({ kind: 'plan', part })
      continue
    }
    if (part.type === 'diff-card') {
      flushRound()
      out.push({ kind: 'diff', part })
      continue
    }
    if (!currentRound) currentRound = []
    if (part.type === 'tool-use') {
      const prev = currentRound[currentRound.length - 1]
      if (prev?.type === 'tool-use' && prev.toolName === part.toolName) {
        prev.count = (prev.count ?? 1) + 1
        prev.summary = part.summary
        continue
      }
      currentRound.push({ ...part, count: 1 })
      continue
    }
    currentRound.push(part)
  }
  flushRound()
  return out
})

/**
 * Cache rendered markdown HTML keyed by the text part object identity. Rebuilt
 * only when `segments` recomputes (i.e. when the message's parts actually
 * change). Within a rebuild we look up by source text so unchanged text parts
 * reuse their previous HTML without re-parsing through markdown-it.
 */
const renderedTextHtml = computed(() => {
  const map = new Map<TextPart, string>()
  const byText = new Map<string, string>()
  for (const seg of segments.value) {
    if (seg.kind !== 'text') continue
    let html = byText.get(seg.part.text)
    if (html === undefined) {
      html = renderMarkdown(seg.part.text)
      byText.set(seg.part.text, html)
    }
    map.set(seg.part, html)
  }
  return map
})

const fallbackContentHtml = computed(() =>
  props.msg.content ? renderMarkdown(props.msg.content) : ''
)

/**
 * Rounds collapse once the message finishes streaming AND the message has at
 * least one text part (i.e. we have a final response to show). Messages that
 * are pure reasoning/tool activity with no text response stay expanded so
 * they don't vanish into an opaque collapsed blob.
 */
const isRoundCollapsed = computed(() => {
  if (props.msg.streaming) return false
  return segments.value.some((s) => s.kind === 'text')
})

/**
 * Counts distinct tool-name transitions in the raw parts list. Back-to-back
 * tool-use entries for the same tool (e.g. Read, Read, Read) don't advance
 * the counter — only a change to a different tool (Read → Write) does. The
 * GeneratingIndicator watches this and rolls a new quip on each bump.
 */
const rotationTick = computed(() => {
  const parts = props.msg.parts
  if (!parts) return 0
  let tick = 0
  let lastToolName: string | null = null
  for (const p of parts) {
    if (p.type !== 'tool-use') continue
    if (p.toolName !== lastToolName) {
      tick++
      lastToolName = p.toolName
    }
  }
  return tick
})

/**
 * Classify a tool-use part into one of three progress categories:
 * - file-edit: part has a filePath (came from agent:file-edit events)
 * - shell-cmd: toolName matches bash/shell patterns (from agent:shell-cmd)
 * - file-reads: everything else (Read, Glob, Grep, etc.)
 */
function classifyToolUse(
  toolName: string,
  filePath: string | undefined
): 'file-edit' | 'shell-cmd' | 'file-reads' {
  if (filePath !== undefined) return 'file-edit'
  if (/bash|shell|execute|run/i.test(toolName)) return 'shell-cmd'
  return 'file-reads'
}

/**
 * Derives structured progress from the streaming message's tool-use parts.
 * Returns { kind: null } when no pending tool call is active (falls back to
 * the animated random phrase in GeneratingIndicator).
 */
const progressState = computed<ProgressState>(() => {
  if (!props.msg.streaming) return { kind: null, total: 0, done: 0 }
  const parts = props.msg.parts ?? []

  const resultCallIds = new Set<string>()
  for (const p of parts) {
    if (p.type === 'tool-result' && p.callId) resultCallIds.add(p.callId)
  }

  type TU = Extract<ChatMessagePart, { type: 'tool-use' }>
  const toolUses = parts.filter((p): p is TU => p.type === 'tool-use')

  // Find the latest tool-use that has no matching result yet (currently active).
  let latestPending: TU | null = null
  for (let i = toolUses.length - 1; i >= 0; i--) {
    const tu = toolUses[i]
    if (!tu.callId || !resultCallIds.has(tu.callId)) {
      latestPending = tu
      break
    }
  }

  if (!latestPending) return { kind: null, total: 0, done: 0 }

  const pendingKind = classifyToolUse(latestPending.toolName, latestPending.filePath)

  if (pendingKind === 'file-edit') {
    const fileEdits = toolUses.filter(
      (p) => classifyToolUse(p.toolName, p.filePath) === 'file-edit'
    )
    const done = fileEdits.filter((p) => p.callId && resultCallIds.has(p.callId)).length
    return { kind: 'file-edits', total: fileEdits.length, done }
  }

  if (pendingKind === 'shell-cmd') return { kind: 'shell-cmd', total: 0, done: 0 }
  return { kind: 'file-reads', total: 0, done: 0 }
})

function roundSummary(parts: RoundInnerPart[]): string {
  let thinkingCount = 0
  let toolCount = 0
  for (const p of parts) {
    if (p.type === 'thinking') thinkingCount++
    else if (p.type === 'tool-use') toolCount += p.count ?? 1
  }
  const bits: string[] = []
  if (thinkingCount > 0) bits.push('Reasoning')
  if (toolCount > 0) bits.push(`${toolCount} tool call${toolCount === 1 ? '' : 's'}`)
  return bits.join(' · ') || 'Details'
}

function onChoice(part: ChoicePart, key: string): void {
  emit('selectChoice', part, key)
}

function onBinaryChoice(part: BinaryChoicePart, key: 'yes' | 'no'): void {
  emit('selectBinaryChoice', part, key)
}

// ── Message copy ──────────────────────────────────────────────────────────────

const isMsgCopied = ref(false)
let msgCopyTimeout: ReturnType<typeof setTimeout> | null = null

function copyMessage(): void {
  navigator.clipboard.writeText(props.msg.content)
  isMsgCopied.value = true
  if (msgCopyTimeout) clearTimeout(msgCopyTimeout)
  msgCopyTimeout = setTimeout(() => {
    isMsgCopied.value = false
  }, 2000)
}

const isLastAssistantMessage = computed(() => {
  if (props.msg.role !== 'agent') return false
  const agentMsgs = chatStore.messages.filter((m) => m.role === 'agent')
  return agentMsgs[agentMsgs.length - 1]?.id === props.msg.id
})

// ── File reference interactivity ──────────────────────────────────────────────

/**
 * Active file reference state — set when the user clicks an expand toggle
 * on a `.chat-file-ref` element rendered inside `v-html` markdown.
 *
 * We cannot embed Vue components inside `v-html`, so the markdown plugin emits
 * plain `<code class="chat-file-ref" data-path="..." data-line="...">` spans.
 * Click events on these are handled via delegation on the wrapper div, and the
 * expand overlay is rendered as a proper Vue component below.
 */
interface ActiveFileRef {
  filePath: string
  line?: number
  /** Bounding rect of the clicked element, used for overlay positioning */
  rect: DOMRect
  /** Chat panel rect at click time, used to size the overlay */
  panelRect: DOMRect | null
}

const activeFileRef = ref<ActiveFileRef | null>(null)
const editorPanel = useEditorPanel()

const OVERLAY_GAP = 6
const OVERLAY_MAX_HEIGHT = 420
const OVERLAY_MARGIN = 8
const OVERLAY_PANEL_RATIO = 0.9

const fileRefOverlayStyle = computed(() => {
  if (!activeFileRef.value) return {}
  const { rect, panelRect } = activeFileRef.value
  const vh = window.innerHeight
  const vw = window.innerWidth

  const panelWidth = panelRect?.width ?? vw * 0.5
  const overlayWidth = Math.floor(panelWidth * OVERLAY_PANEL_RATIO)

  const spaceBelow = vh - rect.bottom - OVERLAY_GAP - OVERLAY_MARGIN
  const spaceAbove = rect.top - OVERLAY_GAP - OVERLAY_MARGIN
  const fitsBelow = spaceBelow >= OVERLAY_MAX_HEIGHT

  const top = fitsBelow
    ? rect.bottom + OVERLAY_GAP
    : Math.max(OVERLAY_MARGIN, rect.top - OVERLAY_GAP - Math.min(OVERLAY_MAX_HEIGHT, spaceAbove))

  const panelLeft = panelRect?.left ?? 0
  const panelCenter = panelLeft + panelWidth / 2
  let left = Math.round(panelCenter - overlayWidth / 2)
  left = Math.max(OVERLAY_MARGIN, Math.min(left, vw - overlayWidth - OVERLAY_MARGIN))

  const maxW = Math.min(overlayWidth, vw - left - OVERLAY_MARGIN)
  const maxH = fitsBelow ? spaceBelow : Math.min(OVERLAY_MAX_HEIGHT, spaceAbove)

  return {
    top: `${top}px`,
    left: `${left}px`,
    width: `${maxW}px`,
    maxHeight: `${maxH}px`
  }
})

/**
 * Handle clicks inside a `.chat-markdown` wrapper.
 * - Clicks on `.chat-file-ref` with a toggle intent (right half of the badge
 *   or a dedicated toggle) → toggle the preview overlay.
 * - Clicks on `.chat-file-ref` → open the file in EditorPanel.
 */
function onMarkdownClick(event: MouseEvent): void {
  const target = event.target as HTMLElement

  // Code block copy button
  const copyBtn = target.closest<HTMLElement>('.code-copy-btn')
  if (copyBtn) {
    event.preventDefault()
    event.stopPropagation()
    const pre = copyBtn.closest('.code-block-wrapper')?.querySelector('pre')
    const codeEl = pre?.querySelector('code') ?? pre
    if (codeEl) {
      navigator.clipboard.writeText(codeEl.textContent?.trim() ?? '')
      copyBtn.classList.add('code-copy-btn--copied')
      setTimeout(() => copyBtn.classList.remove('code-copy-btn--copied'), 2000)
    }
    return
  }

  const ref = target.closest('.chat-file-ref') as HTMLElement | null
  if (!ref) return

  event.preventDefault()
  event.stopPropagation()

  const filePath = ref.dataset.path
  const lineStr = ref.dataset.line
  if (!filePath) return

  const line = lineStr ? parseInt(lineStr, 10) : undefined

  // If clicking the currently-active ref's expand toggle area (right 20% of element)
  // or if a preview is already shown for this path — toggle
  const rect = ref.getBoundingClientRect()
  const panelRect = ref.closest('.panel-body')?.getBoundingClientRect() ?? null
  const clickX = event.clientX - rect.left
  const isToggle = clickX > rect.width * 0.75 // right quarter → toggle preview

  if (isToggle) {
    if (activeFileRef.value?.filePath === filePath && activeFileRef.value?.line === line) {
      activeFileRef.value = null
    } else {
      activeFileRef.value = { filePath, line, rect, panelRect }
    }
  } else {
    // Left part → open in editor
    editorPanel.openFile(filePath, { line })
    // Close any open preview
    activeFileRef.value = null
  }
}

/** Close the active preview overlay */
function closePreview(): void {
  activeFileRef.value = null
}

/** Close overlay when clicking anywhere outside `.file-ref-overlay` or `.chat-file-ref` */
function onDocumentClick(event: MouseEvent): void {
  if (!activeFileRef.value) return
  const target = event.target as HTMLElement
  if (target.closest('.file-ref-overlay') || target.closest('.chat-file-ref')) return
  activeFileRef.value = null
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick, { capture: true })
})

onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick, { capture: true })
})
</script>

<style scoped>
/* ─── Base ───────────────────────────────────────────────────────────────── */
.chat-markdown {
  font-size: 1rem;
  line-height: 1.65;
  color: var(--ui-text-muted);
}

.chat-markdown > :deep(:first-child) {
  margin-top: 0;
}

.chat-markdown > :deep(:last-child) {
  margin-bottom: 0;
}

/* ─── Paragraphs & inline ────────────────────────────────────────────────── */
.chat-markdown :deep(p) {
  margin: 0.85em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(strong),
.chat-markdown :deep(b) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
}

.chat-markdown :deep(em),
.chat-markdown :deep(i) {
  font-style: italic;
}

.chat-markdown :deep(del),
.chat-markdown :deep(s) {
  text-decoration: line-through;
  opacity: 0.7;
}

.chat-markdown :deep(mark) {
  background: var(--ui-primary);
  color: var(--ui-bg);
  padding: 0 0.2em;
  border-radius: 2px;
}

.chat-markdown :deep(sub),
.chat-markdown :deep(sup) {
  font-size: 0.75em;
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}
.chat-markdown :deep(sup) {
  top: -0.5em;
}
.chat-markdown :deep(sub) {
  bottom: -0.25em;
}

.chat-markdown :deep(abbr) {
  text-decoration: underline dotted;
  cursor: help;
}

.chat-markdown :deep(kbd) {
  font-family: 'Space Mono', monospace;
  font-size: 0.85em;
  padding: 0.1em 0.45em;
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}

/* ─── Links & images ─────────────────────────────────────────────────────── */
.chat-markdown :deep(a) {
  color: var(--ui-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  text-decoration-thickness: 1px;
  word-break: break-word;
}

.chat-markdown :deep(a:hover) {
  text-decoration-thickness: 2px;
}

.chat-markdown :deep(a:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
  border-radius: 2px;
}

.chat-markdown :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: var(--ui-radius);
  border: 1px solid var(--ui-border-muted);
  margin: 0.5em 0;
}

/* ─── Horizontal rule ────────────────────────────────────────────────────── */
.chat-markdown :deep(hr) {
  border: 0;
  border-top: 1px solid var(--ui-border-muted);
  margin: 2em 0;
}

/* ─── Code (inline + block) ──────────────────────────────────────────────── */
.chat-markdown :deep(code) {
  background: var(--ui-bg-elevated);
  border-radius: var(--ui-radius);
  padding: 0.15em 0.4em;
  font-weight: 500;
  font-family: 'Space Mono', monospace;
  font-size: 0.9em;
  word-break: break-word;
}

.chat-markdown :deep(pre) {
  background: var(--ui-bg-elevated);
  border-radius: var(--ui-radius);
  padding: 1.25em 1.5em;
  overflow-x: auto;
  margin: 1em 0;
  font-size: 0.95rem;
  line-height: 1.55;
  font-family: 'Space Mono', monospace;
}

/* Reset inline-code styles when nested inside <pre> so they don't double up */
.chat-markdown :deep(pre code) {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-weight: inherit;
  font-size: inherit;
}

/* Inline code inside headings inherits heading size */
.chat-markdown :deep(h1 code),
.chat-markdown :deep(h2 code),
.chat-markdown :deep(h3 code),
.chat-markdown :deep(h4 code),
.chat-markdown :deep(h5 code),
.chat-markdown :deep(h6 code) {
  font-size: 0.85em;
}

/* Inline code inside links shares the link color */
.chat-markdown :deep(a code) {
  color: var(--ui-primary);
}

/* ─── Headings ───────────────────────────────────────────────────────────── */
.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4),
.chat-markdown :deep(h5),
.chat-markdown :deep(h6) {
  margin: 1.5em 0 0.5em;
  font-weight: 700;
  color: var(--ui-text-highlighted);
  line-height: 1.25;
}

.chat-markdown :deep(h1) {
  font-size: var(--text-3xl);
}
.chat-markdown :deep(h2) {
  font-size: var(--text-2xl);
}
.chat-markdown :deep(h3) {
  font-size: var(--text-xl);
}
.chat-markdown :deep(h4) {
  font-size: var(--text-lg);
}
.chat-markdown :deep(h5) {
  font-size: var(--text-base);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.chat-markdown :deep(h6) {
  font-size: var(--text-sm);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ui-text-muted);
}

/* ─── Lists ──────────────────────────────────────────────────────────────── */
.chat-markdown :deep(ul),
.chat-markdown :deep(ol) {
  margin: 0.85em 0;
  padding-left: 1.75em;
}

.chat-markdown :deep(ul) {
  list-style: disc;
}
.chat-markdown :deep(ul ul) {
  list-style: circle;
}
.chat-markdown :deep(ul ul ul) {
  list-style: square;
}

.chat-markdown :deep(ol) {
  list-style: decimal;
  padding-left: 2em;
}
.chat-markdown :deep(ol ol) {
  list-style: lower-alpha;
}
.chat-markdown :deep(ol ol ol) {
  list-style: lower-roman;
}

.chat-markdown :deep(li) {
  margin: 0.2em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(ul > li)::marker {
  color: var(--ui-primary);
}

.chat-markdown :deep(ol > li)::marker {
  color: var(--ui-text-muted);
  font-family: 'Space Mono', monospace;
}

/* Nested lists: tighten spacing inside parent <li> */
.chat-markdown :deep(li > ul),
.chat-markdown :deep(li > ol) {
  margin: 0.25em 0 0.4em;
}

/* Block elements inside list items — restore sensible margins */
.chat-markdown :deep(li > p) {
  margin: 0.35em 0;
}

.chat-markdown :deep(li > p:first-child) {
  margin-top: 0;
}
.chat-markdown :deep(li > p:last-child) {
  margin-bottom: 0;
}

.chat-markdown :deep(li > pre),
.chat-markdown :deep(li > blockquote) {
  margin: 0.5em 0;
}

/* GFM task lists */
.chat-markdown :deep(li.task-list-item) {
  list-style: none;
  margin-left: -1.5em;
  display: flex;
  align-items: flex-start;
  gap: 0.5em;
}

.chat-markdown :deep(li.task-list-item > input[type='checkbox']) {
  margin-top: 0.35em;
  width: 0.95em;
  height: 0.95em;
  accent-color: var(--ui-primary);
  flex-shrink: 0;
}

/* ─── Blockquotes ────────────────────────────────────────────────────────── */
.chat-markdown :deep(blockquote) {
  border-left: 3px solid var(--ui-primary);
  padding: 0.25em 0 0.25em 1em;
  margin: 1em 0;
  color: var(--ui-text-muted);
  font-style: italic;
}

.chat-markdown :deep(blockquote > :first-child) {
  margin-top: 0;
}
.chat-markdown :deep(blockquote > :last-child) {
  margin-bottom: 0;
}

.chat-markdown :deep(blockquote blockquote) {
  border-left-color: var(--ui-border);
  margin: 0.5em 0;
}

/* ─── Tables ─────────────────────────────────────────────────────────────── */
.chat-markdown :deep(table) {
  width: 100%;
  max-width: 100%;
  margin: 1.25em 0;
  border-collapse: collapse;
  border-spacing: 0;
  font-size: 0.95rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  table-layout: auto;
}

.chat-markdown :deep(thead) {
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(th) {
  padding: 0.55em 0.85em;
  text-align: left;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}

.chat-markdown :deep(td) {
  padding: 0.55em 0.85em;
  color: var(--ui-text-muted);
  border-bottom: 1px solid var(--ui-border-muted);
  vertical-align: top;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.chat-markdown :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.chat-markdown :deep(tbody tr:nth-child(even)) {
  background: color-mix(in oklab, var(--ui-bg-elevated) 35%, transparent);
}

.chat-markdown :deep(tbody tr:hover) {
  background: var(--ui-bg-muted);
}

.chat-markdown :deep(th + th),
.chat-markdown :deep(td + td) {
  border-left: 1px solid var(--ui-border-muted);
}

/* GFM column alignment */
.chat-markdown :deep(th[align='center']),
.chat-markdown :deep(td[align='center']) {
  text-align: center;
}
.chat-markdown :deep(th[align='right']),
.chat-markdown :deep(td[align='right']) {
  text-align: right;
}
.chat-markdown :deep(th[align='left']),
.chat-markdown :deep(td[align='left']) {
  text-align: left;
}

.chat-markdown :deep(caption) {
  caption-side: bottom;
  padding-top: 0.5em;
  font-size: 0.85em;
  color: var(--ui-text-muted);
  text-align: left;
}

/* ─── Definition lists ───────────────────────────────────────────────────── */
.chat-markdown :deep(dl) {
  margin: 1em 0;
}

.chat-markdown :deep(dt) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
  margin-top: 0.75em;
}

.chat-markdown :deep(dd) {
  margin: 0.25em 0 0 1.25em;
}

/* ─── details / summary ──────────────────────────────────────────────────── */
.chat-markdown :deep(details) {
  margin: 1em 0;
  padding: 0.5em 0.85em;
  border: 1px solid var(--ui-border-muted);
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(details > summary) {
  cursor: pointer;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  list-style: revert;
}

.chat-markdown :deep(details[open] > summary) {
  margin-bottom: 0.5em;
}

/* ─── Footnotes (marked-footnote extension, when enabled) ────────────────── */
.chat-markdown :deep(sup.footnote-ref a),
.chat-markdown :deep(a.footnote-ref) {
  text-decoration: none;
  font-weight: 600;
}

.chat-markdown :deep(.footnotes) {
  margin-top: 2em;
  padding-top: 1em;
  border-top: 1px solid var(--ui-border-muted);
  font-size: 0.9rem;
}

.chat-markdown :deep(.footnotes ol) {
  padding-left: 1.5em;
}

.chat-markdown :deep(.footnote-backref) {
  text-decoration: none;
  margin-left: 0.35em;
}

/* ─── Code block copy button ─────────────────────────────────────────────── */

.chat-markdown :deep(.code-block-wrapper) {
  position: relative;
  margin: 1em 0;
}

/* Remove the margin from <pre> itself since the wrapper carries it */
.chat-markdown :deep(.code-block-wrapper > pre) {
  margin: 0;
}

.chat-markdown :deep(.code-copy-btn) {
  position: absolute;
  top: 0.4rem;
  right: 0.4rem;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: var(--ui-radius);
  border: 1px solid transparent;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 0.15s,
    background 0.12s,
    color 0.12s;
}

.chat-markdown :deep(.code-block-wrapper:hover .code-copy-btn) {
  opacity: 1;
}

.chat-markdown :deep(.code-copy-btn:hover) {
  background: var(--ui-bg-muted);
  color: var(--ui-text-highlighted);
  border-color: var(--ui-border-muted);
}

/* Icon swap: show copy icon by default, check icon when copied */
.chat-markdown :deep(.code-copy-btn .icon-check) {
  display: none;
}

.chat-markdown :deep(.code-copy-btn--copied .icon-copy) {
  display: none;
}

.chat-markdown :deep(.code-copy-btn--copied .icon-check) {
  display: block;
  color: var(--ui-color-success-500, #22c55e);
}

/* ─── File references ────────────────────────────────────────────────────── */

/**
 * Styles for `.chat-file-ref` elements emitted by the markdownFileRef plugin.
 * These are plain <code> or <span> tags that receive interactive styling and
 * a distinct visual treatment to signal "this is a clickable file path".
 *
 * Left ~75% of the element opens the file in the editor.
 * Right ~25% (cursor: pointer cue) triggers the preview overlay.
 */
.chat-markdown :deep(.chat-file-ref) {
  display: inline-flex;
  align-items: center;
  gap: 0.2em;
  padding: 0.1em 0.5em;
  border-radius: 4px;
  font-family: 'Space Mono', monospace;
  font-size: 0.85em;
  font-weight: 500;
  line-height: 1.5;
  cursor: pointer;
  background: color-mix(in oklab, var(--ui-primary) 10%, var(--ui-bg));
  color: var(--ui-primary);
  border: 1px solid color-mix(in oklab, var(--ui-primary) 22%, transparent);
  text-decoration: none;
  transition:
    background 0.12s,
    border-color 0.12s;
  vertical-align: middle;
  /* Override the generic code background */
  background-image: none;
}

.chat-markdown :deep(.chat-file-ref:hover) {
  background: color-mix(in oklab, var(--ui-primary) 18%, var(--ui-bg));
  border-color: color-mix(in oklab, var(--ui-primary) 40%, transparent);
}

.chat-markdown :deep(.chat-file-ref:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
</style>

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
