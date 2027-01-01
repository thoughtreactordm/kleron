<template>
  <div
    ref="root"
    class="@container/agents h-full flex flex-col overflow-hidden"
    data-tour-id="agents"
  >
    <!-- The tab already says Agents, so the header is the search + New Group action. -->
    <PanelHeader>
      <UInput
        v-model="query"
        aria-label="Search agents"
        icon="i-tabler-search"
        placeholder="Search agents..."
        size="sm"
        class="min-w-0 flex-1"
        :ui="{ trailing: 'pointer-events-auto' }"
        @keydown.escape="query = ''"
      >
        <template
          v-if="query"
          #trailing
        >
          <UButton
            icon="i-tabler-x"
            size="2xs"
            variant="ghost"
            color="neutral"
            aria-label="Clear search"
            @click="query = ''"
          />
        </template>
      </UInput>
      <IconButton
        icon="i-tabler-folder-plus"
        label="New group"
        size="sm"
        variant="ghost"
        color="neutral"
        data-agents-new-group
        @click="createNewGroup"
      />
      <template
        v-if="headerSummary"
        #actions
      >
        <span class="text-xs text-muted tabular-nums truncate">
          {{ headerSummary }}
        </span>
      </template>
    </PanelHeader>

    <PanelEmpty
      v-if="totalCount === 0 && visibleGroups.length === 0 && query.trim()"
      icon="i-tabler-search-off"
      :title="noMatchTitle"
      description="Search looks at the chat title, group, agent, model and branch."
    />

    <div
      v-else-if="totalCount === 0 && visibleGroups.length === 0"
      class="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6"
    >
      <UIcon
        name="i-tabler-robot"
        class="size-10 text-dimmed"
      />
      <div>
        <p class="type-item-title text-muted">No agent runs yet</p>
        <p class="text-xs text-dimmed mt-1">
          Send a message to an agent and its run will appear here.
        </p>
      </div>
    </div>

    <div
      v-else
      class="flex-1 min-h-0 overflow-y-auto px-2 py-3 flex flex-col gap-4"
    >
      <!-- Docked wide, the panel becomes an analytical table. It and the list are different trees,
           so the swap is a v-if, not CSS. -->
      <AgentRunTable
        v-if="isWide"
        :relative-now="relativeNow"
        :query="query"
        class="px-1"
        @open-subagent="openSubagentModal"
      />

      <!-- Agents Panel order: Needs input -> Groups -> Ungrouped (Running, Idle, History). -->
      <template v-else>
        <!-- 1. Needs input (always pinned to top; grouped chats show their group pill) -->
        <section
          v-if="needsInputRows.length > 0"
          data-agents-section="needs-input"
          class="flex flex-col gap-0.5"
        >
          <div class="flex items-center justify-between gap-2 px-1 min-h-6">
            <h2 class="flex items-center">
              <span class="type-section-label text-dimmed flex items-center gap-1.5">
                Needs input
                <span class="text-muted tabular-nums">{{ needsInputRows.length }}</span>
              </span>
            </h2>
          </div>
          <AgentRunRow
            v-for="runGroup in needsInputRows"
            :key="runGroup.conversationId"
            :group="runGroup"
            :relative-now="relativeNow"
            :chat-group="chatGroupOf(runGroup.conversationId)"
            :show-group-pill="true"
            :is-dragging="dnd.draggingChatId.value === runGroup.conversationId"
            draggable="true"
            @dragstart="dnd.onChatDragStart($event, runGroup.conversationId)"
            @dragend="dnd.endDrag()"
            @open-subagent="openSubagentModal"
          />
        </section>

        <!-- 2. Pinned Chat Groups (drag-reorderable via useOrderedGroups / useChatGroupDnd) -->
        <section
          v-if="visibleGroups.length > 0"
          data-agents-section="groups"
          class="flex flex-col gap-4"
          @dragover="dnd.onGroupsListDragOver"
          @drop="dnd.onDrop"
        >
          <div
            v-for="(entry, index) in visibleGroups"
            :key="entry.group.id"
            data-agents-group
            :data-chat-group-id="entry.group.id"
            class="flex flex-col gap-0.5"
          >
            <div
              v-if="renamingGroupId === entry.group.id"
              class="flex items-center gap-1 px-1.5 py-0.5"
            >
              <UInput
                ref="renameInputRef"
                v-model="renameDraft"
                size="xs"
                aria-label="Rename group"
                class="flex-1 min-w-0"
                @keydown.enter.prevent="commitRenameGroup(entry.group)"
                @keydown.escape.prevent="cancelRenameGroup"
                @blur="commitRenameGroup(entry.group)"
              />
            </div>

            <ChatGroupHeader
              v-else
              :group="entry.group"
              :chat-count="entry.totalCount"
              :running-count="entry.runningCount"
              :needs-input-count="entry.needsInputCount"
              :can-open-all="allowMultipleChats"
              :draggable="true"
              :is-dragging="dnd.draggingGroupId.value === entry.group.id"
              :is-drop-target="dnd.isChatDropTarget(entry.group.id)"
              :drop-position="dnd.groupDropPosition(index, visibleGroups.length)"
              @dragstart="dnd.onGroupDragStart($event, entry.group.id)"
              @dragend="dnd.endDrag()"
              @dragover="dnd.onGroupHeaderDragOver($event, entry.group.id, index)"
              @drop="dnd.onDrop"
              @toggle="toggleGroup(entry.group.id)"
              @open-all="openAllInGroup(entry.group.id)"
              @new-chat="createChatInGroup(entry.group.id)"
              @rename="startRenameGroup(entry.group)"
              @update-icon="(sel) => updateGroupIcon(entry.group.id, sel)"
              @delete="deleteGroup(entry.group.id)"
            />

            <!-- Collapsed groups stay genuinely collapsed (only Needs input bubbles out above). -->
            <UCollapsible :open="!entry.group.collapsed">
              <template #content>
                <div
                  data-agents-group-body
                  :data-chat-group-id="entry.group.id"
                  class="flex flex-col gap-0.5 rounded-md pt-0.5 transition-colors"
                  :class="
                    dnd.isChatDropTarget(entry.group.id) &&
                    'bg-primary/5 ring-1 ring-inset ring-primary/30'
                  "
                  @dragover="dnd.onGroupBodyDragOver($event, entry.group.id)"
                  @drop="dnd.onDrop"
                >
                  <AgentRunRow
                    v-for="runGroup in entry.rows"
                    :key="runGroup.conversationId"
                    :group="runGroup"
                    :relative-now="relativeNow"
                    :chat-group="entry.group"
                    :is-dragging="dnd.draggingChatId.value === runGroup.conversationId"
                    draggable="true"
                    @dragstart="dnd.onChatDragStart($event, runGroup.conversationId)"
                    @dragend="dnd.endDrag()"
                    @open-subagent="openSubagentModal"
                  />
                  <p
                    v-if="entry.rows.length === 0"
                    class="px-2 py-1 text-xs text-dimmed"
                  >
                    {{
                      entry.needsInputCount > 0
                        ? 'Waiting for input above'
                        : 'Drop chats here or start a new chat'
                    }}
                  </p>
                </div>
              </template>
            </UCollapsible>
          </div>
        </section>

        <!-- 3. Ungrouped (Running, Idle, History) — also a drop target to clear groupId -->
        <div
          v-if="showUngroupedZone"
          data-agents-section="ungrouped"
          class="flex flex-col gap-3 rounded-md transition-colors"
          :class="
            dnd.isChatDropTarget(null) && 'bg-primary/10 ring-1 ring-inset ring-primary/40 p-1 -m-1'
          "
          @dragover="dnd.onUngroupedDragOver"
          @drop="dnd.onDrop"
        >
          <p
            v-if="ungroupedSections.length === 0 && dnd.draggingChatId.value"
            class="px-2 py-2 text-xs text-muted text-center"
          >
            Drop here to ungroup
          </p>

          <section
            v-for="section in ungroupedSections"
            :key="section.key"
            :data-agents-subsection="section.key"
            class="flex flex-col gap-0.5"
          >
            <UCollapsible :open="section.key !== 'history' || !historyCollapsed">
              <div class="flex items-center justify-between gap-2 px-1 min-h-6">
                <h2 class="flex min-w-0 flex-1 items-center">
                  <!-- History collapses to this header alone; caret sits on the right edge. -->
                  <UButton
                    v-if="section.key === 'history'"
                    color="neutral"
                    variant="link"
                    size="xs"
                    :aria-expanded="!historyCollapsed"
                    class="type-section-label text-dimmed gap-1.5 p-0"
                    @click="historyCollapsed = !historyCollapsed"
                  >
                    {{ section.label }}
                    <span class="text-muted tabular-nums">{{ section.count }}</span>
                  </UButton>
                  <span
                    v-else
                    class="type-section-label text-dimmed flex items-center gap-1.5"
                  >
                    {{ section.label }}
                    <span class="text-muted tabular-nums">{{ section.count }}</span>
                  </span>
                </h2>
                <div
                  v-if="section.key === 'history'"
                  class="flex shrink-0 items-center gap-1"
                >
                  <UButton
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    label="Clear"
                    @click="requestClearHistory"
                  />
                  <button
                    type="button"
                    :aria-expanded="!historyCollapsed"
                    aria-label="Toggle History section"
                    class="flex size-5 cursor-pointer items-center justify-center rounded text-dimmed transition-colors hover:text-default focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
                    @click="historyCollapsed = !historyCollapsed"
                  >
                    <UIcon
                      name="i-tabler-chevron-down"
                      class="size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none"
                      :class="historyCollapsed && '-rotate-90'"
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </div>
              <template #content>
                <div class="flex flex-col gap-0.5">
                  <template
                    v-for="block in section.blocks"
                    :key="block.key"
                  >
                    <h3
                      v-if="block.label"
                      class="type-section-label text-dimmed px-1 pt-1.5 pb-0.5"
                    >
                      {{ block.label }}
                    </h3>
                    <AgentRunRow
                      v-for="group in block.groups"
                      :key="group.conversationId"
                      :group="group"
                      :relative-now="relativeNow"
                      :chat-group="null"
                      :is-dragging="dnd.draggingChatId.value === group.conversationId"
                      draggable="true"
                      @dragstart="dnd.onChatDragStart($event, group.conversationId)"
                      @dragend="dnd.endDrag()"
                      @open-subagent="openSubagentModal"
                    />
                  </template>
                  <UButton
                    v-if="section.hidden > 0"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    :label="`Show ${section.hidden} more`"
                    class="self-start"
                    @click="historyLimit += HISTORY_PAGE_SIZE"
                  />
                </div>
              </template>
            </UCollapsible>
          </section>
        </div>
      </template>

      <!-- Jobs a panel ran itself, outside any chat (Prose AI actions) -->
      <section
        v-for="group in detachedGroups"
        :key="group.owner"
        class="flex flex-col gap-1 px-1"
      >
        <h2 class="type-section-label text-dimmed flex items-center gap-1.5">
          {{ group.label }}
          <span class="text-muted tabular-nums">{{ group.tasks.length }}</span>
        </h2>
        <SubagentRow
          v-for="task in group.tasks"
          :key="task.id"
          :task="task"
          :model="displayableModel(task.subagent?.model)"
          :now="now"
          @open="openSubagentModal({ conversationId: group.owner, taskId: task.id })"
        />
      </section>
    </div>

    <SubagentModal
      :conversation-id="selectedConversationId"
      :task-id="selectedSubagentTaskId"
      :open="subagentModalOpen"
      @update:open="subagentModalOpen = $event"
    />

    <WorktreeDiscardDialog
      :open="discardDialogOpen"
      :branch-name="discardTarget?.branch ?? ''"
      @confirm="confirmDiscard"
      @cancel="cancelDiscard"
      @update:open="discardDialogOpen = $event"
    />
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'
import { HISTORY_PAGE_SIZE } from '../agents/runFormat'

