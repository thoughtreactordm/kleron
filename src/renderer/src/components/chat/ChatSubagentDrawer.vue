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
        variant="link"
        color="neutral"
        size="xs"
        class="border-b border-default px-2 py-1.5"
        :ui="{
          list: 'overflow-x-auto flex-nowrap border-b-0 gap-1.5',
          indicator: 'hidden',
          trigger:
            'shrink-0 max-w-48 rounded-md ring ring-inset ring-accented bg-elevated/60 px-2 py-1 text-muted hover:bg-elevated hover:text-default data-[state=active]:ring-primary data-[state=active]:bg-default data-[state=active]:text-highlighted',
          label: 'truncate'
        }"
        @update:model-value="$emit('select', String($event))"
      >
        <template #leading="{ item }">
          <UIcon
            :name="item.icon"
            class="size-3.5 shrink-0"
            :class="{
              'animate-spin text-primary': item.status === 'running',
              'text-success': item.status === 'done',
              'text-error': item.status === 'failed'
            }"
          />
        </template>

        <template #default="{ item }">
          <UTooltip :text="`${item.label} — ${item.detail}`">
            <span class="truncate">{{ item.label }}</span>
          </UTooltip>
        </template>

        <template
          v-if="tabSplit.history.length > 0"
          #list-trailing
        >
          <UPopover
            v-model:open="historyOpen"
            :modal="false"
            :content="{ align: 'end', sideOffset: 4 }"
            :ui="{ content: 'w-80 p-0 overflow-hidden' }"
          >
            <UButton
              :label="`History (${tabSplit.history.length})`"
              icon="i-tabler-history"
              size="xs"
              color="neutral"
              variant="ghost"
              class="shrink-0"
            />
            <template #content>
              <UCommandPalette
                v-model:search-term="historySearch"
                :groups="historyGroups"
                :loading="historyRefreshing"
                placeholder="Search subagent history…"
                preserve-group-order
                :fuse="historyFuse"
                :ui="{
                  root: 'max-h-72',
                  input: '[&>input]:text-xs',
                  viewport: `max-h-56 ${historyListClass}`,
                  item: 'py-1.5'
                }"
                @update:model-value="onHistorySelect"
              >
                <template #empty>
                  <div class="py-5 text-center text-xs text-muted">No matching subagents</div>
                </template>
              </UCommandPalette>
            </template>
          </UPopover>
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
            icon="i-tabler-chevron-down"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Minimize subagent drawer"
            @click="$emit('minimize')"
          />
          <UButton
            icon="i-tabler-arrows-maximize"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Open subagent in a full window"
            @click="$emit('popout')"
          />
          <UButton
            icon="i-tabler-x"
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
import { computed, ref, watch } from 'vue'
import type { CommandPaletteItem } from '@nuxt/ui'
import { paletteFuse, usePaletteGroups } from '@renderer/composables/usePaletteGroups'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import {
  useSubagentStatus,
  subagentTitle,
  SUBAGENT_STATUS_ICONS,
  subagentStatus
} from '@renderer/composables/useSubagentStatus'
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
    detail: subagentTabDetail(t, chatStore.modelLabel),
    icon: SUBAGENT_STATUS_ICONS[subagentStatus(t)],
    status: subagentStatus(t)
  }))
)
const historyOpen = ref(false)
const historySearch = ref('')
watch(historyOpen, (isOpen) => {
  if (!isOpen) historySearch.value = ''
})

function formatDuration(startedAt?: number, finishedAt?: number): string | undefined {
  if (!startedAt || !finishedAt || finishedAt < startedAt) return undefined
  const s = Math.round((finishedAt - startedAt) / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  return rem ? `${m}m ${rem}s` : `${m}m`
}

interface SubagentHistoryItem extends CommandPaletteItem {
  taskId: string
}

const historyFuse = paletteFuse(['label', 'description'])

const {
  groups: historyGroups,
  refreshing: historyRefreshing,
  listClass: historyListClass
} = usePaletteGroups<CommandPaletteItem>({
  open: () => historyOpen.value,
  view: [() => historySearch.value],
  build: () => [
    {
      id: 'history',
      label: `Earlier runs (${tabSplit.value.history.length})`,
      items: tabSplit.value.history.map((t) => {
        const parts = [subagentTabDetail(t, chatStore.modelLabel)]
        const dur = formatDuration(t.startedAt, t.finishedAt)
        if (dur) parts.push(dur)
        if (t.route?.tier) parts.push(`${t.route.tier} tier`)
        return {
          label: subagentTitle(t),
          description: parts.filter(Boolean).join(' · '),
          icon: SUBAGENT_STATUS_ICONS[subagentStatus(t)],
          taskId: t.id
        }
      })
    }
  ]
})

function onHistorySelect(item: unknown): void {
  const picked = item as SubagentHistoryItem | undefined
  if (!picked?.taskId) return
  emitSelect(picked.taskId)
  historyOpen.value = false
}

const { title, role, model, statusLabel, statusColor, isRunning, durationLabel } =
  useSubagentStatus(
    () => task.value,
    undefined,
    // The 1s duration clock must stop while the drawer is folded away, exactly
    // as it does for the modal when closed.
    () => props.open,
    () => chatStore.agentActivity.get(props.conversationId ?? '')?.model,
    chatStore.modelLabel
  )
</script>
