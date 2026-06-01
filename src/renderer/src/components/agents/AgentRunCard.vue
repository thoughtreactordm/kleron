<template>
  <div
    class="rounded-md border border-default bg-elevated/40 px-3 py-2 flex flex-col gap-2 transition-colors"
  >
    <!-- Heading: agent + title, status badge -->
    <div class="flex items-start justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          :name="run.agentIcon || 'i-lucide-bot'"
          class="size-4 shrink-0 text-muted"
        />
        <div class="min-w-0">
          <p class="text-sm font-medium text-highlighted truncate">{{ run.title }}</p>
          <p
            v-if="run.agentLabel"
            class="text-xs text-muted truncate"
          >
            {{ run.agentLabel }}
          </p>
        </div>
      </div>

      <span
        class="shrink-0 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
        :class="statusChipClass"
      >
        <span
          class="size-1.5 rounded-full"
          :class="statusDotClass"
        />
        {{ statusLabel }}
      </span>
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
      <span
        class="inline-flex items-center gap-1"
        title="Session cost"
      >
        <UIcon
          name="i-lucide-dollar-sign"
          class="size-3.5"
        />
        {{ cost }}
      </span>
      <span
        class="inline-flex items-center gap-1"
        title="Duration"
      >
        <UIcon
          name="i-lucide-clock"
          class="size-3.5"
        />
        {{ duration }}
      </span>
      <span
        class="inline-flex items-center gap-1"
        title="Turns"
      >
        <UIcon
          name="i-lucide-repeat"
          class="size-3.5"
        />
        {{ run.turnCount }}
      </span>
      <span
        class="inline-flex items-center gap-1"
        title="Files changed"
      >
        <UIcon
          name="i-lucide-file-diff"
          class="size-3.5"
        />
        {{ run.filesChanged }}
      </span>
    </div>

    <!-- Worktree actions — only for runs isolated in a worktree (FAFO/main runs
         have none). Reaches the live worktree via byConversationId. -->
    <div
      v-if="worktree"
      class="flex items-center gap-1.5 pt-0.5"
    >
      <UButton
        size="xs"
        variant="soft"
        color="neutral"
        icon="i-lucide-play"
        label="Preview"
        :disabled="worktree.status === 'discarding'"
        @click="previewWorktree(worktree)"
      />
      <UButton
        size="xs"
        variant="soft"
        color="neutral"
        icon="i-lucide-git-merge"
        label="Merge"
        :disabled="worktree.status === 'discarding'"
        @click="mergeWorktree(worktree)"
      />
      <UButton
        size="xs"
        variant="soft"
        color="error"
        icon="i-lucide-trash-2"
        label="Delete"
        :loading="worktree.status === 'discarding'"
        :disabled="worktree.status === 'discarding'"
        @click="openDiscardDialog(worktree)"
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
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import type { AgentRun, AgentRunStatus } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import { formatCost, formatDuration } from './runFormat'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'

const props = defineProps<{ run: AgentRun }>()

// The live worktree owning this run, if any. FAFO/main runs have none, so the
// action row is hidden; a merged/discarded worktree also resolves to undefined.
const worktreesStore = useWorktreesStore()
const worktree = computed(() => worktreesStore.byConversationId(props.run.conversationId)[0])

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

const statusDotClass = computed(() => {
  switch (props.run.status) {
    case 'running':
      return 'bg-primary animate-pulse'
    case 'idle':
      return 'bg-info'
    case 'done':
      return 'bg-success'
    case 'error':
      return 'bg-error'
    case 'timed-out':
      return 'bg-warning'
    default:
      return 'bg-muted'
  }
})

const statusChipClass = computed(() => {
  switch (props.run.status) {
    case 'running':
      return 'bg-primary/10 text-primary'
    case 'idle':
      return 'bg-info/10 text-info'
    case 'done':
      return 'bg-success/10 text-success'
    case 'error':
      return 'bg-error/10 text-error'
    case 'timed-out':
      return 'bg-warning/10 text-warning'
    default:
      return 'bg-elevated text-muted'
  }
})
</script>
