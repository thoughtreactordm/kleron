<template>
  <div
    ref="rootRef"
    class="chat-card group/card"
    :class="{ 'chat-card--error': result?.isError, '@container': cardSpec }"
    :style="{ '--tool-hue': hue }"
  >
    <div
      class="chat-card-header"
      :class="{ 'chat-card-header--clickable': hasBody }"
      :role="hasBody ? 'button' : undefined"
      :tabindex="hasBody ? 0 : undefined"
      :aria-expanded="cardSpec ? cardOpen : undefined"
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
            :key="String(running)"
            :name="toolIcon(toolUse.toolName)"
            class="size-3.5 text-(--tool-hue)"
            :class="{ 'motion-safe:animate-pulse': running }"
          />
        </span>
        <span
          v-if="cardSpec"
          class="min-w-0 flex-1 text-sm text-default"
          :class="cardOpen ? 'break-words' : 'truncate'"
        >
          <span
            v-if="cardAction"
            class="me-2 text-muted"
            >{{ cardAction }}</span><span :class="{ 'text-dimmed line-through': cardDeleted }">{{
            cardTitle
          }}</span>
        </span>
        <!-- Without a body the summary itself opens the file, so it takes focus and
             Enter/Space; with one, the header row is the control. -->
        <span
          v-else
          class="text-muted truncate"
          :class="[
            isShellCommand ? 'font-mono text-xs' : 'text-sm',
            { 'shrink-0': cardFailure?.title },
            { 'cursor-pointer hover:text-default transition-colors': opensFile }
          ]"
          :title="displaySummaryTitle"
          :role="opensFile ? 'button' : undefined"
          :tabindex="opensFile ? 0 : undefined"
          @click="onSummaryClick"
          @keydown.enter.stop.prevent="opensFile && openFile(toolUse.filePath!)"
          @keydown.space.stop.prevent="opensFile && openFile(toolUse.filePath!)"
        >
          {{ displaySummary }}
        </span>
        <span
          v-if="cardFailure?.title"
          class="min-w-0 truncate text-sm text-default"
        >
          {{ cardFailure.title }}
        </span>
        <span
          v-if="cardFailure && !expanded"
          class="min-w-0 truncate text-xs text-error"
          :title="cardFailure.reason"
        >
          {{ cardFailure.reason }}
        </span>
        <span
          v-if="toolUse.count && toolUse.count > 1"
          class="shrink-0 text-xs tabular-nums text-dimmed"
        >
          ×{{ toolUse.count }}
        </span>
        <!-- Result facts sit right-justified; takes no room once the row overflows. -->
        <span
          v-if="!cardSpec"
          class="-ms-2 flex-1"
          aria-hidden="true"
        />
        <template
          v-for="(fact, i) in facts"
          :key="i"
        >
          <span
            v-if="
              fact.kind === 'text' &&
              !fact.mono &&
              i > 0 &&
              facts[i - 1]?.kind === 'text' &&
              !facts[i - 1]?.mono
            "
            class="shrink-0 text-xs text-dimmed"
            aria-hidden="true"
          >
            ·
          </span>
          <UBadge
            v-if="fact.kind === 'badge'"
            :label="fact.label || undefined"
            :icon="fact.icon"
            :color="fact.color ?? 'neutral'"
            size="sm"
            variant="subtle"
            class="shrink-0 self-center tabular-nums"
          />
          <span
            v-else-if="fact.mono"
            class="shrink-0 font-mono text-xs tabular-nums"
            :class="
              fact.color === 'success'
                ? 'text-success'
                : fact.color === 'error'
                  ? 'text-error'
                  : 'text-muted'
            "
            :title="fact.title"
          >
            {{ fact.label }}
          </span>
          <!-- Trailing detail (card title, model, status) gives way first. -->
          <span
            v-else
            class="min-w-0 shrink-[4] truncate text-xs tabular-nums text-muted"
            :title="fact.title"
          >
            {{ fact.label }}
          </span>
        </template>
      </div>
      <div
        v-if="hasTrailing"
        class="flex items-center gap-1.5 shrink-0"
      >
        <template v-if="cardSpec && !cardOpen">
          <!-- Plain text: a button here would catch clicks meant to open the row. -->
          <span
            v-if="cardFailedChecks"
            class="inline-flex shrink-0 items-center gap-1 px-1 text-xs text-error"
          >
            <UIcon
              name="i-tabler-circle-x"
              class="size-3.5 shrink-0"
            />
            {{ cardFailedChecks }} failed
          </span>
          <KleronCardColumns
            v-if="!cardDeleted"
            :columns="cardColumns"
            compact
            class="px-1 text-xs text-muted"
          />
        </template>
        <UBadge
          v-if="cardSpec && cardDeleted"
          label="Deleted"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0"
        />
        <button
          v-else-if="cardId && !cardDeleted && (bodyOpen || !(cardSpec || cardFailure))"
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
        <span
          v-if="durationLabel"
          class="text-xs tabular-nums text-dimmed"
        >
          {{ durationLabel }}
        </span>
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
          v-else-if="statusBadge"
          :label="statusBadge.label"
          :icon="statusBadge.icon"
          :color="statusBadge.color"
          variant="subtle"
          size="sm"
          class="shrink-0 tabular-nums"
        />
        <UIcon
          v-else-if="showSuccessIcon"
          name="i-tabler-check"
          class="size-3.5 shrink-0 text-success"
          aria-label="Succeeded"
        />
        <!-- Hover-only action collapses to 0px at rest so it never steals width from the title. -->
        <span
          v-if="spinOffShown"
          class="inline-flex h-5 w-0 shrink-0 items-center overflow-hidden opacity-0 transition-[width,opacity] group-hover/card:w-5 group-hover/card:overflow-visible group-hover/card:opacity-100 focus-within:w-5 focus-within:overflow-visible focus-within:opacity-100"
        >
          <IconButton
            label="Spin off side chat"
            icon="i-tabler-layout-board-split"
            size="xs"
            variant="ghost"
            :color="result?.isError ? 'error' : 'neutral'"
            @click.stop="spinOffResult"
          />
        </span>
        <UIcon
          v-if="toolUse.filePath && !hasBody"
          name="i-tabler-external-link"
          class="size-3 shrink-0 text-muted opacity-50"
        />
        <UButton
          v-if="hasBody && widget && !cardSpec"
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
          :label="bodyOpen ? 'Collapse result' : 'Expand result'"
          :tooltip="false"
          :aria-expanded="bodyOpen"
          :icon="bodyOpen ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click.stop="toggleExpanded"
        />
      </div>
    </div>

    <!-- Rich result: stays visible when collapsed, except on a card row. The body is then the
         raw result. -->
    <div
      v-if="widget && (!cardSpec || cardOpen)"
      class="flex items-end gap-2 border-t border-muted p-1.5"
    >
      <div class="min-w-0 flex-1">
        <KleronToolWidget :spec="widget" />
      </div>
      <UButton
        v-if="cardSpec"
        label="Raw"
        icon="i-tabler-braces"
        size="xs"
        :variant="expanded ? 'soft' : 'ghost'"
        color="neutral"
        :aria-pressed="expanded"
        @click="toggleRaw"
      />
    </div>

    <div
      v-if="hasBody && expanded && (!cardSpec || cardOpen)"
      class="chat-card-body"
    >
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
import { chatFileRoots } from '@renderer/composables/chatFileRoots'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'
import type { ChatToolAutoExpandMode } from '@shared/settings/schema'
import {
  kleronOp,
  toolCategory,
  toolIcon,
  toolHue,
  toolCardId,
  toolDocRef
} from '@renderer/utils/toolPartUi'
import { toolFacts } from '@renderer/utils/toolFacts'
import { parseToolResult } from '@renderer/utils/toolResultBlocks'
import { extractExitCode, isBackgroundPendingResult } from '@renderer/utils/toolResultAttribution'
import { resolveKleronWidget } from '@renderer/utils/kleronToolWidget'
import { formatMs } from '@renderer/components/agents/runFormat'
import { TOOL_RESULT_MAX_CHARS } from '@shared/streamEvents'
import { formatElapsedTimer } from '@shared/chat/liveActivity'
import { formatShellSummary, stripShellPrefix, unwrapShellCommand } from '@shared/chat/shellCommand'
import { useSharedNow } from '@renderer/composables/useSubagentStatus'
import ToolResultBody from './ToolResultBody.vue'
import { auxOpenListeners } from '@renderer/utils/auxOpen'
import KleronToolWidget from './kleron/KleronToolWidget.vue'
import KleronCardColumns from './kleron/KleronCardColumns.vue'
import { useKleronCard } from '@renderer/composables/useKleronCard'

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }> & { count?: number }
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

