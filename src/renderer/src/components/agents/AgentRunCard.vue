<template>
  <div
    class="group @container rounded-md border border-default bg-elevated/40 px-3 py-2 flex flex-col gap-2 transition-colors cursor-pointer hover:border-primary/50 hover:bg-elevated/70"
    role="button"
    tabindex="0"
    @click="focusConversation"
    @keydown.enter="focusConversation"
  >
    <!-- Heading: agent + title, status badge -->
    <div class="flex items-start justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          :name="run.agentIcon || 'i-lucide-bot'"
          class="size-4 shrink-0 text-muted"
        />
        <div class="min-w-0">
          <p class="type-item-title text-highlighted truncate">{{ run.title }}</p>
          <p
            v-if="run.agentLabel || run.model"
            class="text-xs text-muted truncate"
          >
            <span v-if="run.agentLabel">{{ run.agentLabel }}</span>
            <span
              v-if="run.model && run.model !== run.agentLabel"
              class="text-dimmed font-mono"
              >{{ run.agentLabel ? ' · ' : '' }}{{ run.model }}</span
            >
          </p>
        </div>
      </div>

      <div class="shrink-0 flex items-center gap-1.5">
        <!-- WS20-3: this run's conversation is cold-loading from the DB -->
        <UTooltip
          v-if="isHydrating"
          text="Loading conversation"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-3.5 shrink-0 animate-spin text-muted"
          />
        </UTooltip>
        <span
          v-if="needsInput"
          class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-warning/15 text-warning ring-1 ring-warning/40"
        >
          <UIcon
            name="i-lucide-hand"
            class="size-3 shrink-0"
          />
          <span class="hidden @xs:inline">Needs input</span>
        </span>
        <span
          class="inline-flex items-center gap-1.5 rounded-full @2xs:px-2 @2xs:py-0.5 text-xs font-medium"
          :class="statusChipClass"
        >
          <span
            class="size-1.5 rounded-full shrink-0"
            :class="statusDotClass"
          />
          <span class="hidden @2xs:inline">{{ statusLabel }}</span>
        </span>
        <UTooltip text="Delete this run from history">
          <button
            v-if="!isActiveRun"
            type="button"
            class="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-0.5 text-dimmed hover:text-error transition-opacity"
            aria-label="Delete run"
            @click.stop="removeRun"
            @keydown.enter.stop="removeRun"
          >
            <UIcon
              name="i-lucide-trash-2"
              class="size-3.5"
            />
          </button>
        </UTooltip>
      </div>
    </div>

    <!-- Branch -->
    <div class="flex items-center gap-1.5 text-xs text-muted min-w-0">
      <UIcon
        name="i-lucide-git-branch"
        class="size-3.5 shrink-0"
      />
      <span class="truncate font-mono">{{ run.branch }}</span>
    </div>

    <!-- Metrics row -->
    <div class="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
      <UTooltip text="Session cost">
        <span class="inline-flex items-center gap-1">
          <UIcon
            name="i-lucide-dollar-sign"
            class="size-3.5"
          />
          {{ cost }}
        </span>
      </UTooltip>
      <UTooltip text="Duration">
        <span class="inline-flex items-center gap-1">
          <UIcon
            name="i-lucide-clock"
            class="size-3.5"
          />
          {{ duration }}
        </span>
      </UTooltip>
      <UTooltip text="Turns">
        <span class="inline-flex items-center gap-1">
          <UIcon
            name="i-lucide-repeat"
            class="size-3.5"
          />
          {{ run.turnCount }}
        </span>
      </UTooltip>
      <UTooltip text="Files changed">
        <span class="inline-flex items-center gap-1">
          <UIcon
            name="i-lucide-file-diff"
            class="size-3.5"
          />
          {{ run.filesChanged }}
        </span>
      </UTooltip>
    </div>

    <!-- Background tasks — the agent's in-flight out-of-band work (a
         run_in_background Bash, or a Task/sub-agent). Present only while the CLI
         is running them; the turn may have parked waiting on these. -->
    <div
      v-if="showBackgroundTasks && backgroundTasks.length"
      class="flex flex-col gap-1 rounded-md border border-default/60 bg-default/40 px-2 py-1.5"
    >
      <div class="flex items-center gap-1.5 text-xs text-muted">
        <UIcon
          name="i-lucide-loader-circle"
          class="size-3.5 shrink-0 animate-spin text-primary"
        />
        <span class="font-medium text-highlighted">Background tasks</span>
        <span class="tabular-nums">{{ backgroundTasks.length }}</span>
      </div>
      <div
        v-for="task in backgroundTasks"
        :key="task.id"
        class="flex items-center gap-1.5 pl-0.5 text-xs text-muted min-w-0"
      >
        <UIcon
          :name="backgroundTaskIcon(task.taskType)"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="truncate">{{ task.label }}</span>
      </div>
    </div>

    <!-- Subagents — retained subagent tasks (Claude Task/Agent, Antigravity
         invoke_subagent, kleron_delegate) for this conversation. Unlike the
         Background tasks list above, this survives the task finishing, so a
         subagent's prompt/result stay inspectable after it's done. Anything
         listed here is excluded from Background tasks above to avoid showing
         the same running subagent twice. -->
    <div
      v-if="showBackgroundTasks && subagents.length"
      class="flex flex-col gap-1 rounded-md border border-default/60 bg-default/40 px-2 py-1.5"
      @click.stop
    >
      <div class="flex items-center gap-1.5 text-xs text-muted">
        <UIcon
          name="i-lucide-bot"
          class="size-3.5 shrink-0 text-primary"
        />
        <span class="font-medium text-highlighted">Subagents</span>
        <span class="tabular-nums">{{ subagents.length }}</span>
      </div>
      <UCollapsible
        v-for="entry in subagents"
        :key="entry.task.id"
        class="group w-full"
      >
        <UButton
          color="neutral"
          variant="ghost"
          block
          size="xs"
          class="justify-between gap-1.5 px-0.5 py-1 text-left"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <UIcon
              :name="entry.task.status === 'running' ? 'i-lucide-loader-circle' : 'i-lucide-bot'"
              class="size-3.5 shrink-0"
              :class="entry.task.status === 'running' ? 'animate-spin text-primary' : 'text-dimmed'"
            />
            <span class="truncate">{{ subagentTitle(entry.task) }}</span>
            <span
              v-if="entry.task.subagent?.model"
              class="shrink-0 truncate font-mono text-dimmed"
              >{{ entry.task.subagent.model }}</span
            >
          </span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="tabular-nums text-dimmed">{{ subagentDuration(entry.task) }}</span>
            <UBadge
              :label="SUBAGENT_STATUS_LABELS[entry.task.status]"
              :color="SUBAGENT_STATUS_COLORS[entry.task.status]"
              size="sm"
              variant="subtle"
            />
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3 shrink-0 text-dimmed transition-transform group-data-[state=open]:rotate-90"
            />
          </span>
        </UButton>
        <template #content>
          <div class="flex flex-col gap-2 border-t border-default/60 px-1 py-2">
            <div v-if="entry.task.subagent?.prompt">
              <span class="text-xs font-medium uppercase tracking-wide text-dimmed">Prompt</span>
              <pre
                class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-elevated p-2 font-mono text-xs leading-relaxed text-muted"
                >{{ entry.task.subagent.prompt }}</pre
              >
            </div>
            <div v-if="entry.task.subagent?.result">
              <span class="text-xs font-medium uppercase tracking-wide text-dimmed">Result</span>
              <pre
                class="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-elevated p-2 font-mono text-xs leading-relaxed text-muted"
                >{{ entry.task.subagent.result }}</pre
              >
            </div>
            <p
              v-else-if="entry.task.status === 'failed'"
              class="text-xs text-error"
            >
              Failed — no result returned.
            </p>
          </div>
        </template>
      </UCollapsible>
    </div>

    <!-- Worktree actions — only for runs isolated in a worktree (FAFO/main runs
         have none). Reaches the live worktree via byConversationId. `.stop` keeps
         these clicks from bubbling to the card's focus handler. -->
    <div
      v-if="worktree"
      class="flex flex-wrap items-center gap-1.5 pt-0.5"
    >
      <UButton
        size="xs"
        variant="soft"
        color="neutral"
        icon="i-lucide-play"
        label="Preview"
        :disabled="worktree.status === 'discarding'"
        @click.stop="previewWorktree(worktree)"
      />
      <UButton
        size="xs"
        variant="soft"
        color="neutral"
        icon="i-lucide-git-merge"
        label="Merge"
        :disabled="worktree.status === 'discarding'"
        @click.stop="mergeWorktree(worktree)"
      />
      <UButton
        size="xs"
        variant="soft"
        color="error"
        icon="i-lucide-trash-2"
        label="Delete"
        :loading="worktree.status === 'discarding'"
        :disabled="worktree.status === 'discarding'"
        @click.stop="openDiscardDialog(worktree)"
      />
    </div>

    <WorktreeDiscardDialog
      :open="discardDialogOpen"
      :branch-name="discardTarget?.branch ?? ''"
      @confirm="confirmDiscard"
      @cancel="cancelDiscard"
      @update:open="discardDialogOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import type { AgentRun, AgentRunStatus } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import type { BackgroundTask } from '@shared/streamEvents'
