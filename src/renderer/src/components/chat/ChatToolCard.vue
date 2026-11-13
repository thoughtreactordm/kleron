<template>
  <div
    ref="rootRef"
    class="chat-card"
    :class="{ 'tool-card--error': result?.isError }"
    :style="{ '--tool-hue': hue }"
  >
    <div
      class="chat-card-header tool-card-header"
      :class="{ 'tool-card-header--clickable': hasBody }"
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
        <span
          class="text-sm text-muted truncate"
          :class="{
            'cursor-pointer hover:text-default transition-colors': !!toolUse.filePath && !hasBody
          }"
          @click.stop="toolUse.filePath && openFile(toolUse.filePath)"
        >
          {{ toolUse.summary }}
        </span>
        <UBadge
          v-if="toolUse.count && toolUse.count > 1"
          :label="`×${toolUse.count}`"
          size="sm"
          variant="subtle"
          color="neutral"
          class="ml-0.5 shrink-0 self-center font-mono"
        />
        <!-- Result facts sit right-justified; takes no room once the row overflows. -->
        <span
          class="-ms-2 flex-1"
          aria-hidden="true"
        />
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
            class="shrink-0 self-center font-mono"
          />
          <!-- Trailing detail (last output line, card title) gives way first. -->
          <span
            v-else
            class="min-w-0 shrink-[4] truncate font-mono text-xs text-dimmed"
            :title="fact.title"
          >
            {{ fact.label }}
          </span>
        </template>
        <UBadge
          v-if="result?.isError && !facts.some((f) => f.color === 'error')"
          label="Error"
          size="sm"
          variant="subtle"
          color="error"
          class="shrink-0 self-center"
        />
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          v-if="cardId"
          class="inline-flex items-center gap-1 text-xs text-secondary hover:text-secondary/80 transition-colors px-1"
          @click.stop="openCard(cardId)"
        >
          <UIcon
            name="i-lucide-external-link"
            class="size-3"
          />
          Open card
        </button>
        <!-- The doc widget carries its own Open. -->
        <button
          v-if="docRef && widget?.kind !== 'doc'"
          class="inline-flex items-center gap-1 text-xs text-secondary hover:text-secondary/80 transition-colors px-1"
          @click.stop="openDoc(docRef)"
        >
          <UIcon
            name="i-lucide-external-link"
            class="size-3"
          />
          Open doc
        </button>
        <UIcon
          v-if="toolUse.filePath && !hasBody"
          name="i-lucide-external-link"
          class="size-3 shrink-0 text-muted opacity-50"
        />
        <UButton
          v-if="hasBody && widget"
          label="Raw"
          icon="i-lucide-braces"
          size="xs"
          :variant="expanded ? 'soft' : 'ghost'"
          color="neutral"
          :aria-pressed="expanded"
          @click.stop="toggleExpanded"
        />
        <UButton
          v-else-if="hasBody"
          :icon="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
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
      class="tool-card-body"
    >
      <div
        v-for="(t, i) in thinking"
        :key="'t-' + i"
        class="tool-card-section"
      >
        <div class="tool-card-section-label">
          <span
            class="tool-card-section-icon"
            aria-hidden="true"
          >
            <UIcon name="i-lucide-brain" />
          </span>
          <span class="tool-card-section-text">Thinking</span>
        </div>
        <pre class="tool-card-pre">{{ t.text }}</pre>
      </div>

      <div
        v-if="result?.content"
        class="tool-card-section"
        :class="{ 'tool-card-section--error': result.isError }"
      >
        <div class="tool-card-section-label">
          <span
            class="tool-card-section-icon"
            aria-hidden="true"
          >
            <UIcon :name="result.isError ? 'i-lucide-x-circle' : 'i-lucide-check-circle'" />
          </span>
          <span class="tool-card-section-text">{{
            result.isError ? 'Error' : widget ? 'Raw' : 'Result'
          }}</span>
        </div>
        <ToolResultBody :blocks="resultBlocks" />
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
import type { ChatToolAutoExpandMode } from '@shared/settings/schema'
import { toolIcon, toolHue, toolCardId, toolDocRef } from '@renderer/utils/toolPartUi'
import { toolFacts } from '@renderer/utils/toolFacts'
import { parseToolResult } from '@renderer/utils/toolResultBlocks'
import { resolveKleronWidget } from '@renderer/utils/kleronToolWidget'
import { TOOL_RESULT_MAX_CHARS } from '@shared/streamEvents'
import ToolResultBody from './ToolResultBody.vue'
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
const facts = computed(() => {
  const all = toolFacts(props.toolUse, props.result, chatStore.modelLabel)
  return [...all.filter((f) => f.kind === 'text'), ...all.filter((f) => f.kind === 'badge')]
})

/** Still waiting on its result while the turn streams. */
const running = computed(() => !!props.streaming && !props.result)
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

<style scoped>
.tool-card--error {
  --tool-card-bg: color-mix(
    in oklab,
    var(--ui-bg-elevated) 35%,
    color-mix(in oklab, var(--ui-error) 6%, var(--ui-bg))
  );
  --tool-card-border: color-mix(in oklab, var(--ui-border) 70%, var(--ui-error));
}

.tool-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.25rem 0.55rem 0.25rem 0.3rem;
}

.tool-card-header--clickable {
  cursor: pointer;
}

.tool-card-header--clickable:hover {
  background-color: color-mix(in oklab, var(--tool-card-bg) 90%, var(--tool-hue));
}

.tool-card-body {
  border-top: 1px solid color-mix(in oklab, var(--ui-border-muted) 90%, var(--tool-hue));
}

.tool-card-section {
  padding: 0.35rem 0.55rem 0.45rem;
}

.tool-card-section + .tool-card-section {
  border-top: 1px solid var(--ui-border-muted);
}

.tool-card-section--error .tool-card-section-label {
  color: var(--ui-error);
}

.tool-card-section-label {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  margin-bottom: 0.25rem;
  color: color-mix(in oklab, var(--ui-text-muted) 70%, var(--tool-hue));
}

/*
 * Iconify ships as a sized host span (mask/bg), not a reliable <svg> child.
 * Pin both columns to the same 14px row so icon + label share one midline.
 */
.tool-card-section-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  line-height: 0;
}

.tool-card-section-icon :deep(*) {
  display: block !important;
  width: 14px !important;
  height: 14px !important;
  font-size: 14px !important;
  line-height: 0 !important;
}

.tool-card-section-text {
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 14px;
  letter-spacing: 0.01em;
}

.tool-card-pre {
  margin: 0;
  max-height: 8rem;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: 'Space Mono', 'Fira Code', 'Cascadia Code', monospace;
  font-size: 0.75rem;
  line-height: 1.45;
  color: var(--ui-text-muted);
}
</style>