const props = defineProps<{
  toolUse: ToolUsePart
  result?: ToolResultPart
  /** Prefer expanded while the parent message is still streaming and no result yet. */
  streaming?: boolean
  /** Keep the body open after the turn finishes (spacious density). */
  keepExpanded?: boolean
}>()

const { openChatFile } = useFileOpen()
const wikiPanel = useWikiPanel()
const wikiIndex = useWikiIndex()
const kanbanSidePanel = useKanbanSidePanel()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()

const autoExpandMode = computed(
  () => (settingsStore.get('chat.tools.autoExpandMode') as ChatToolAutoExpandMode) ?? 'active-only'
)

const category = computed(() => toolCategory(props.toolUse.toolName))

/** Category hue; an error result overrides it so failures read at a glance. */
const hue = computed(() =>
  props.result?.isError ? 'var(--ui-error)' : toolHue(props.toolUse.toolName)
)

/** Clean one-line shell header: prefers description, else unwraps shell wrappers (including legacy rows). */
const shellHeader = computed<{ text: string; title?: string; isCommand: boolean } | null>(() => {
  if (category.value !== 'exec') return null
  const input = props.toolUse.toolInput
  const desc = typeof input?.description === 'string' ? input.description.trim() : ''
  const rawCmd = typeof input?.command === 'string' ? input.command.trim() : ''
  if (desc) {
    const unwrapped = rawCmd ? unwrapShellCommand(rawCmd) : undefined
    return { text: formatShellSummary(rawCmd, desc, 120), title: unwrapped, isCommand: false }
  }
  if (rawCmd) {
    const unwrapped = unwrapShellCommand(rawCmd)
    return { text: formatShellSummary(rawCmd, undefined, 120), title: unwrapped, isCommand: true }
  }
  const cleaned = stripShellPrefix(props.toolUse.summary)
  return {
    text: cleaned || props.toolUse.summary,
    title: cleaned && cleaned !== props.toolUse.summary ? cleaned : undefined,
    isCommand: true
  }
})