import { formatCost, formatDuration } from './runFormat'
import { statusDotClass as dotClassFor, statusChipClass as chipClassFor } from './runStatusStyle'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatStore } from '@renderer/stores/chat'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import { backgroundTaskIcon } from '@renderer/utils/backgroundTaskIcon'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'

const props = defineProps<{ run: AgentRun }>()

// Clicking the card body focuses its conversation in chat — focus only; never
// starts or stops a stream (D-PANEL). Action buttons stop propagation so they
// don't also trigger this.
const layoutStore = useLayoutStore()
function focusConversation(): void {
  layoutStore.openConversationPanel(props.run.conversationId)
}

// Background-attention: this run's conversation has a pending permission or
// question. Surfaced here (an existing global surface) so a background request
// can be found and focused without a second notification center (WS17-5).
const chatStore = useChatStore()
const needsInput = computed(() =>
  chatStore.conversationsNeedingInput.includes(props.run.conversationId)
)

// WS20-3: this conversation's cold DB hydrate is in flight (per-row projection).
const isHydrating = computed(() => chatStore.isHydratingFor(props.run.conversationId))

// A run is deletable from history only once it's terminal — never while live.
const isActiveRun = computed(() => isActiveRunStatus(props.run.status))

// Remove just this run record (panel + SQLite); the chat conversation stays.
const agentRunsStore = useAgentRunsStore()
function removeRun(): void {
  agentRunsStore.deleteRun(props.run.conversationId, props.run.model)
}

