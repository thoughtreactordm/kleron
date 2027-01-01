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
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <UTooltip :text="agentTooltip">
          <span
            class="chat-card-chip inline-flex size-6 shrink-0 items-center justify-center rounded-md ring-1 ring-inset ring-(--tool-hue)/25"
            :aria-label="agentTooltip"
          >
            <UIcon
              :key="String(isRunning)"
              :name="brandIcon"
              class="size-3.5 text-(--tool-hue)"
              :class="{ 'motion-safe:animate-pulse': isRunning }"
            />
          </span>
        </UTooltip>
        <span class="truncate text-sm text-highlighted">{{ title }}</span>
        <span
          v-if="roleLabel"
          class="shrink-0 text-xs text-muted"
          >{{ roleLabel }}</span
        >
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
          <span class="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
            <UIcon
              name="i-tabler-refresh"
              class="size-3"
            />
            Rerun
          </span>
        </UTooltip>
        <DelegateRouteBadge
          v-if="props.task?.route"
          :route="props.task.route"
        />
        <span
          v-if="model"
          class="shrink-0 text-xs text-muted"
          >{{ model }}</span
        >
        <span
          v-if="model && metaLabel"
          class="text-xs text-dimmed"
          aria-hidden="true"
          >·</span
        >
        <span
          v-if="metaLabel"
          class="shrink-0 text-xs tabular-nums text-dimmed"
          >{{ metaLabel }}</span
        >
        <UIcon
          v-if="showDoneIcon"
          name="i-tabler-check"
          class="size-3.5 shrink-0 text-success"
          aria-label="Done"
        />
        <UBadge
          v-else
          :label="statusLabel"
          :color="statusColor"
          size="sm"
          variant="subtle"
          :leading-icon="
            isRunning ? 'i-tabler-loader-2' : status === 'queued' ? 'i-tabler-clock' : undefined
          "
          :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <DelegateChecksBadge
          v-if="props.task?.checks"
          :checks="props.task.checks"
        />
        <!-- Rendered as a span: the header itself is a button, and a button
             inside a button is invalid HTML with undefined click behaviour. -->
        <UTooltip
          v-if="props.task?.id"
          text="Inspect in drawer"
        >
          <UButton
            as="span"
            role="button"
            tabindex="0"
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-tabler-layout-bottombar-expand"
            aria-label="Open in drawer"
            @click.stop="openInDrawer"
            @keydown.enter.stop.prevent="openInDrawer"
            @keydown.space.stop.prevent="openInDrawer"
          />
        </UTooltip>
        <UIcon
          name="i-tabler-chevron-down"
          class="size-3.5 text-muted transition-transform"
          :class="{ 'rotate-180': isOpen }"
        />
      </div>
    </div>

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
          <span class="text-xs tabular-nums text-muted">{{ writtenFilesLabel }}</span>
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
import DelegateChecksBadge from './DelegateChecksBadge.vue'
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
 * Expandable card for one spawned subagent (Claude Agent/Task, Antigravity invoke_subagent,
 * kleron_delegate). `spec` comes from the persisted tool-use input, so a reload still shows the
 * ask (tagged untracked); `task` is the live or retained BackgroundTask when found.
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
const {
  status,
  isRunning,
  statusLabel,
  statusColor,
  title,
  role,
  model,
  brandIcon,
  brandLabel,
  brandColor,
  durationLabel
} = useSubagentStatus(
  () => props.task,
  () => (props.awaitResult ? { ...props.spec, awaitResult: props.awaitResult } : props.spec),
  () => true,
  // Antigravity children commonly declare `Model: "inherit"`, and a run
  // persisted before enum resolution existed carries a raw placeholder —
  // both mean "whatever the parent is running".
  () => chatStore.agentActivity.get(conversationId.value ?? '')?.model,
  chatStore.modelLabel,
  () => (conversationId.value ? chatStore.conversationBrand(conversationId.value) : undefined)
)

const hue = computed(() => {
  if (status.value === 'failed') return 'var(--ui-error)'
  return brandColor.value ? `var(--ui-${brandColor.value})` : 'var(--ui-primary)'
})

/** Quiet role tag beside the title, skipped when the title already is the role. */
const roleLabel = computed(() => {
  const r = role.value?.trim()
  if (!r || r.toLowerCase() === title.value.trim().toLowerCase()) return undefined
  return r
})

const agentTooltip = computed(() => {
  const parts = [brandLabel.value, model.value].filter(Boolean)
  if (parts.length > 0) return parts.join(' · ')
  return role.value ? `Subagent · ${role.value}` : 'Delegated agent'
})

const costLabel = computed(() => {
  const c = props.awaitResult?.costUsd
  if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) return undefined
  return `$${c.toFixed(c < 0.01 ? 4 : 2)}`
})

/** Combine duration (hiding `0s` noise on finished runs) and cost into one calm inline readout. */
const metaLabel = computed(() => {
  const d = durationLabel.value && durationLabel.value !== '0s' ? durationLabel.value : undefined
  const parts = [d, costLabel.value].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : undefined
})

/** Quiet unboxed check at rest; reserve status pills for running, queued, and failure states. */
const showDoneIcon = computed(() => status.value === 'done' && !props.task?.lostWhile)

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

// Settings → Chat → "Expand Subagents by Default" sets the starting state and whether a card opens
// when its subagent starts running. With it off, a card the user collapsed mid-run stays
// collapsed.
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

// The store bumps a per-conversation nonce so this fires even when `expanded` repeats (collapse,
// then collapse again). A manual click on the card's header still works after it fires.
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