const displaySummary = computed(() => shellHeader.value?.text ?? props.toolUse.summary)
const displaySummaryTitle = computed(() => shellHeader.value?.title)
const isShellCommand = computed(() => shellHeader.value?.isCommand ?? false)

/** Text facts lead and badges trail, so the status indicator lands rightmost. */
const isPendingBackground = computed(() => isBackgroundPendingResult(props.result))
const resultExitCode = computed(() => extractExitCode(props.result))

const facts = computed(() => {
  if (isPendingBackground.value || cardSpec.value) return []
  const all = toolFacts(props.toolUse, props.result, chatStore.modelLabel)
  return [...all.filter((f) => f.kind === 'text'), ...all.filter((f) => f.kind === 'badge')]
})

/** Still waiting on its result while the turn streams or backgrounded. */
const running = computed(() => (!!props.streaming && !props.result) || isPendingBackground.value)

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

/** A closed card row has no hidden buttons: they would catch clicks meant to open it. */
const spinOffShown = computed(() => spinOffAvailable.value && (!cardSpec.value || cardOpen.value))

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

const hasErrorFact = computed(() => facts.value.some((f) => f.color === 'error'))
const isDelegateAwait = computed(() => kleronOp(props.toolUse.toolName) === 'delegate_await')

/** Muted duration outside the status badge; sub-second runs stay quiet (no `0:00` noise). */
const durationLabel = computed<string | null>(() => {
  if (cardSpec.value || running.value || !props.result || isPendingBackground.value) return null
  // `delegate_await` already carries the delegate's own duration in `facts`.
  if (isDelegateAwait.value && facts.value.length > 0) return null
  const ms = props.result.durationMs
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 1000) return null
  return formatMs(ms)
})

/** Single status badge reserved for failures or non-zero exits; resting successes stay unboxed. */
const statusBadge = computed<{
  label: string
  color: 'error' | 'neutral'
  icon: string
} | null>(() => {
  if (running.value || !props.result || isPendingBackground.value) return null
  if (props.result.isError) {
    if (hasErrorFact.value) return null
    return {
      label: resultExitCode.value !== undefined ? `exit ${resultExitCode.value}` : 'Failed',
      color: 'error',
      icon: 'i-tabler-x'
    }
  }
  if (resultExitCode.value !== undefined && resultExitCode.value !== 0) {
    return {
      label: `exit ${resultExitCode.value}`,
      color: 'neutral',
      icon: 'i-tabler-alert-triangle'
    }
  }
  return null
})