// The live worktree owning this run, if any. FAFO/main runs have none, so the
// action row is hidden; a merged/discarded worktree also resolves to undefined.
const worktreesStore = useWorktreesStore()
const worktree = computed(() => worktreesStore.byConversationId(props.run.conversationId)[0])

// In-flight background tasks for this run's conversation (live-only, unpersisted).
const backgroundTasksStore = useBackgroundTasksStore()
const settingsStore = useSettingsStore()
const showBackgroundTasks = computed(
  () => settingsStore.get('agents.showBackgroundTasks') as boolean
)

// Retained subagent tasks (Claude Task/Agent, Antigravity invoke_subagent,
// kleron_delegate) for this conversation — running AND finished, oldest first.
// Read straight off the store's retained registry (no derived getter there);
// this is the same data ChatSubagentCard renders in the transcript, just
// surfaced here as a compact per-run sublist.
const subagents = computed(() => {
  const m = backgroundTasksStore.subagentsByConversation.get(props.run.conversationId)
  if (!m) return []
  return [...m.values()].sort((a, b) => a.task.startedAt - b.task.startedAt)
})

// A subagent task also shows up in the live "running" registry until it
// terminates — exclude anything already listed under Subagents so it isn't
// shown twice while running.
const subagentIds = computed(() => {
  const m = backgroundTasksStore.subagentsByConversation.get(props.run.conversationId)
  return m ? new Set(m.keys()) : new Set<string>()
})
const backgroundTasks = computed(() =>
  backgroundTasksStore
    .tasksFor(props.run.conversationId)
    .filter((t) => !subagentIds.value.has(t.id))
)