// History's collapsed state and revealed count live at module scope, so they survive the panel
// re-mounting (a dock move, a layout switch) for the rest of the session without becoming a
// settings key.
const historyCollapsed = ref(false)
const historyLimit = ref(HISTORY_PAGE_SIZE)
</script>

<script setup lang="ts">
import { computed, nextTick, provide } from 'vue'
import { storeToRefs } from 'pinia'
import { useResizeObserver, useTimestamp } from '@vueuse/core'
import { useOverlay, useToast } from '@nuxt/ui/composables'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatGroupDnd } from '@renderer/composables/useChatGroupDnd'
import { displayableModel, useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { useClearRunHistory } from '@renderer/composables/useClearRunHistory'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import { AGENT_WORKTREE_ACTIONS_KEY } from '../agents/worktreeActionsKey'
import { notifyError } from '@renderer/utils/notifyError'
import { PROSE_AI_OWNER } from '@shared/prose'
import type { ConversationRunGroup } from '@shared/agents/run'
import type { ChatGroup } from '@shared/chatDb'
import { WIDGET_TASK_OWNER_PREFIX, type BackgroundTask } from '@shared/streamEvents'
import { pageHistoryByDay, runGroupMatches } from '../agents/runFormat'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import PanelHeader from './_shared/PanelHeader.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import ChatGroupHeader from '@renderer/components/chat/ChatGroupHeader.vue'
import type { ChatGroupIconSelection } from '@renderer/components/chat/ChatGroupIconPicker.vue'
import AgentRunRow from '../agents/AgentRunRow.vue'
import AgentRunTable from '../agents/AgentRunTable.vue'
import SubagentRow from '../agents/SubagentRow.vue'
import SubagentModal from '@renderer/components/chat/SubagentModal.vue'

// One panel-level discard dialog and action set shared by every row.
const {
  discardDialogOpen,
  discardTarget,
  previewWorktree,
  mergeWorktree,
  openDiscardDialog,
  confirmDiscard,
  cancelDiscard
} = useWorktreeActions()
provide(AGENT_WORKTREE_ACTIONS_KEY, { previewWorktree, mergeWorktree, openDiscardDialog })

// Wide (analytical) mode from 42rem of panel width, the `@2xl` container size.
const WIDE_MIN_REM = 42
const root = ref<HTMLElement>()
const isWide = ref(false)
useResizeObserver(root, ([entry]) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  isWide.value = entry.contentRect.width >= WIDE_MIN_REM * rem
})