/** Quiet unboxed check for completed shell, background, and delegate-await calls. */
const showSuccessIcon = computed(
  () =>
    !cardSpec.value &&
    !running.value &&
    !!props.result &&
    !isPendingBackground.value &&
    !props.result.isError &&
    !statusBadge.value &&
    !hasErrorFact.value &&
    (category.value === 'exec' ||
      !!props.result.taskId ||
      props.result.durationMs !== undefined ||
      isDelegateAwait.value)
)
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
const cardSpec = computed(() => (widget.value?.kind === 'card' ? widget.value : null))
const cardId = computed(
  () => cardSpec.value?.taskId ?? toolCardId(props.toolUse.toolName, props.toolUse.toolInput)
)
const {
  live: liveCard,
  title: cardTitle,
  deleted: cardDeleted,
  columns: cardColumns,
  failedChecks: cardFailedChecks
} = useKleronCard(
  () => cardSpec.value ?? (cardId.value ? { kind: 'card', taskId: cardId.value } : null)
)
const cardFailure = computed(() => {
  const { result, toolUse } = props
  if (!result?.isError || !kleronOp(toolUse.toolName)?.startsWith('kanban_')) return null
  return { title: liveCard.value?.title, reason: result.content.trim().split('\n', 1)[0] }
})
/** What was done to the card. A move needs no words, since its columns show it. */
const cardAction = computed(() =>
  cardSpec.value?.from ? '' : props.toolUse.summary.split(':')[0].trim()
)

const hasBody = computed(() => !!props.result?.content)
const opensFile = computed(() => !!props.toolUse.filePath && !hasBody.value)

/**
 * Governed by `chat.tools.autoExpandMode`: 'always' (or keepExpanded) keeps the body open, 'never'
 * keeps it closed, 'active-only' (default) opens while running and collapses on result. A manual
 * toggle sticks for the stream. A widget's raw-result body stays shut until asked.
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
    if (userManualState.value === 'collapsed') {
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
    if (mode === 'never') {
      expanded.value = false
      return
    }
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

/** A card row's own open state; `expanded` is then only its raw result. */
const cardToggled = ref<boolean | null>(null)
const cardOpen = computed(
  () => cardToggled.value ?? (!!props.keepExpanded || autoExpandMode.value === 'always')
)
const bodyOpen = computed(() => (cardSpec.value ? cardOpen.value : expanded.value))

const rootRef = ref<HTMLElement | null>(null)

/**
 * On expand, scroll the card into view with `block: 'nearest'`, which does nothing when it is
 * already visible; collapse never scrolls. A bottom-pinned chat is re-pinned by Chat.vue's
 * ResizeObserver, so mid-stream expands still follow.
 */
function toggleExpanded(): void {
  if (!hasBody.value) return
  if (!cardSpec.value) return toggleRaw()
  cardToggled.value = !cardOpen.value
  if (cardOpen.value) scrollIntoReach()
}

function toggleRaw(): void {
  expanded.value = !expanded.value
  userManualState.value = expanded.value ? 'expanded' : 'collapsed'
  if (expanded.value) scrollIntoReach()
}

function scrollIntoReach(): void {
  void nextTick(() => rootRef.value?.scrollIntoView({ block: 'nearest' }))
}

const docRef = computed(() => toolDocRef(props.toolUse.toolName, props.toolUse.toolInput))
const hasTrailing = computed(
  () =>
    (!!cardId.value && !cardDeleted.value) ||
    (!!docRef.value && widget.value?.kind !== 'doc') ||
    !!durationLabel.value ||
    running.value ||
    !!statusBadge.value ||
    showSuccessIcon.value ||
    spinOffShown.value ||
    (!!props.toolUse.filePath && !hasBody.value) ||
    hasBody.value
)

function openFile(filePath: string): void {
  void openChatFile(filePath, { roots: chatFileRoots() })
}

function onSummaryClick(event: MouseEvent): void {
  if (!opensFile.value) return
  event.stopPropagation()
  openFile(props.toolUse.filePath!)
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
