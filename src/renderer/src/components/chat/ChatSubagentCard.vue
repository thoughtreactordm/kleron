<template>
  <div
    class="chat-card"
    :class="{ 'chat-card--error': status === 'failed' }"
    :style="{ '--tool-hue': hue }"
  >
    <div
      class="chat-card-header chat-card-header--clickable"
      role="button"
      tabindex="0"
      @click="toggleOpen"
      @keydown.enter.prevent="toggleOpen"
      @keydown.space.prevent="toggleOpen"
    >
      <div class="flex min-w-0 flex-1 items-baseline gap-2">
        <span
          class="chat-card-chip inline-flex size-5 shrink-0 items-center justify-center self-center rounded-sm"
          aria-hidden="true"
        >
          <UIcon
            name="i-tabler-robot"
            class="size-3.5 text-(--tool-hue)"
            :class="{ 'motion-safe:animate-pulse': isRunning }"
          />
        </span>
        <span class="shrink-0 text-sm text-muted">{{ verbLabel }}</span>
        <span class="truncate text-sm text-default">{{ title }}</span>
        <span
          class="-ms-2 flex-1"
          aria-hidden="true"
        />
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <UTooltip
          v-if="props.firstRun"
          :text="firstRunText"
        >
          <UBadge
            label="Rerun"
            icon="i-tabler-refresh"
            size="sm"
            variant="subtle"
            color="neutral"
          />
        </UTooltip>
        <DelegateRouteBadge
          v-if="props.task?.route"
          :route="props.task.route"
        />
        <UBadge
          v-if="model"
          :label="model"
          size="sm"
          variant="subtle"
          color="neutral"
          class="font-mono"
        />
        <UBadge
          v-if="costLabel"
          :label="costLabel"
          size="sm"
          variant="subtle"
          color="neutral"
          class="font-mono tabular-nums"
        />
        <span
          v-if="durationLabel"
          class="font-mono text-xs tabular-nums text-dimmed"
          >{{ durationLabel }}</span
        >
        <UBadge
          :label="statusLabel"
          :color="statusColor"
          size="sm"
          variant="subtle"
          :leading-icon="
            isRunning ? 'i-tabler-loader-2' : status === 'queued' ? 'i-tabler-clock' : undefined
          "
          :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <!-- Rendered as a span: the header itself is a button, and a button
             inside a button is invalid HTML with undefined click behaviour. -->
        <UButton
          v-if="props.task?.id"
          as="span"
          role="button"
          tabindex="0"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-tabler-layout-bottombar-expand"
          label="Inspect"
          aria-label="Open in drawer"
          @click.stop="openInDrawer"
          @keydown.enter.stop.prevent="openInDrawer"
          @keydown.space.stop.prevent="openInDrawer"
        />
        <UIcon
          name="i-tabler-chevron-down"
          class="size-3.5 text-muted transition-transform"
          :class="{ 'rotate-180': isOpen }"
        />
      </div>
    </div>

    <!-- Always-visible reply / activity preview strip -->
    <div
      v-if="hasPreview"
      class="border-t border-muted px-2.5 py-1.5"
    >
      <div
        v-if="resultHtml"
        class="chat-markdown text-sm leading-relaxed"
        :class="{ 'max-h-24 overflow-hidden mask-b-from-60%': !isOpen }"
        v-html="resultHtml"
      />
      <div
        v-else-if="!isOpen && isRunning && props.task && progress.lastTool"
        class="flex items-center justify-between gap-2 text-xs text-muted"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <UIcon
            name="i-tabler-tool"
            class="size-3.5 shrink-0 text-muted"
          />
          <span class="shrink-0">{{ progress.lastTool.name }}</span>
          <span
            v-if="progress.lastTool.target"
            class="truncate"
            >{{ progress.lastTool.target }}</span
          >
        </div>
        <UTooltip
          v-if="progress.writtenFiles.length > 0"
          :text="progress.writtenFiles.join(', ')"
          class="shrink-0"
        >
          <UBadge
            :label="writtenFilesLabel"
            color="neutral"
            variant="subtle"
            size="sm"
          />
        </UTooltip>
      </div>
      <div
        v-else-if="isRunning && latestStepSummary"
        class="flex items-center gap-1.5 truncate text-xs text-muted"
      >
        <UIcon
          name="i-tabler-corner-down-right"
          class="size-3.5 shrink-0 text-muted"
        />
        <span class="truncate">{{ latestStepSummary }}</span>
      </div>
      <p
        v-else-if="isRunning"
        class="text-xs text-dimmed"
      >
        Waiting for a response…
      </p>
      <p
        v-else-if="status === 'queued'"
        class="text-xs text-dimmed"
      >
        {{ queuedHint }}
      </p>
      <p
        v-else-if="status === 'failed'"
        class="text-xs text-error"
      >
        {{ failedMessage }}
      </p>
      <p
        v-else-if="status === 'untracked' && untrackedPreviewLine"
        class="truncate text-xs italic text-dimmed"
      >
        {{ untrackedPreviewLine }}
      </p>
    </div>

    <div
      v-if="lostText || offersRerun"
      class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-muted px-2.5 py-1.5"
    >
      <RunAgainConfirm
        v-if="confirmingRerun"
        :count="1"
        :started="1"
        label="Run again"
        @cancel="cancelRerun"
        @confirm="runAgain"
      />
      <template v-else>
        <p
          v-if="lostText"
          class="min-w-0 text-xs text-muted"
        >
          {{ lostText }}
        </p>
        <UButton
          v-if="offersRerun"
          ref="rerunButton"
          class="ms-auto"
          label="Run again"
          icon="i-tabler-refresh"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="rerunning"
          @click="onRunAgainClick"
        />
      </template>
    </div>

    <div
      v-if="isOpen"
      class="chat-card-body"
    >
      <SubagentDetail
        :task="props.task"
        :steps="props.steps"
        :fallback-prompt="props.spec.prompt"
        :hide-result="true"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import RunAgainConfirm from './RunAgainConfirm.vue'