const {
  discardDialogOpen,
  discardTarget,
  previewWorktree,
  mergeWorktree,
  openDiscardDialog,
  confirmDiscard,
  cancelDiscard
} = useWorktreeActions()

// Live clock so a still-running run's duration ticks without store churn. Only
// running/idle runs need it; terminal runs have a fixed end timestamp.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  if (isActiveRunStatus(props.run.status)) {
    timer = setInterval(() => {
      now.value = Date.now()
    }, 1000)
  }
})

onBeforeUnmount(() => {
  if (timer !== null) clearInterval(timer)
})

// Independent live clock for subagent durations — a subagent can still be
// running after the parent run's own status settles (e.g. idle while parked
// waiting on it), so it can't share the run's timer/condition above.
const subagentsNow = ref(Date.now())
let subagentsTimer: ReturnType<typeof setInterval> | null = null
const hasRunningSubagent = computed(() =>
  subagents.value.some((entry) => entry.task.status === 'running')
)
watch(
  hasRunningSubagent,
  (running) => {
    if (running && subagentsTimer === null) {
      subagentsTimer = setInterval(() => {
        subagentsNow.value = Date.now()
      }, 1000)
    } else if (!running && subagentsTimer !== null) {
      clearInterval(subagentsTimer)
      subagentsTimer = null
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (subagentsTimer !== null) clearInterval(subagentsTimer)
})

/** Duration for one subagent row — live while running, final once finished. */
function subagentDuration(task: BackgroundTask): string {
  const endMs = task.status === 'running' ? subagentsNow.value : (task.finishedAt ?? task.startedAt)
  return formatDuration(new Date(task.startedAt).toISOString(), new Date(endMs).toISOString())
}

/** Row title — the subagent's role if known, else its brand-provided label. */
function subagentTitle(task: BackgroundTask): string {
  return task.subagent?.role || task.label || 'Subagent'
}

const SUBAGENT_STATUS_LABELS: Record<BackgroundTask['status'], string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed'
}
const SUBAGENT_STATUS_COLORS: Record<BackgroundTask['status'], 'primary' | 'success' | 'error'> = {
  running: 'primary',
  done: 'success',
  failed: 'error'
}

const cost = computed(() => formatCost(props.run.costUsd))

const duration = computed(() => {
  const live = isActiveRunStatus(props.run.status)
  // Re-read `now` so the computed re-evaluates each tick for live runs.
  const end = live ? new Date(now.value).toISOString() : props.run.updatedAt
  return formatDuration(props.run.startedAt, end)
})

const STATUS_LABELS: Record<AgentRunStatus, string> = {
  running: 'Running',
  idle: 'Idle',
  done: 'Done',
  error: 'Error',
  'timed-out': 'Timed out'
}
const statusLabel = computed(() => STATUS_LABELS[props.run.status])

const statusDotClass = computed(() => dotClassFor(props.run.status))
// chipClassFor gates the pill background behind @2xs, so when the chip collapses
// to just the dot (label hidden below @2xs) it reads as a ghost — the colored
// dot alone carries the status, with no pill background hugging it.
const statusChipClass = computed(() => chipClassFor(props.run.status))
</script>
