<template>
  <!-- The drawer sits outside the `v-if="tasks.length"` below: the bar lists only running tasks, but
       the drawer stays open on a finished subagent's result until dismissed. -->
  <ChatSubagentDrawer
    :open="drawer.open.value"
    :task-id="drawer.selectedTaskId.value"
    :conversation-id="conversationId"
    :available-tasks="drawer.tabs.value"
    @select="drawer.select"
    @minimize="drawer.minimize"
    @close="drawer.close"
    @popout="popoutCurrent"
  />

  <div
    v-if="tasks.length || activeCheckRuns.length"
    class="fx-card mb-2 rounded-lg border border-default bg-elevated/40"
  >
    <div
      v-if="tasks.length"
      class="flex items-center gap-1 pr-2"
    >
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left"
        @click="collapsed = !collapsed"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-4 shrink-0 animate-spin text-primary"
        />
        <span class="type-item-title text-highlighted">{{ headline }}</span>
        <span
          v-if="parked"
          class="text-xs text-muted"
          >the agent will continue automatically</span
        >
        <UIcon
          name="i-tabler-chevron-down"
          class="ml-auto size-4 shrink-0 text-muted transition-transform"
          :class="collapsed ? '-rotate-90' : ''"
        />
      </button>
      <!-- A parked turn has no streaming bubble, so the composer's Stop has
           nothing to stop. This ends the wait and the commands behind it. -->
      <UButton
        v-if="parked"
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-tabler-square"
        label="Stop"
        @click="emit('stop')"
      />
      <!-- While a turn runs, the composer's Stop would end that turn too. -->
      <UButton
        v-else-if="offersStopAll"
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-tabler-square"
        label="Stop all"
        @click="conversationId && backgroundTasksStore.stopAllTasks(conversationId)"
      />
      <!-- Delegates run in Kleron, not in the agent's session, so they can be
           running with no turn for the composer's Stop to stop. -->
      <UButton
        v-if="conversationId && !offersStopAll && backgroundTasksStore.hasDelegates(conversationId)"
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-tabler-square"
        label="Stop delegates"
        @click="backgroundTasksStore.stopDelegates(conversationId)"
      />
    </div>
    <ul
      v-if="tasks.length"
      v-show="!collapsed"
      class="flex flex-col gap-1 px-3 pb-2.5"
    >
      <li
        v-for="task in tasks"
        :key="task.id"
        class="group"
      >
        <!-- Subagent rows are clickable — they open the in-panel drawer below
             (prompt, role/model, live activity, result). Plain background tasks
             (a run_in_background Bash, a timer) stay static: there's nothing
             more to show than the label already here. -->
        <div
          v-if="isSubagentTask(task)"
          role="button"
          tabindex="0"
          class="-mx-1.5 flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-left text-sm transition-colors hover:bg-elevated focus-visible:outline-1 focus-visible:outline-primary"
          @click="drawer.toggle(task.id)"
          @keydown.enter.self.prevent="drawer.toggle(task.id)"
          @keydown.space.self.prevent="drawer.toggle(task.id)"
        >
          <UIcon
            :name="backgroundTaskIcon(task.taskType)"
            class="size-4 shrink-0 text-muted"
          />
          <span
            class="min-w-0 truncate"
            :class="
              drawer.isActive(task.id)
                ? 'text-highlighted'
                : task.status === 'queued'
                  ? 'text-muted'
                  : 'text-default'
            "
            >{{ task.label }}</span
          >
          <span
            class="-ms-2 flex-1"
            aria-hidden="true"
          />
          <span class="flex shrink-0 items-center gap-1.5">
            <!-- Hover-only stop leads the trailing cluster so its hidden slot
                 merges into the spacer and badges stay flush right; h-5 keeps
                 row height aligned with plain task rows. -->
            <span
              v-if="conversationId && backgroundTasksStore.canStop(task)"
              class="inline-flex h-5 shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
            >
              <IconButton
                :label="task.taskType === 'delegate' ? 'Stop this delegate' : 'Stop this subagent'"
                icon="i-tabler-square"
                size="xs"
                variant="ghost"
                color="error"
                :loading="backgroundTasksStore.stopping.has(task.id)"
                @click.stop="backgroundTasksStore.stopTask(conversationId, task)"
              />
            </span>
            <DelegateRouteBadge
              v-if="routeOf(task)"
              :route="routeOf(task)!"
            />
            <UBadge
              :label="
                task.status === 'queued'
                  ? task.queuePosition
                    ? `Queued #${task.queuePosition}`
                    : 'Queued'
                  : 'Running'
              "
              :color="task.status === 'queued' ? 'neutral' : 'primary'"
              variant="subtle"
              size="xs"
              :leading-icon="task.status === 'queued' ? 'i-tabler-clock' : 'i-tabler-loader-2'"
              :ui="task.status === 'queued' ? undefined : { leadingIcon: 'animate-spin' }"
            />
            <UIcon
              :name="
                drawer.isActive(task.id)
                  ? 'i-tabler-layout-bottombar-collapse'
                  : 'i-tabler-layout-bottombar-expand'
              "
              class="size-3.5 shrink-0"
              :class="drawer.isActive(task.id) ? 'text-primary' : 'text-dimmed'"
            />
          </span>
        </div>
        <div
          v-else
          class="flex min-w-0 items-center gap-2 py-0.5 text-sm"
        >
          <UIcon
            :name="backgroundTaskIcon(task.taskType)"
            class="size-4 shrink-0 text-muted"
          />
          <span class="min-w-0 flex-1 truncate text-default">{{ task.label }}</span>
          <span
            v-if="conversationId && backgroundTasksStore.canStop(task)"
            class="inline-flex h-5 shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <IconButton
              label="Stop this task"
              icon="i-tabler-square"
              size="xs"
              variant="ghost"
              color="error"
              :loading="backgroundTasksStore.stopping.has(task.id)"
              @click="backgroundTasksStore.stopTask(conversationId, task)"
            />
          </span>
          <DelegateRouteBadge
            v-if="routeOf(task)"
            :route="routeOf(task)!"
          />
          <span class="shrink-0 text-xs tabular-nums text-dimmed">{{
            task.status === 'queued' ? 'Queued' : formatElapsedTimer(now - task.startedAt)
          }}</span>
        </div>
      </li>
    </ul>

    <ul
      v-if="activeCheckRuns.length"
      class="flex flex-col gap-1.5 px-3 py-2"
      :class="tasks.length ? 'border-t border-default/60' : ''"
      data-waiting-checks
    >
      <li
        v-for="run in activeCheckRuns"
        :key="run.id"
        class="flex items-center gap-2 min-w-0"
        :data-waiting-check-run="run.id"
      >
        <UTooltip text="Open in Checks panel">
          <button
            type="button"
            class="inline-flex min-w-0 items-center rounded cursor-pointer hover:opacity-85 transition-opacity focus-visible:outline-1 focus-visible:outline-primary"
            data-checks-badge
            @click="checksStore.openRun(run)"
          >
            <UBadge
              :label="formatWaitingCheckLabel(run)"
              :color="run.status === 'queued' ? 'neutral' : 'info'"
              :leading-icon="run.status === 'queued' ? 'i-tabler-clock' : 'i-tabler-loader-2'"
              variant="subtle"
              size="sm"
              class="max-w-full"
              :ui="{
                label: 'truncate',
                ...(run.status === 'running'
                  ? { leadingIcon: 'animate-spin motion-reduce:animate-none' }
                  : {})
              }"
            />
          </button>
        </UTooltip>

        <span
          v-if="run.status === 'running'"
          class="ml-auto shrink-0 text-xs tabular-nums text-dimmed"
          data-waiting-check-elapsed
        >
          {{ formatElapsedTimer(Math.max(0, now - run.startedAt)) }}
        </span>
        <span
          v-else
          class="ml-auto"
          aria-hidden="true"
        />

        <div
          v-if="canKickBackRun(run)"
          class="inline-flex shrink-0 items-center"
        >
          <UButton
            label="Cancel"
            icon="i-tabler-player-stop"
            size="xs"
            color="neutral"
            variant="ghost"
            class="rounded-r-none"
            :loading="cancellingRunIds.has(run.id)"
            :disabled="cancellingRunIds.has(run.id)"
            data-waiting-check-cancel
            @click="handleCancelCheckRun(run, false)"
          />
          <UDropdownMenu
            :items="cancelCheckMenuItems(run)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-tabler-chevron-down"
              size="xs"
              color="neutral"
              variant="ghost"
              class="-ml-px rounded-l-none px-1"
              aria-label="Cancel options"
              :disabled="cancellingRunIds.has(run.id)"
              data-waiting-check-cancel-menu
            />
          </UDropdownMenu>
        </div>
        <UButton
          v-else
          label="Cancel"
          icon="i-tabler-player-stop"
          size="xs"
          color="neutral"
          variant="ghost"
          class="shrink-0"
          :loading="cancellingRunIds.has(run.id)"
          :disabled="cancellingRunIds.has(run.id)"
          data-waiting-check-cancel
          @click="handleCancelCheckRun(run, false)"
        />
      </li>
    </ul>
  </div>

  <!-- The 'Pop Out' destination: the drawer above is the default way in. It sits beside the bar and
       reads the retained registry by id, so it keeps working after the task finishes or its row is
       gone. -->
  <SubagentModal
    v-if="conversationId"
    :conversation-id="conversationId"
    :task-id="poppedOutTaskId"
    :open="modalOpen"
    @update:open="modalOpen = $event"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CheckRunSummary } from '@shared/checks'