const agentRunsStore = useAgentRunsStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()
const overlay = useOverlay()
const toast = useToast()

// Bind to the reactive store getters so live cost/status updates flow through.
const { needsInputGroups, runningGroups, idleGroups, historyGroups } = storeToRefs(agentRunsStore)
const { requestClearHistory } = useClearRunHistory()

const allowMultipleChats = computed(() => settingsStore.get('chat.allowMultipleChats') !== false)

const convById = computed(() => new Map(chatStore.conversations.map((c) => [c.id, c])))
const groupById = computed(() => new Map(chatStore.chatGroups.map((g) => [g.id, g])))

function chatGroupOf(conversationId: string): ChatGroup | null {
  const gid = convById.value.get(conversationId)?.groupId ?? null
  return gid ? (groupById.value.get(gid) ?? null) : null
}

function groupIdOf(conversationId: string): string | null {
  return chatGroupOf(conversationId)?.id ?? null
}

/** Within-section pin sorting: pinned chats first, then newest activity. */
function sortWithPins(rows: ConversationRunGroup[]): ConversationRunGroup[] {
  return [...rows].sort((a, b) => {
    const pa = convById.value.get(a.conversationId)?.pinned ? 1 : 0
    const pb = convById.value.get(b.conversationId)?.pinned ? 1 : 0
    if (pa !== pb) return pb - pa
    const ua = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0
    const ub = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0
    return ub - ua
  })
}

