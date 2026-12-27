<template>
  <div
    ref="rootRef"
    class="chat-card group/card"
    :class="{ 'chat-card--error': result?.isError }"
    :style="{ '--tool-hue': hue }"
  >
    <div
      class="chat-card-header"
      :class="{ 'chat-card-header--clickable': hasBody }"
      :role="hasBody ? 'button' : undefined"
      :tabindex="hasBody ? 0 : undefined"
      @click="toggleExpanded"
      @keydown.enter.prevent="toggleExpanded"
      @keydown.space.prevent="toggleExpanded"
    >
      <!-- Baseline row so the summary and the smaller mono detail share a text
           line; the chip and badges centre themselves. -->
      <div class="flex flex-1 items-baseline gap-2 min-w-0">
        <span
          class="chat-card-chip inline-flex size-5 shrink-0 items-center justify-center self-center rounded-sm"
          aria-hidden="true"
        >
          <UIcon
            :name="toolIcon(toolUse.toolName)"
            class="size-3.5 text-(--tool-hue)"
            :class="{ 'motion-safe:animate-pulse': running }"
          />
        </span>
        <!-- Without a body the summary itself opens the file, so it takes focus and
             Enter/Space; with one, the header row is the control. -->
        <span
          class="text-sm text-muted truncate"
          :class="{ 'cursor-pointer hover:text-default transition-colors': opensFile }"
          :role="opensFile ? 'button' : undefined"
          :tabindex="opensFile ? 0 : undefined"
          @click.stop="toolUse.filePath && openFile(toolUse.filePath)"
          @keydown.enter.stop.prevent="opensFile && openFile(toolUse.filePath!)"
          @keydown.space.stop.prevent="opensFile && openFile(toolUse.filePath!)"
        >
          {{ toolUse.summary }}
        </span>
        <UBadge
          v-if="toolUse.count && toolUse.count > 1"
          :label="`×${toolUse.count}`"
          size="sm"
          variant="subtle"
          color="neutral"
          class="ml-0.5 shrink-0 self-center tabular-nums"
        />
        <!-- Result facts sit right-justified; takes no room once the row overflows. -->
        <span
          class="-ms-2 flex-1"
          aria-hidden="true"
        />
        <!-- Hover-only action leads the trailing cluster so its hidden slot merges
             into the spacer; h-5 keeps the baseline row's height at 20px. -->
        <span
          v-if="spinOffAvailable"
          class="inline-flex h-5 shrink-0 self-center items-center"
        >
          <IconButton
            label="Spin off side chat"
            icon="i-tabler-layout-board-split"
            size="xs"
            variant="ghost"
            :color="result?.isError ? 'error' : 'neutral'"
            class="opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100"
            @click.stop="spinOffResult"
          />
        </span>
        <template
          v-for="(fact, i) in facts"
          :key="i"
        >
          <UBadge
            v-if="fact.kind === 'badge'"
            :label="fact.label || undefined"
            :icon="fact.icon"
            :color="fact.color ?? 'neutral'"
            size="sm"
            variant="subtle"
            class="shrink-0 self-center tabular-nums"
          />
          <!-- Trailing detail (last output line, card title) gives way first. -->
          <span
            v-else
            class="min-w-0 shrink-[4] truncate text-xs text-muted"
            :title="fact.title"
          >
            {{ fact.label }}
          </span>
        </template>
      </div>
      <div
        v-if="hasTrailing"
        class="flex items-center gap-1 shrink-0"
      >
        <button
          v-if="cardId"
          class="inline-flex items-center gap-1 text-xs text-secondary hover:text-highlighted transition-colors px-1"
          v-bind="auxOpenListeners(() => layoutStore.openKanbanCardPanel(cardId!))"
          @click.stop="openCard(cardId)"
        >
          <UIcon
            name="i-tabler-external-link"
            class="size-3"
          />
          Open card
        </button>
        <!-- The doc widget carries its own Open. -->
        <button
          v-if="docRef && widget?.kind !== 'doc'"
          class="inline-flex items-center gap-1 text-xs text-secondary hover:text-highlighted transition-colors px-1"
          @click.stop="openDoc(docRef)"
        >
          <UIcon
            name="i-tabler-external-link"
            class="size-3"
          />
          Open doc
        </button>
        <UBadge
          v-if="running"
          :label="runningBadgeLabel"
          icon="i-tabler-loader-2"
          color="primary"
          variant="subtle"
          size="sm"
          :ui="{ leadingIcon: 'animate-spin motion-reduce:animate-none' }"
          class="shrink-0 tabular-nums"
        />
        <UBadge
          v-else-if="terminalBadge"
          :label="terminalBadge.label"
          :icon="terminalBadge.icon"
          :color="terminalBadge.color"
          variant="subtle"
          size="sm"
          class="shrink-0 tabular-nums"
        />
        <UBadge
          v-else-if="showErrorBadge"
          label="Error"
          size="sm"
          variant="subtle"
          color="error"
          class="shrink-0"
        />
        <UIcon
          v-if="toolUse.filePath && !hasBody"
          name="i-tabler-external-link"
          class="size-3 shrink-0 text-muted opacity-50"
        />
        <UButton
          v-if="hasBody && widget"
          label="Raw"
          icon="i-tabler-braces"
          size="xs"
          :variant="expanded ? 'soft' : 'ghost'"
          color="neutral"
          :aria-pressed="expanded"
          @click.stop="toggleExpanded"
        />
        <IconButton
          v-else-if="hasBody"
          :label="expanded ? 'Collapse result' : 'Expand result'"
          :tooltip="false"
          :aria-expanded="expanded"
          :icon="expanded ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click.stop="toggleExpanded"
        />
      </div>
    </div>

    <!-- Rich result: stays visible when collapsed; the body is then the raw result. -->
    <div
      v-if="widget"
      class="border-t border-muted p-1.5"
    >
      <KleronToolWidget :spec="widget" />
    </div>

    <div
      v-if="hasBody && expanded"
      class="chat-card-body"
    >
      <div
        v-for="(t, i) in thinking"
        :key="'t-' + i"
        class="chat-card-section"
      >
        <div class="chat-card-section-label">
          <span
            class="chat-card-section-icon"
            aria-hidden="true"
          >
            <UIcon name="i-tabler-brain" />
          </span>
          <span class="chat-card-section-text">Thinking</span>
        </div>
        <pre class="chat-card-pre">{{ t.text }}</pre>
      </div>

      <div
        v-if="result?.content"
        class="chat-card-section"
        :class="{ 'chat-card-section--error': result.isError }"
      >
        <div class="chat-card-section-label">
          <span
            class="chat-card-section-icon"
            aria-hidden="true"
          >
            <UIcon :name="result.isError ? 'i-tabler-circle-x' : 'i-tabler-circle-check'" />
          </span>
          <span class="chat-card-section-text">{{
            result.isError ? 'Error' : widget ? 'Raw' : 'Result'
          }}</span>
        </div>
        <ToolResultBody
          :blocks="resultBlocks"
          :is-error="result.isError"
          :exit-code="resultExitCode"
        />
        <p
          v-if="result.truncated"
          class="mt-1.5 text-xs text-dimmed"
        >
          Clipped at {{ TOOL_RESULT_MAX_CHARS.toLocaleString() }} characters
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, ref, watch, nextTick } from 'vue'
import type { ChatMessagePart } from '../../types'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useChatFileRoots } from '@renderer/composables/chatFileRoots'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'
import type { ChatToolAutoExpandMode } from '@shared/settings/schema'
import { toolIcon, toolHue, toolCardId, toolDocRef } from '@renderer/utils/toolPartUi'
import { toolFacts } from '@renderer/utils/toolFacts'
import { parseToolResult } from '@renderer/utils/toolResultBlocks'
import { extractExitCode, isBackgroundPendingResult } from '@renderer/utils/toolResultAttribution'
import { resolveKleronWidget } from '@renderer/utils/kleronToolWidget'
import { TOOL_RESULT_MAX_CHARS } from '@shared/streamEvents'
import { formatElapsedTimer } from '@shared/chat/liveActivity'
import { useSharedNow } from '@renderer/composables/useSubagentStatus'
import ToolResultBody from './ToolResultBody.vue'
import { auxOpenListeners } from '@renderer/utils/auxOpen'
import KleronToolWidget from './kleron/KleronToolWidget.vue'

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }> & { count?: number }
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>
type ThinkingPart = Extract<ChatMessagePart, { type: 'thinking' }>