import type { BackgroundTask } from '@shared/streamEvents'
import type { DelegateRouteInfo } from '@shared/delegate/route'
import { formatElapsedTimer } from '@shared/chat/liveActivity'
import { backgroundTaskIcon } from '@renderer/utils/backgroundTaskIcon'
import { notifyError } from '@renderer/utils/notifyError'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useSubagentDrawer } from '@renderer/composables/useSubagentDrawer'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import {
  buildCancelCheckMenuItems,
  canKickBackCheckRun,
  formatWaitingCheckLabel
} from './checkToolCard'
import IconButton from '@renderer/components/shared/IconButton.vue'
import SubagentModal from './SubagentModal.vue'
import ChatSubagentDrawer from './ChatSubagentDrawer.vue'
import DelegateRouteBadge from './DelegateRouteBadge.vue'

const props = defineProps<{
  tasks: BackgroundTask[]
  conversationId: string | null
  /**
   * True when the turn has ended on `turn:waiting` and the CLI will resume by itself. False while
   * the turn is still live and merely has background work in flight, since nothing is being waited
   * on yet.
   */
  parked?: boolean
}>()

const emit = defineEmits<{
  /** Stop a parked turn and the background work it waits on. */
  stop: []
}>()

const collapsed = ref(false)
const cancellingRunIds = ref(new Set<string>())

