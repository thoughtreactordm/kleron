<template>
  <UCollapsible
    v-model:open="isOpen"
    class="group w-full"
  >
    <UButton
      color="neutral"
      variant="outline"
      block
      class="justify-between gap-2 px-3 py-2 text-left"
    >
      <div class="flex min-w-0 items-center gap-2">
        <UIcon
          name="i-lucide-bot"
          class="size-4 shrink-0 text-primary"
        />
        <span class="type-item-title truncate text-highlighted">{{ headerTitle }}</span>
        <UBadge
          v-if="role"
          :label="role"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0"
        />
        <UBadge
          v-if="model"
          :label="model"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0 font-mono"
        />
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span
          v-if="durationLabel"
          class="text-xs tabular-nums text-muted"
          >{{ durationLabel }}</span
        >
        <UBadge
          :label="statusLabel"
          :color="statusColor"
          size="sm"
          variant="subtle"
          :leading-icon="status === 'running' ? 'i-lucide-loader-circle' : undefined"
          :ui="status === 'running' ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3.5 text-muted transition-transform group-data-[state=open]:rotate-90"
        />
      </div>
    </UButton>

    <template #content>
      <div class="flex flex-col gap-3 border-t border-default px-3 py-2.5">
        <!-- Prompt -->
        <div>
          <div class="mb-1 flex items-center justify-between">
            <span class="text-xs font-medium uppercase tracking-wide text-muted">Prompt</span>
            <UButton
              v-if="prompt"
              :icon="isCopied ? 'i-lucide-check' : 'i-lucide-copy'"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="copyPrompt"
            />
          </div>
          <template v-if="prompt">
            <pre
              class="overflow-auto whitespace-pre-wrap break-words rounded-md bg-elevated p-2 font-mono text-xs leading-relaxed text-muted"
              :class="!promptExpanded && promptIsLong ? 'max-h-24' : 'max-h-56'"
              >{{ prompt }}</pre
            >
            <UButton
              v-if="promptIsLong"
              :label="promptExpanded ? 'Show less' : 'Show more'"
              size="xs"
              variant="link"
              color="neutral"
              class="mt-1 px-0"
              @click="promptExpanded = !promptExpanded"
            />
          </template>
          <p
            v-else
            class="text-xs italic text-muted"
          >
            No prompt captured.
          </p>
        </div>

        <!-- Activity (steps), reusing the same tool-card / reasoning rendering as the main round. -->
        <div
          v-if="stepItems.length"
          class="flex flex-col gap-1.5"
        >
          <span class="text-xs font-medium uppercase tracking-wide text-muted">Activity</span>
          <template
            v-for="(item, i) in stepItems"
            :key="i"
          >
            <div
              v-if="item.kind === 'text'"
              class="chat-markdown text-sm"
              v-html="renderMarkdown(item.text)"
            />
            <RoundGroupView
              v-else
              :group="item.group"
              :streaming="isRunning"
            />
          </template>
        </div>

        <!-- Result -->
        <div v-if="result">
          <span class="text-xs font-medium uppercase tracking-wide text-muted">Result</span>
          <div
            class="chat-markdown mt-1 text-sm"
            v-html="renderMarkdown(result)"
          />
        </div>
        <p
          v-else-if="status === 'failed'"
          class="text-xs text-error"
        >
          Failed — no result returned.
        </p>
        <p
          v-else-if="status === 'untracked'"
          class="text-xs italic text-muted"
        >
          Not tracked in this session (e.g. after a reload) — showing the recorded prompt only.
        </p>
      </div>
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { formatDuration } from '../agents/runFormat'
import RoundGroupView from './RoundGroupView.vue'
import {
  groupRoundParts,
  type RoundGroup,
  type RoundInnerPart
} from '@renderer/composables/useMessageSegments'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import type { SubagentSpec } from '@renderer/composables/useSubagentSpecs'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'

/**
 * Renders one spawned subagent — a Claude native `Agent`/`Task` child, an
 * Antigravity `invoke_subagent` child, or a `kleron_delegate` job — as an
 * expandable card: prompt the parent gave it, live status/duration, its own
 * activity, and its final result. `task` is the correlated live/retained
 * `BackgroundTask` from the background-tasks store when available; `spec` is
 * always available (parsed straight from the persisted tool-use input), so a
 * reload that lost the live task still shows what was asked, tagged "untracked".
 */
const props = defineProps<{
  spec: SubagentSpec
  task?: BackgroundTask
  steps?: SubagentStep[]
}>()

type Status = 'running' | 'done' | 'failed' | 'untracked'

const status = computed<Status>(() => (props.task?.status as Status | undefined) ?? 'untracked')
const isRunning = computed(() => status.value === 'running')