// Fuzzy search over the rows (including their parent group name). Sections and
// counts follow the filtered rows; the header summary stays on everything.
const query = ref('')
function matchesRow(g: ConversationRunGroup): boolean {
  const q = query.value.trim()
  if (!q) return true
  if (runGroupMatches(q, g)) return true
  const parentGroup = chatGroupOf(g.conversationId)
  return parentGroup ? fuzzyScore(q, parentGroup.name) > 0 : false
}

function matching(groups: ConversationRunGroup[]): ConversationRunGroup[] {
  return query.value.trim() ? groups.filter(matchesRow) : groups
}
const noMatchTitle = computed(() => `No agents match "${query.value.trim()}"`)

const DETACHED_LABELS: Record<string, string> = { [PROSE_AI_OWNER]: 'Prose AI' }

function detachedOwnerLabel(owner: string): string {
  if (owner.startsWith(WIDGET_TASK_OWNER_PREFIX)) {
    return `Widget: ${owner.slice(WIDGET_TASK_OWNER_PREFIX.length)}`
  }
  return DETACHED_LABELS[owner] ?? 'Panel jobs'
}

// Subagents with no chat to hang off, grouped by the panel that ran them.
const backgroundTasksStore = useBackgroundTasksStore()
// Which finished conversations had subagents, without loading them. It logs its own failure; rows
// then just load on expand.
void backgroundTasksStore.loadPersistedCounts()
const detachedGroups = computed(() => {
  const groups = new Map<string, BackgroundTask[]>()
  const q = query.value.trim()
  for (const { owner, task } of backgroundTasksStore.detachedSubagents()) {
    if (q && fuzzyScore(q, task.label) === 0) continue
    groups.set(owner, [...(groups.get(owner) ?? []), task])
  }
  return [...groups].map(([owner, tasks]) => ({
    owner,
    label: detachedOwnerLabel(owner),
    tasks: tasks.reverse()
  }))
})
const now = useSharedNowWhile(() =>
  detachedGroups.value.some((g) => g.tasks.some((t) => t.status === 'running'))
)