const backgroundTasksStore = useBackgroundTasksStore()
const checksStore = useChecksStore()
const kanbanStore = useKanbanStore()
const taskBindingsStore = useTaskBindingsStore()

const boundCardIds = computed(() => taskBindingsStore.taskIdsForConversation(props.conversationId))

const activeCheckRuns = computed<CheckRunSummary[]>(() =>
  checksStore.inFlightRunsForConversation(props.conversationId, boundCardIds.value)
)

/** Only when it can keep its word: some agents can't stop a single task. */
const offersStopAll = computed(
  () =>
    !props.parked &&
    props.tasks.some((task) => task.stoppable) &&
    props.tasks.every(backgroundTasksStore.canStop)
)

const now = useSharedNowWhile(
  () => props.tasks.length > 0 || activeCheckRuns.value.some((r) => r.status === 'running')
)

watch(
  activeCheckRuns,
  (runs) => {
    if (runs.some((r) => r.cardId && !kanbanStore.cardByTaskId(r.cardId))) {
      void kanbanStore.ensureLoaded()
    }
  },
  { immediate: true }
)

function canKickBackRun(run: CheckRunSummary): boolean {
  const cardStatus = run.cardId ? kanbanStore.cardByTaskId(run.cardId)?.status : null
  return canKickBackCheckRun(run, cardStatus)
}

function cancelCheckMenuItems(run: CheckRunSummary): ReturnType<typeof buildCancelCheckMenuItems> {
  return buildCancelCheckMenuItems((kickBack) => void handleCancelCheckRun(run, kickBack))
}