const prompt = computed(() => props.task?.subagent?.prompt ?? props.spec.prompt)
const role = computed(() => props.task?.subagent?.role ?? props.spec.role)
const model = computed(() => props.task?.subagent?.model ?? props.spec.model)
const result = computed(() => props.task?.subagent?.result)

const headerTitle = computed(
  () => props.spec.label || role.value || props.task?.label || 'Subagent'
)

const STATUS_LABELS: Record<Status, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  untracked: 'Not tracked'
}
const STATUS_COLORS: Record<Status, 'primary' | 'success' | 'error' | 'neutral'> = {
  running: 'primary',
  done: 'success',
  failed: 'error',
  untracked: 'neutral'
}
const statusLabel = computed(() => STATUS_LABELS[status.value])
const statusColor = computed(() => STATUS_COLORS[status.value])

// Live clock so a running subagent's duration ticks, mirroring AgentRunCard.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
watch(
  isRunning,
  (running) => {
    if (running && timer === null) {
      timer = setInterval(() => {
        now.value = Date.now()
      }, 1000)
    } else if (!running && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer)
})

const durationLabel = computed(() => {
  const startedAt = props.task?.startedAt
  if (!startedAt) return ''
  const endMs = isRunning.value ? now.value : (props.task?.finishedAt ?? startedAt)
  return formatDuration(new Date(startedAt).toISOString(), new Date(endMs).toISOString())
})

// Expand while running so live activity is visible; leave the user's choice
// alone once it settles (matches ChatToolCard's auto-open-while-active feel).
// Starting state honours Settings → Chat → "Expand Subagents by Default".
const settingsStore = useSettingsStore()
const isOpen = ref(settingsStore.get('chat.subagents.expandByDefault') as boolean)
watch(
  status,
  (s) => {
    if (s === 'running') isOpen.value = true
  },
  { immediate: true }
)

// Command palette "Expand/Collapse all subagents" for the focused chat — see
// `chat:expand-all-subagents` / `chat:collapse-all-subagents` in
// useAgentCommands.ts. The store bumps a per-conversation nonce so this fires
// even when `expanded` repeats (e.g. collapse, collapse again); after it
// fires, a manual click on this card's own header is honoured as usual.
const { conversationId } = useChatConversation()
const backgroundTasksStore = useBackgroundTasksStore()
watch(
  () => backgroundTasksStore.subagentExpandSignal(conversationId.value)?.nonce,
  (nonce, prevNonce) => {
    if (nonce === undefined || nonce === prevNonce) return
    const signal = backgroundTasksStore.subagentExpandSignal(conversationId.value)
    if (signal) isOpen.value = signal.expanded
  }
)

// ── Copy prompt ──────────────────────────────────────────────────────────────
const isCopied = ref(false)
let copyTimeout: ReturnType<typeof setTimeout> | null = null
function copyPrompt(): void {
  if (!prompt.value) return
  navigator.clipboard.writeText(prompt.value)
  isCopied.value = true
  if (copyTimeout) clearTimeout(copyTimeout)
  copyTimeout = setTimeout(() => {
    isCopied.value = false
  }, 2000)
}

const PROMPT_LINE_THRESHOLD = 8
const promptExpanded = ref(false)
const promptIsLong = computed(() => (prompt.value?.split('\n').length ?? 0) > PROMPT_LINE_THRESHOLD)

// ── Steps → the same round-part shapes RoundGroupView already renders ────────
type StepRenderItem = { kind: 'text'; text: string } | { kind: 'group'; group: RoundGroup }

const stepItems = computed<StepRenderItem[]>(() => {
  const steps = props.steps ?? []
  const items: StepRenderItem[] = []
  let current: RoundInnerPart[] = []

  const flush = (): void => {
    if (current.length === 0) return
    for (const g of groupRoundParts(current)) items.push({ kind: 'group', group: g })
    current = []
  }

  for (const s of steps) {
    if (s.kind === 'text') {
      flush()
      if (s.text) items.push({ kind: 'text', text: s.text })
      continue
    }
    if (s.kind === 'tool-use') {
      const toolInput =
        s.toolInput && typeof s.toolInput === 'object'
          ? (s.toolInput as Record<string, unknown>)
          : undefined
      current.push({
        type: 'tool-use',
        toolName: s.toolName ?? 'unknown',
        callId: s.callId,
        summary: s.toolName ?? s.text ?? 'Tool call',
        ...(toolInput && { toolInput })
      })
      continue
    }
    // 'tool-result'
    current.push({
      type: 'tool-result',
      callId: s.callId,
      content: s.text ?? '',
      isError: s.isError
    })
  }
  flush()
  return items
})
</script>