const props = defineProps<{
  toolUse: ToolUsePart
  result?: ToolResultPart
  thinking?: ThinkingPart[]
  /** Prefer expanded while the parent message is still streaming and no result yet. */
  streaming?: boolean
  /** Keep the body open after the turn finishes (spacious density). */
  keepExpanded?: boolean
}>()

const { openChatFile } = useFileOpen()
const fileRoots = useChatFileRoots()
const wikiPanel = useWikiPanel()
const wikiIndex = useWikiIndex()
const kanbanSidePanel = useKanbanSidePanel()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()

const autoExpandMode = computed(
  () => (settingsStore.get('chat.tools.autoExpandMode') as ChatToolAutoExpandMode) ?? 'active-only'
)

const thinking = computed(() => props.thinking ?? [])

/** Category hue; an error result overrides it so failures read at a glance. */
const hue = computed(() =>
  props.result?.isError ? 'var(--ui-error)' : toolHue(props.toolUse.toolName)
)
/** Text facts lead and badges trail, so the status icon lands rightmost. */
const isPendingBackground = computed(() => isBackgroundPendingResult(props.result))
const resultExitCode = computed(() => extractExitCode(props.result))

const facts = computed(() => {
  if (isPendingBackground.value) return []
  const all = toolFacts(props.toolUse, props.result, chatStore.modelLabel)
  return [...all.filter((f) => f.kind === 'text'), ...all.filter((f) => f.kind === 'badge')]
})