// Relative times ("3m ago") only change by the minute, so one slow panel-wide clock serves every
// row instead of a 1s tick per row. It also re-buckets History's day subheads when midnight
// passes.
const relativeNow = useTimestamp({ interval: 60_000 })

const needsInputRows = computed(() => sortWithPins(matching(needsInputGroups.value)))

interface GroupEntry {
  group: ChatGroup
  rows: ConversationRunGroup[]
  totalCount: number
  runningCount: number
  needsInputCount: number
}

const visibleGroups = computed<GroupEntry[]>(() => {
  const q = query.value.trim()
  const matchedNeedsInput = matching(needsInputGroups.value)
  const matchedRunning = matching(runningGroups.value)
  const matchedIdle = matching(idleGroups.value)
  const matchedHistory = matching(historyGroups.value)

  const entries: GroupEntry[] = []
  for (const group of chatStore.chatGroups) {
    const inGroup = (r: ConversationRunGroup): boolean => groupIdOf(r.conversationId) === group.id
    const ni = matchedNeedsInput.filter(inGroup)
    const run = matchedRunning.filter(inGroup)
    const idle = matchedIdle.filter(inGroup)
    const hist = matchedHistory.filter(inGroup)
    // Needs-input chats bubble to Section 1 so they are not duplicated in the group body.
    const rows = sortWithPins([...run, ...idle, ...hist])
    const totalCount = ni.length + rows.length
    if (q && totalCount === 0 && fuzzyScore(q, group.name) === 0) continue
    entries.push({
      group,
      rows,
      totalCount,
      runningCount: run.length,
      needsInputCount: ni.length
    })
  }
  return entries
})

interface RunSection {
  key: string
  label: string
  count: number
  /** Rows under optional subheads; only History has more than one, labelled by day. */
  blocks: { key: string; label?: string; groups: ConversationRunGroup[] }[]
  /** Rows held back behind "Show N more". */
  hidden: number
}

function plainSection(key: string, label: string, groups: ConversationRunGroup[]): RunSection {
  return { key, label, count: groups.length, blocks: [{ key, groups }], hidden: 0 }
}

const ungroupedRunning = computed(() =>
  sortWithPins(matching(runningGroups.value).filter((g) => groupIdOf(g.conversationId) === null))
)
const ungroupedIdle = computed(() =>
  sortWithPins(matching(idleGroups.value).filter((g) => groupIdOf(g.conversationId) === null))
)
const ungroupedHistory = computed(() =>
  sortWithPins(matching(historyGroups.value).filter((g) => groupIdOf(g.conversationId) === null))
)

const historySection = computed<RunSection>(() => {
  const groups = ungroupedHistory.value
  const base = { key: 'history', label: 'History', count: groups.length }
  const { days, hidden } = pageHistoryByDay(groups, historyLimit.value, relativeNow.value)
  return { ...base, blocks: days.map((d) => ({ ...d, groups: d.items })), hidden }
})

const ungroupedSections = computed(() =>
  [
    plainSection('running', 'Running', ungroupedRunning.value),
    plainSection('idle', 'Idle', ungroupedIdle.value),
    historySection.value
  ].filter((s) => s.count > 0)
)

const dnd = useChatGroupDnd({
  groups: () => chatStore.chatGroups,
  chatIdsInGroup: (groupId) => {
    const all = [
      ...needsInputGroups.value,
      ...runningGroups.value,
      ...idleGroups.value,
      ...historyGroups.value
    ]
    return all.filter((r) => groupIdOf(r.conversationId) === groupId).map((r) => r.conversationId)
  },
  onReorderGroups: async (orderedIds) => {
    try {
      await chatStore.reorderGroups(orderedIds, 'space')
    } catch (e) {
      notifyError({ title: "Couldn't reorder chat groups", error: e })
    }
  },
  onMoveChat: async (conversationId, groupId) => {
    try {
      await chatStore.setConversationGroup(conversationId, groupId)
    } catch (e) {
      notifyError({ title: "Couldn't move chat to group", error: e })
    }
  }
})

const showUngroupedZone = computed(
  () => ungroupedSections.value.length > 0 || dnd.draggingChatId.value !== null
)