async function handleCancelCheckRun(run: CheckRunSummary, kickBack: boolean): Promise<void> {
  if (cancellingRunIds.value.has(run.id)) return
  const next = new Set(cancellingRunIds.value)
  next.add(run.id)
  cancellingRunIds.value = next
  try {
    await checksStore.cancelRun(run.pmRoot, run.id, { kickBack })
  } catch (error) {
    notifyError({
      title: kickBack ? "Couldn't cancel and kick card back" : "Couldn't cancel the check run",
      error
    })
  } finally {
    const after = new Set(cancellingRunIds.value)
    after.delete(run.id)
    cancellingRunIds.value = after
  }
}

const headline = computed(() => {
  const n = props.tasks.length
  const queuedCount = props.tasks.filter((t) => t.status === 'queued').length
  const runningCount = n - queuedCount
  const allSubagents = props.tasks.every((t) => isSubagentTask(t))
  const noun = allSubagents ? 'subagent' : 'background task'
  const pluralize = (count: number): string => (count === 1 ? noun : `${noun}s`)
  if (props.parked) {
    const base = `Waiting on ${n} ${pluralize(n)}`
    return queuedCount > 0 ? `${base} (${queuedCount} queued)` : base
  }
  if (queuedCount === 0) return `${n} ${pluralize(n)} running`
  if (runningCount === 0) return `${queuedCount} ${pluralize(queuedCount)} queued`
  return `${runningCount} ${pluralize(runningCount)} running, ${queuedCount} queued`
})

/**
 * A row is a subagent (Claude Agent/Task, Antigravity invoke_subagent, kleron_delegate) when its
 * snapshot carries `subagent` or the retained registry has since identified it. Reading the store
 * live keeps a task identified after the turn parks clickable.
 */
function isSubagentTask(task: BackgroundTask): boolean {
  return !!task.subagent || !!backgroundTasksStore.subagentTask(props.conversationId, task.id)
}

/** A routed delegate job's route — the retained entry first, since it merges
 *  every event (an escalation's new tier/hops) while the snapshot may lag. */
function routeOf(task: BackgroundTask): DelegateRouteInfo | undefined {
  return backgroundTasksStore.subagentTask(props.conversationId, task.id)?.route ?? task.route
}

// The drawer owns the primary selection. Tabs read the RETAINED registry, not
// `props.tasks` (running-only) — a drawer left open on a finished subagent
// would otherwise lose its own tab, and with it the ability to switch back.
const drawer = useSubagentDrawer(() => backgroundTasksStore.subagentsFor(props.conversationId))

// Open the drawer on a specific subagent when requested (e.g. from ChatSubagentCard)
watch(
  () => backgroundTasksStore.subagentDrawerRequest(props.conversationId)?.nonce,
  (nonce, prevNonce) => {
    if (nonce === undefined || nonce === prevNonce || !props.conversationId) return
    const req = backgroundTasksStore.subagentDrawerRequest(props.conversationId)
    if (req) drawer.show(req.taskId)
  }
)

// Listen for the command-palette "Chat: Toggle Subagent Drawer" action
watch(
  () =>
    props.conversationId
      ? backgroundTasksStore.subagentDrawerToggleSignal(props.conversationId)?.nonce
      : undefined,
  () => {
    if (!props.conversationId) return
    const sig = backgroundTasksStore.subagentDrawerToggleSignal(props.conversationId)
    if (!sig) return
    const targetId = sig.taskId ?? drawer.selectedTaskId.value ?? drawer.tabs.value[0]?.id
    if (targetId) {
      drawer.toggle(targetId)
    }
  }
)

// `poppedOutTaskId` stays set after the modal opens; only `modalOpen` toggles. UModal keeps
// content mounted through its ~200ms close transition, and nulling the id would swap the fading
// modal to its 'no longer tracked' state mid-animation.
const poppedOutTaskId = ref<string | null>(null)
const modalOpen = ref(false)

/** Drawer header's `⤢` — hand the same subagent to the full-window view. */
function popoutCurrent(): void {
  if (!drawer.selectedTaskId.value) return
  poppedOutTaskId.value = drawer.selectedTaskId.value
  modalOpen.value = true
}
</script>