/** Still waiting on its result while the turn streams or backgrounded. */
const running = computed(() => (!!props.streaming && !props.result) || isPendingBackground.value)

// ── Spin-off (WS65-3) ────────────────────────────────────────────────────────
const { conversationId, messageId } = useChatConversation()
const { canSpinOff, spinOff } = useChatSpinOff()
const spinOffAllowed = canSpinOff(conversationId)
const spinOffAvailable = computed(
  () =>
    spinOffAllowed.value &&
    !!messageId.value &&
    !running.value &&
    typeof props.result?.content === 'string' &&
    props.result.content.trim() !== ''
)

/** Spin off a side chat seeded with this call and its result (or error). */
function spinOffResult(): void {
  const result = props.result
  if (!conversationId.value || !messageId.value || typeof result?.content !== 'string') return
  void spinOff({
    conversationId: conversationId.value,
    messageId: messageId.value,
    kind: result.isError ? 'error' : 'tool-result',
    label: props.toolUse.toolName,
    text: `${props.toolUse.toolName}: ${props.toolUse.summary}\n\n${result.content}`
  })
}

/** Explicit terminal badge when a backgrounded tool call reconciles to Done or Failed. */
const terminalBadge = computed<{
  label: string
  color: 'success' | 'error'
  icon: string
} | null>(() => {
  if (!props.result || isPendingBackground.value) return null
  if (!props.result.taskId && props.result.durationMs === undefined) return null
  const duration =
    typeof props.result.durationMs === 'number' && props.result.durationMs >= 0
      ? formatElapsedTimer(props.result.durationMs)
      : undefined
  if (props.result.isError) {
    const status =
      resultExitCode.value !== undefined ? `Failed · exit ${resultExitCode.value}` : 'Failed'
    return {
      label: [status, duration].filter(Boolean).join(' · '),
      color: 'error',
      icon: 'i-tabler-circle-x'
    }
  }
  return {
    label: ['Done', duration].filter(Boolean).join(' · '),
    color: 'success',
    icon: 'i-tabler-circle-check'
  }
})
const runningStartedAt = ref(Date.now())
const now = useSharedNow()
watch(
  running,
  (isRunning, wasRunning) => {
    if (isRunning && !wasRunning) runningStartedAt.value = Date.now()
  },
  { immediate: true }
)
const runningBadgeLabel = computed(
  () => `Running · ${formatElapsedTimer(now.value - runningStartedAt.value)}`
)
/** Parsed lazily — only evaluated once the body is expanded and rendered. */
const resultBlocks = computed(() =>
  props.result
    ? parseToolResult(props.result.content, {
        toolName: props.toolUse.toolName,
        toolInput: props.toolUse.toolInput,
        truncated: props.result.truncated
      })
    : []
)
/** Rich Kleron result; errors never get one. */
const widget = computed(() =>
  props.result && !props.result.isError
    ? resolveKleronWidget(
        props.toolUse.toolName,
        props.toolUse.toolInput,
        props.result.content,
        props.result.truncated
      )
    : null
)
const hasBody = computed(
  () => thinking.value.length > 0 || !!(props.result?.content && props.result.content.length > 0)
)
const opensFile = computed(() => !!props.toolUse.filePath && !hasBody.value)

