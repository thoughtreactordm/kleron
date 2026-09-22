<template>
  <div
    v-if="tasks.length"
    class="mb-2 rounded-lg border border-default bg-elevated/40"
  >
    <button
      type="button"
      class="flex w-full items-center gap-2 px-3 py-2 text-left"
      @click="collapsed = !collapsed"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-4 shrink-0 animate-spin text-primary"
      />
      <span class="type-item-title text-highlighted">{{ headline }}</span>
      <span class="text-xs text-muted">the agent will continue automatically</span>
      <UIcon
        name="i-lucide-chevron-down"
        class="ml-auto size-4 shrink-0 text-muted transition-transform"
        :class="collapsed ? '-rotate-90' : ''"
      />
    </button>
    <ul
      v-show="!collapsed"
      class="flex flex-col gap-1 px-3 pb-2.5"
    >
      <li
        v-for="task in tasks"
        :key="task.id"
      >
        <!-- Subagent rows are clickable — they open a full detail view (prompt,
             role/model, live activity, result) via SubagentModal. Plain
             background tasks (a run_in_background Bash, a timer) stay static:
             there's nothing more to show than the label already here. -->
        <UButton
          v-if="isSubagentTask(task)"
          color="neutral"
          variant="ghost"
          block
          class="justify-between gap-2 px-0 py-0.5 text-left text-sm"
          @click="openSubagent(task.id)"
        >
          <span class="flex min-w-0 items-center gap-2">
            <UIcon
              :name="backgroundTaskIcon(task.taskType)"
              class="size-4 shrink-0 text-muted"
            />
            <span class="truncate text-default">{{ task.label }}</span>
          </span>
          <UIcon
            name="i-lucide-maximize-2"
            class="size-3.5 shrink-0 text-dimmed"
          />
        </UButton>
        <!-- Plain background tasks (a run_in_background Bash, a timer) — same
             markup as before this feature, unchanged: there's nothing more to
             show than the label already here, so they stay static. -->
        <div
          v-else
          class="flex items-start gap-2 text-sm"
        >
          <UIcon
            :name="backgroundTaskIcon(task.taskType)"
            class="mt-0.5 size-4 shrink-0 text-muted"
          />
          <span class="truncate text-default">{{ task.label }}</span>
        </div>
      </li>
    </ul>
  </div>

  <!-- Rendered as a sibling of the `v-if="tasks.length"` root above (not nested
       inside it) so opening a subagent's modal survives the bar itself
       disappearing — the bar only lists RUNNING tasks and only while the turn
       is parked, but the modal reads the retained registry by id and keeps
       working after the task finishes or the bar's own row is gone. -->
  <SubagentModal
    v-if="conversationId"
    :conversation-id="conversationId"
    :task-id="selectedTaskId"
    :open="modalOpen"
    @update:open="modalOpen = $event"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BackgroundTask } from '@shared/streamEvents'
import { backgroundTaskIcon } from '@renderer/utils/backgroundTaskIcon'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import SubagentModal from './SubagentModal.vue'

const props = defineProps<{
  tasks: BackgroundTask[]
  conversationId: string | null
}>()

const collapsed = ref(false)

const headline = computed(() =>
  props.tasks.length === 1
    ? 'Waiting on 1 background task'
    : `Waiting on ${props.tasks.length} background tasks`
)

const backgroundTasksStore = useBackgroundTasksStore()

/** A row is a subagent (Claude Agent/Task, Antigravity invoke_subagent,
 *  kleron_delegate) when its snapshot already carries `subagent`, or the
 *  retained registry has picked it up since this snapshot was taken — reads
 *  the store live so a task that gets identified as a subagent shortly after
 *  the turn parks still becomes clickable. */
function isSubagentTask(task: BackgroundTask): boolean {
  return !!task.subagent || !!backgroundTasksStore.subagentTask(props.conversationId, task.id)
}

// `selectedTaskId` deliberately stays set once a subagent has been opened —
// only `modalOpen` toggles. UModal keeps its content mounted through its
// ~200ms close transition; nulling the id on close would swap the still-
// fading modal to its "no longer tracked" empty state mid-animation.
const selectedTaskId = ref<string | null>(null)
const modalOpen = ref(false)
function openSubagent(taskId: string): void {
  selectedTaskId.value = taskId
  modalOpen.value = true
}
</script>