import SubagentDetail from './SubagentDetail.vue'
import DelegateRouteBadge from './DelegateRouteBadge.vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatStore } from '@renderer/stores/chat'
import { canRunAgain, useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  LOST_DELEGATE_TEXT,
  cleanSubagentTitle,
  useSubagentStatus
} from '@renderer/composables/useSubagentStatus'
import type { DelegateAwaitResult } from '@renderer/composables/useMessageSegments'
import { subagentProgress, type SubagentSpec } from '@renderer/composables/useSubagentSpecs'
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
  /** The job the agent started, when `task` is a later run of it. */
  firstRun?: BackgroundTask
  steps?: SubagentStep[]
  awaitResult?: DelegateAwaitResult
}>()

const chatStore = useChatStore()
const { conversationId } = useChatConversation()
const { status, isRunning, statusLabel, statusColor, title, role, model, durationLabel } =
  useSubagentStatus(
    () => props.task,
    () => (props.awaitResult ? { ...props.spec, awaitResult: props.awaitResult } : props.spec),
    () => true,
    // Antigravity children commonly declare `Model: "inherit"`, and a run
    // persisted before enum resolution existed carries a raw placeholder —
    // both mean "whatever the parent is running".
    () => chatStore.agentActivity.get(conversationId.value ?? '')?.model,
    chatStore.modelLabel
  )

const hue = computed(() => (status.value === 'failed' ? 'var(--ui-error)' : 'var(--ui-primary)'))

const isDelegate = computed(() => {
  const source = props.spec.source ?? props.task?.subagent?.source
  if (source === 'kleron-delegate' || props.task?.taskType === 'delegate') return true
  if (source === 'claude-native' || source === 'antigravity-native') return false
  return !role.value && /^Delegate\b/i.test(props.task?.label ?? '')
})

const verbLabel = computed(() => {
  if (isDelegate.value) return 'Delegate:'
  if (role.value) return `Subagent (${role.value}):`
  return 'Subagent:'
})

const costLabel = computed(() => {
  const c = props.awaitResult?.costUsd
  if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) return undefined
  return `$${c.toFixed(c < 0.01 ? 4 : 2)}`
})

const result = computed(() => props.task?.subagent?.result ?? props.awaitResult?.result)
const resultHtml = computed(() => (result.value ? renderMarkdown(result.value) : ''))
const failedMessage = computed(() => props.awaitResult?.error || 'Failed, no result returned')

const progress = computed(() => subagentProgress(props.steps))
const writtenFilesLabel = computed(() => {
  const count = progress.value.writtenFiles.length
  return `${count} ${count === 1 ? 'file' : 'files'} written`
})