/**
 * Governed by `chat.tools.autoExpandMode`:
 * - 'always' (or keepExpanded): keep body open.
 * - 'never': keep body collapsed by default; user can still manually toggle.
 * - 'active-only' (default): open while this card is actively running (no result yet),
 *   auto-collapsing the moment its result arrives so the chat stream stays compact.
 * A manual user toggle (`userManualState`) is sticky for the rest of the stream.
 * With a widget the body is only the raw result, so it stays shut until asked.
 */
const expanded = ref(false)
const userManualState = ref<'expanded' | 'collapsed' | null>(null)

watch(
  () =>
    [
      props.streaming,
      props.keepExpanded,
      hasBody.value,
      !!props.result,
      autoExpandMode.value,
      !!widget.value
    ] as const,
  ([streaming, keepExpanded, body, hasResult, mode, hasWidget]) => {
    if (!body) {
      expanded.value = false
      return
    }
    if (hasWidget && userManualState.value !== 'expanded') {
      expanded.value = false
      return
    }
    if (keepExpanded || mode === 'always') {
      expanded.value = true
      return
    }
    if (userManualState.value === 'expanded') {
      expanded.value = true
      return
    }
    if (userManualState.value === 'collapsed' || mode === 'never') {
      expanded.value = false
      return
    }
    // 'active-only' (default):
    // Expand while streaming and waiting for result; auto-collapse once finished.
    if (streaming && !hasResult) {
      expanded.value = true
      return
    }
    if (hasResult) {
      expanded.value = false
    }
  },
  { immediate: true }
)

const rootRef = ref<HTMLElement | null>(null)

/**
 * Toggle the body from a user gesture (header/chevron). On expand, pull the
 * newly revealed content into view so a card expanded up-thread doesn't leave
 * the reader looking at the wrong place. `block: 'nearest'` is a no-op when the
 * card is already visible, so a card near the bottom or fully on-screen never
 * yanks — and collapse never scrolls at all. When the chat is pinned to the
 * bottom, Chat.vue's ResizeObserver re-pins after us, so mid-stream expands
 * still follow the stream.
 */
function toggleExpanded(): void {
  if (!hasBody.value) return
  expanded.value = !expanded.value
  userManualState.value = expanded.value ? 'expanded' : 'collapsed'
  if (expanded.value) {
    nextTick(() => rootRef.value?.scrollIntoView({ block: 'nearest' }))
  }
}

const cardId = computed(() => toolCardId(props.toolUse.toolName, props.toolUse.toolInput))
const docRef = computed(() => toolDocRef(props.toolUse.toolName, props.toolUse.toolInput))
const showErrorBadge = computed(
  () =>
    !running.value &&
    !terminalBadge.value &&
    !!props.result?.isError &&
    !facts.value.some((f) => f.color === 'error')
)
const hasTrailing = computed(
  () =>
    !!cardId.value ||
    (!!docRef.value && widget.value?.kind !== 'doc') ||
    running.value ||
    !!terminalBadge.value ||
    showErrorBadge.value ||
    (!!props.toolUse.filePath && !hasBody.value) ||
    hasBody.value
)

function openFile(filePath: string): void {
  void openChatFile(filePath, { roots: fileRoots() })
}

function openCard(taskId: string): void {
  layoutStore.ensurePanel('kanban')
  kanbanSidePanel.openCard(taskId)
}

function openDoc(nameOrPath: string): void {
  const entry = wikiIndex.entryFor(nameOrPath)
  if (entry) {
    wikiPanel.openWiki(wikiIndex.pathForEntry(entry))
  } else {
    wikiPanel.openWiki(nameOrPath)
  }
}
</script>