const totalCount = computed(
  () =>
    needsInputRows.value.length +
    visibleGroups.value.reduce((n, g) => n + g.rows.length, 0) +
    ungroupedSections.value.reduce((n, s) => n + s.count, 0) +
    detachedGroups.value.reduce((n, g) => n + g.tasks.length, 0)
)

// What's happening now, not a sum of everything listed. Zero parts are hidden.
const headerSummary = computed(() =>
  [
    runningGroups.value.length && `${runningGroups.value.length} running`,
    needsInputGroups.value.length &&
      `${needsInputGroups.value.length} ${needsInputGroups.value.length === 1 ? 'needs' : 'need'} input`
  ]
    .filter(Boolean)
    .join(' · ')
)

async function createNewGroup(): Promise<void> {
  try {
    const { default: NewChatGroupModal } =
      await import('@renderer/components/chat/NewChatGroupModal.vue')
    const result = (await overlay.create(NewChatGroupModal, { destroyOnClose: true }).open()) as
      import('@renderer/components/chat/NewChatGroupModal.vue').NewChatGroupResult | null
    if (!result?.name.trim()) return
    const created = await chatStore.createGroup(
      {
        name: result.name.trim(),
        iconKind: result.iconKind,
        iconValue: result.iconValue,
        color: result.color
      },
      'space'
    )
    if (created) {
      toast.add({
        title: `Created group "${created.name}"`,
        icon: 'i-tabler-folder-plus',
        color: 'success'
      })
    }
  } catch (e) {
    notifyError({ title: "Couldn't create chat group", error: e })
  }
}

async function toggleGroup(groupId: string): Promise<void> {
  try {
    await chatStore.toggleGroupCollapsed(groupId, 'space')
  } catch (e) {
    notifyError({ title: "Couldn't toggle chat group", error: e })
  }
}

async function openAllInGroup(groupId: string): Promise<void> {
  try {
    await layoutStore.openChatGroup(groupId)
  } catch (e) {
    notifyError({ title: "Couldn't open chat group", error: e })
  }
}

async function createChatInGroup(groupId: string): Promise<void> {
  try {
    const convId = await chatStore.createConversation()
    if (!convId) return
    await chatStore.setConversationGroup(convId, groupId)
    await layoutStore.openConversationInGroup(convId, groupId)
  } catch (e) {
    notifyError({ title: "Couldn't create chat in group", error: e })
  }
}

async function updateGroupIcon(groupId: string, selection: ChatGroupIconSelection): Promise<void> {
  try {
    await chatStore.updateGroup(groupId, selection, 'space')
  } catch (e) {
    notifyError({ title: "Couldn't update group icon", error: e })
  }
}

async function deleteGroup(groupId: string): Promise<void> {
  try {
    await chatStore.deleteGroup(groupId, 'space')
  } catch (e) {
    notifyError({ title: "Couldn't delete chat group", error: e })
  }
}

// Inline group rename (defers focus past dropdown/context-menu close restoration).
const renamingGroupId = ref<string | null>(null)
const renameDraft = ref('')
const renameInputRef = ref<
  { inputRef?: HTMLInputElement }[] | { inputRef?: HTMLInputElement } | null
>(null)

function startRenameGroup(group: ChatGroup): void {
  renamingGroupId.value = group.id
  renameDraft.value = group.name
  void nextTick(() => {
    setTimeout(() => {
      const target = Array.isArray(renameInputRef.value)
        ? renameInputRef.value[0]
        : renameInputRef.value
      target?.inputRef?.focus()
      target?.inputRef?.select()
    }, 0)
  })
}

function cancelRenameGroup(): void {
  renamingGroupId.value = null
  renameDraft.value = ''
}

async function commitRenameGroup(group: ChatGroup): Promise<void> {
  if (renamingGroupId.value !== group.id) return
  const next = renameDraft.value.trim()
  renamingGroupId.value = null
  renameDraft.value = ''
  if (!next || next === group.name) return
  try {
    await chatStore.updateGroup(group.id, { name: next }, 'space')
  } catch (e) {
    notifyError({ title: "Couldn't rename chat group", error: e })
  }
}

// The id stays set on close so the modal doesn't flash empty during its close transition.
const selectedConversationId = ref<string | null>(null)
const selectedSubagentTaskId = ref<string | null>(null)
const subagentModalOpen = ref(false)

function openSubagentModal(payload: { conversationId: string; taskId: string }): void {
  selectedConversationId.value = payload.conversationId
  selectedSubagentTaskId.value = payload.taskId
  subagentModalOpen.value = true
}
</script>