const latestStepSummary = computed(() => {
  const steps = props.steps ?? []
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]
    if (s.kind === 'tool-use' && (s.toolName || s.text)) {
      return s.text || s.toolName
    }
    if (s.kind === 'text' && s.text?.trim()) {
      return cleanSubagentTitle(s.text, 80)
    }
  }
  return undefined
})

const untrackedPreviewLine = computed(() => {
  const raw = props.task?.subagent?.prompt ?? props.spec.prompt
  return raw
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
})

const queuedHint = computed<string>(() => {
  const details: string[] = []
  if (typeof props.task?.queuePosition === 'number' && props.task.queuePosition > 0) {
    details.push(`#${props.task.queuePosition} in queue`)
  }
  if (typeof props.task?.runningSiblings === 'number' && props.task.runningSiblings > 0) {
    details.push(`${props.task.runningSiblings} running`)
  }
  return details.length > 0 ? `Waiting for a slot (${details.join(', ')})` : 'Waiting for a slot…'
})

const hasPreview = computed(
  () =>
    !!resultHtml.value ||
    isRunning.value ||
    status.value === 'queued' ||
    status.value === 'failed' ||
    (status.value === 'untracked' && !!untrackedPreviewLine.value)
)

const lostText = computed(() => props.task?.lostWhile && LOST_DELEGATE_TEXT[props.task.lostWhile])
const firstRunText = computed(() => {
  const lost = props.firstRun?.lostWhile
  return lost ? `First run: ${LOST_DELEGATE_TEXT[lost]}` : 'The first run failed.'
})

const offersRerun = computed(
  () => canRunAgain(props.task) && !chatStore.isReadOnlyFor(conversationId.value)
)
const rerunning = ref(false)
const confirmingRerun = ref(false)
const rerunButton = useTemplateRef<{ $el: HTMLElement }>('rerunButton')
watch([() => props.task?.id, offersRerun], () => {
  confirmingRerun.value = false
})
function onRunAgainClick(): void {
  const convId = conversationId.value
  const taskId = props.task?.id
  if (!convId || !taskId || rerunning.value) return
  if (backgroundTasksStore.rerunPlan(convId, [taskId]).started > 0) {
    confirmingRerun.value = true
    return
  }
  void runAgain()
}
/** The button comes back when the question goes, so the keyboard focus returns to it. */
function cancelRerun(): void {
  confirmingRerun.value = false
  void nextTick(() => rerunButton.value?.$el.focus())
}
async function runAgain(): Promise<void> {
  const convId = conversationId.value
  const taskId = props.task?.id
  if (!convId || !taskId || rerunning.value) return
  rerunning.value = true
  confirmingRerun.value = false
  await backgroundTasksStore.runAgain(convId, [taskId], { skipConfirm: true })
  rerunning.value = false
}

function openInDrawer(): void {
  const convId = conversationId.value
  const taskId = props.task?.id
  if (convId && taskId) {
    backgroundTasksStore.requestSubagentDrawer(convId, taskId)
  }
}

// Settings → Chat → "Expand Subagents by Default" owns the starting state AND
// whether a card pops open when its subagent starts running. With it off, a
// card the user collapsed mid-run must stay collapsed — the old unconditional
// auto-open on `running` re-expanded every card as siblings came alive.
const settingsStore = useSettingsStore()
const expandByDefault = settingsStore.get('chat.subagents.expandByDefault') as boolean
const isOpen = ref(expandByDefault)
watch(
  status,
  (s) => {
    if (s === 'running' && expandByDefault) isOpen.value = true
  },
  { immediate: true }
)

function toggleOpen(): void {
  isOpen.value = !isOpen.value
}

// Command palette "Expand/Collapse all subagents" for the focused chat — see
// `chat:expand-all-subagents` / `chat:collapse-all-subagents` in
// useAgentCommands.ts. The store bumps a per-conversation nonce so this fires
// even when `expanded` repeats (e.g. collapse, collapse again); after it
// fires, a manual click on this card's own header is honoured as usual.
const backgroundTasksStore = useBackgroundTasksStore()
watch(
  () => backgroundTasksStore.subagentExpandSignal(conversationId.value)?.nonce,
  (nonce, prevNonce) => {
    if (nonce === undefined || nonce === prevNonce) return
    const signal = backgroundTasksStore.subagentExpandSignal(conversationId.value)
    if (signal) isOpen.value = signal.expanded
  }
)
</script>
