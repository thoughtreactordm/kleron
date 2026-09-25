<template>
  <Transition
    enter-active-class="transition duration-150 ease-out"
    enter-from-class="opacity-0 translate-y-2"
    enter-to-class="opacity-100 translate-y-0"
    leave-active-class="transition duration-100 ease-in"
    leave-from-class="opacity-100 translate-y-0"
    leave-to-class="opacity-0 translate-y-2"
  >
    <div
      v-if="open"
      class="mb-2 overflow-hidden rounded-lg border border-default bg-elevated/80 backdrop-blur"
    >
      <!-- Tabs only earn their space once there is a choice to make. -->
      <UTabs
        v-if="availableTasks.length > 1"
        :model-value="taskId ?? undefined"
        :items="tabItems"
        :content="false"
        variant="pill"
        size="xs"
        class="border-b border-default px-2 pt-2"
        :ui="{
          list: 'overflow-x-auto flex-nowrap',
          trigger: 'shrink-0 max-w-48',
          label: 'truncate'
        }"
        @update:model-value="$emit('select', String($event))"
      >
        <template #default="{ item }">
          <UTooltip :text="`${item.label} — ${item.detail}`">
            <span class="truncate">{{ item.label }}</span>
          </UTooltip>
        </template>

        <template
          v-if="historyItems[0].length > 0"
          #list-trailing
        >
          <UDropdownMenu :items="historyItems">
            <UButton
              :label="`History (${historyItems[0].length})`"
              icon="i-lucide-history"
              size="xs"
              color="neutral"
              variant="ghost"
              class="shrink-0"
            />
          </UDropdownMenu>
        </template>
      </UTabs>

      <div class="flex items-start justify-between gap-2 px-3 pt-2.5">
        <SubagentHeaderMeta
          :title="title"
          :role="role"
          :model="model"
          :status-label="statusLabel"
          :status-color="statusColor"
          :is-running="isRunning"
          :duration-label="durationLabel"
        />
        <div class="flex shrink-0 items-center gap-0.5">
          <UButton
            icon="i-lucide-chevron-down"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Minimize subagent drawer"
            @click="$emit('minimize')"
          />
          <UButton
            icon="i-lucide-maximize-2"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Open subagent in a full window"
            @click="$emit('popout')"
          />
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Close subagent drawer"
            @click="$emit('close')"
          />
        </div>
      </div>

      <!-- Capped so the drawer can never crowd out the transcript above it. -->
      <div class="max-h-96 overflow-y-auto px-3 pb-3 pt-2">
        <SubagentDetail
          v-if="task"
          :task="task"
          :steps="steps"
        />
        <p
          v-else
          class="text-sm italic text-muted"
        >
          This subagent is no longer tracked in this session.
        </p>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSubagentStatus, subagentTitle } from '@renderer/composables/useSubagentStatus'
import { splitSubagentTabs, subagentTabDetail } from './subagentTabs'
import SubagentDetail from './SubagentDetail.vue'
import SubagentHeaderMeta from './SubagentHeaderMeta.vue'
import type { BackgroundTask } from '@shared/streamEvents'

/**
 * One subagent's prompt, activity and result, shown in a slide-up drawer
 * anchored above the composer INSIDE the chat panel — rather than the
 * window-blocking modal this replaces. The transcript above and the composer
 * below stay readable and usable while a subagent is being inspected, and
 * because the drawer is physically inside the panel there is no ambiguity
 * about which chat spawned it when several are open in split panels.
 *
 * Purely presentational: the owner (`ChatWaitingBar`) holds the selection and
 * open state via `useSubagentDrawer`, so the drawer survives the waiting bar
 * itself disappearing when the last subagent finishes.
 */
const props = defineProps<{
  open: boolean
  taskId: string | null
  conversationId: string | null
  /** Retained subagents for this conversation — the tab strip's source. */
  availableTasks: BackgroundTask[]
}>()

const emit = defineEmits<{
  select: [taskId: string]
  minimize: []
  popout: []
  close: []
}>()

function emitSelect(id: string): void {
  emit('select', id)
}

const backgroundTasksStore = useBackgroundTasksStore()
const chatStore = useChatStore()

const task = computed(() => backgroundTasksStore.subagentTask(props.conversationId, props.taskId))
const steps = computed(() => backgroundTasksStore.subagentSteps(props.conversationId, props.taskId))

const tabSplit = computed(() => splitSubagentTabs(props.availableTasks, props.taskId))
const tabItems = computed(() =>
  tabSplit.value.tabs.map((t) => ({
    value: t.id,
    label: subagentTitle(t),
    detail: subagentTabDetail(t),
    icon: t.status === 'running' ? 'i-lucide-loader-circle' : 'i-lucide-bot'
  }))
)
const historyItems = computed(() => [
  tabSplit.value.history.map((t) => ({
    label: subagentTitle(t),
    description: subagentTabDetail(t),
    icon:
      t.status === 'failed'
        ? 'i-lucide-circle-x'
        : t.status === 'running'
          ? 'i-lucide-loader-circle'
          : 'i-lucide-check',
    onSelect: () => emitSelect(t.id)
  }))
])

const { title, role, model, statusLabel, statusColor, isRunning, durationLabel } =
  useSubagentStatus(
    () => task.value,
    undefined,
    // The 1s duration clock must stop while the drawer is folded away, exactly
    // as it does for the modal when closed.
    () => props.open,
    () => chatStore.agentActivity.get(props.conversationId ?? '')?.model
  )
</script>
