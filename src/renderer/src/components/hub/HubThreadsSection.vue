<template>
  <!-- Unified Hub Left Strip top section: quick Hub actions (New chat, New project, Needs you),
       active Missions, and Hub Chats & Groups promoted out of the mid-window chat drawer. -->
  <div
    class="flex flex-col gap-4"
    data-hub-threads-section
  >
    <!-- Quick Hub Actions -->
    <div
      class="flex flex-col gap-0.5"
      data-hub-quick-actions
    >
      <UButton
        variant="ghost"
        color="neutral"
        size="sm"
        icon="i-tabler-edit"
        label="New chat"
        data-hub-action="new-chat"
        class="w-full justify-start rounded-lg px-2 py-1.5 text-sm font-normal"
        :class="
          isNewChatActive
            ? 'bg-elevated/80 text-highlighted'
            : 'text-toned hover:bg-elevated/60 hover:text-default'
        "
        @click="onNewChat"
      />
      <UButton
        variant="ghost"
        color="neutral"
        size="sm"
        icon="i-tabler-plus"
        label="New project"
        data-hub-action="new-project"
        class="w-full justify-start rounded-lg px-2 py-1.5 text-sm font-normal"
        :class="
          newProject.isOpen.value
            ? 'bg-elevated/80 text-highlighted'
            : 'text-toned hover:bg-elevated/60 hover:text-default'
        "
        @click="onNewProject"
      />
      <UButton
        v-if="needsYou.length > 0"
        variant="ghost"
        color="warning"
        size="sm"
        icon="i-tabler-inbox"
        data-hub-action="needs-you"
        class="w-full justify-start rounded-lg px-2 py-1.5 text-sm font-normal text-warning"
        :class="sideChat.target.value?.kind === 'queue' ? 'bg-warning/10' : 'hover:bg-warning/10'"
        @click="sideChat.openQueue()"
      >
        <span class="min-w-0 flex-1 truncate text-start">Needs you</span>
        <template #trailing>
          <span
            class="ms-auto font-mono text-xs tabular-nums"
            data-hub-needs-you-count
            >{{ needsYou.length }}</span
          >
        </template>
      </UButton>
    </div>

    <!-- Active Missions -->
    <section
      v-if="activeMissions.length > 0"
      aria-label="Missions"
      class="flex flex-col gap-1"
      data-hub-missions-section
    >
      <p class="type-section-label px-2 text-muted">Missions</p>
      <div class="flex flex-col gap-0.5">
        <UButton
          v-for="mission in activeMissions"
          :key="mission.id"
          variant="ghost"
          color="neutral"
          size="sm"
          :data-hub-mission-row="mission.id"
          class="w-full justify-start rounded-lg px-2 py-1.5 text-sm font-normal"
          :class="
            isMissionActive(mission)
              ? 'bg-elevated/80 text-highlighted'
              : 'text-toned hover:bg-elevated/60 hover:text-default'
          "
          @click="selectHubConversation(mission.conversationId)"
        >
          <template #leading>
            <UIcon
              name="i-tabler-target-arrow"
              class="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
          </template>
          <span class="min-w-0 flex-1 truncate text-start">{{ mission.title }}</span>
          <template #trailing>
            <span
              v-if="missionNeedsAttention(mission)"
              role="status"
              aria-label="Needs attention"
              :data-hub-mission-warning="mission.id"
              class="ms-auto size-1.5 shrink-0 rounded-full bg-warning"
            />
          </template>
        </UButton>
      </div>
    </section>

    <!-- Reusable Hub Chat Row -->
    <DefineChatRow v-slot="{ conv }">
      <UContextMenu
        :items="contextMenuItems(conv)"
        :modal="false"
        :content="{ onCloseAutoFocus: handleContextCloseAutoFocus }"
      >
        <div
          :data-hub-chat-item="conv.id"
          draggable="true"
          class="group relative flex items-center gap-1 rounded-lg px-2 py-1 text-sm transition-colors"
          :class="[
            isChatActive(conv.id)
              ? 'bg-elevated/80 text-highlighted'
              : 'text-toned hover:bg-elevated/60 hover:text-default',
            dnd.draggingChatId.value === conv.id && 'opacity-40'
          ]"
          @dragstart="dnd.onChatDragStart($event, conv.id)"
          @dragend="dnd.endDrag()"
        >
          <div
            v-if="editingId === conv.id"
            class="flex min-w-0 flex-1 items-center py-0.5"
            @click.stop
            @dragstart.stop.prevent
          >
            <UInput
              ref="editInputRef"
              v-model="editTitle"
              size="xs"
              aria-label="Chat title"
              data-hub-chat-rename-input
              class="min-w-0 flex-1"
              @keydown.enter.prevent="commitEdit"
              @keydown.escape.prevent.stop="cancelEdit"
              @blur="commitEdit"
            />
          </div>

          <button
            v-else
            type="button"
            :data-hub-chat-row="conv.id"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded text-start focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
            @click="selectHubConversation(conv.id)"
            @dblclick.stop="startEdit(conv.id)"
          >
            <span
              v-if="isConvNeedsInput(conv.id)"
              role="status"
              aria-label="Needs input"
              class="size-1.5 shrink-0 rounded-full bg-warning"
            />
            <span
              v-else-if="isConvRunning(conv.id)"
              role="status"
              aria-label="Running"
              class="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
            />
            <UIcon
              v-else-if="conv.pinned"
              name="i-tabler-pin"
              class="size-3 shrink-0 text-primary"
              aria-label="Pinned"
            />
            <span class="min-w-0 flex-1 truncate">{{ conv.title }}</span>
          </button>

          <div
            v-if="editingId !== conv.id"
            class="flex shrink-0 items-center transition-opacity"
            :class="
              confirmDeleteId === conv.id
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            "
          >
            <template v-if="confirmDeleteId === conv.id">
              <UButton
                icon="i-tabler-check"
                label="Delete?"
                variant="ghost"
                color="error"
                size="xs"
                :data-hub-chat-confirm-delete="conv.id"
                @click.stop="onDelete(conv.id)"
              />
              <UButton
                icon="i-tabler-x"
                variant="ghost"
                color="neutral"
                size="xs"
                square
                aria-label="Cancel delete"
                @click.stop="confirmDeleteId = null"
              />
            </template>
            <template v-else>
              <UButton
                :icon="conv.pinned ? 'i-tabler-pin-off' : 'i-tabler-pin'"
                variant="ghost"
                color="neutral"
                size="xs"
                square
                :aria-label="conv.pinned ? 'Unpin chat' : 'Pin chat'"
                :data-hub-chat-pin="conv.id"
                @click.stop="chatStore.togglePin(conv.id)"
              />
              <UButton
                icon="i-tabler-trash"
                variant="ghost"
                color="neutral"
                size="xs"
                square
                aria-label="Delete chat"
                :data-hub-chat-delete="conv.id"
                @click.stop="confirmDeleteId = conv.id"
              />
            </template>
          </div>
        </div>
      </UContextMenu>
    </DefineChatRow>

    <!-- Hub Chats & Groups -->
    <section
      aria-label="Chats"
      class="flex flex-col gap-1"
      data-hub-chats-section
    >
      <div class="flex items-center gap-1 px-2">
        <button
          type="button"
          :aria-expanded="!chatsCollapsed"
          data-hub-chats-collapse
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded text-start text-muted transition-colors hover:text-default focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
          @click="chatsCollapsed = !chatsCollapsed"
        >
          <span class="type-section-label">Chats</span>
          <UIcon
            :name="chatsCollapsed ? 'i-tabler-chevron-right' : 'i-tabler-chevron-down'"
            class="size-3.5 shrink-0 text-dimmed"
            aria-hidden="true"
          />
        </button>

        <div class="flex shrink-0 items-center gap-0.5">
          <IconButton
            icon="i-tabler-search"
            label="Filter chats"
            variant="ghost"
            color="neutral"
            size="xs"
            square
            data-hub-chats-search-toggle
            :class="searchOpen && 'bg-elevated/80 text-highlighted'"
            @click="toggleSearch"
          />
          <IconButton
            icon="i-tabler-folder-plus"
            label="New chat group"
            variant="ghost"
            color="neutral"
            size="xs"
            square
            data-hub-chats-new-group
            @click="createNewGroup"
          />
        </div>
      </div>

      <template v-if="!chatsCollapsed">
        <div
          v-if="searchOpen"
          class="px-1 pb-0.5"
        >
          <UInput
            ref="searchInputRef"
            v-model="query"
            aria-label="Filter chats"
            icon="i-tabler-search"
            placeholder="Filter chats…"
            size="xs"
            variant="soft"
            data-hub-chats-search
            class="w-full"
            :ui="{ trailing: 'pointer-events-auto' }"
            @keydown.escape="onSearchEscape"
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
                aria-label="Clear filter"
                @click="query = ''"
              />
            </template>
          </UInput>
        </div>

        <p
          v-if="isSearching && visibleGroups.length === 0 && filteredUngrouped.length === 0"
          class="px-2 py-1 text-xs text-dimmed"
          data-hub-chats-empty-search
        >
          No chats match "{{ query.trim() }}"
        </p>

        <template v-else-if="listed.length > 0 || visibleGroups.length > 0">
          <!-- Hub Chat Groups -->
          <div
            v-if="visibleGroups.length > 0"
            data-hub-chat-groups
            class="flex flex-col gap-1.5"
            @dragover="dnd.onGroupsListDragOver"
            @drop="dnd.onDrop"
          >
            <div
              v-for="(entry, index) in visibleGroups"
              :key="entry.group.id"
              :data-hub-chat-group="entry.group.id"
              class="flex flex-col gap-0.5"
            >
              <div
                v-if="renamingGroupId === entry.group.id"
                class="flex items-center gap-1 px-1.5 py-0.5"
              >
                <UInput
                  ref="renameGroupInputRef"
                  v-model="renameGroupDraft"
                  size="xs"
                  aria-label="Rename group"
                  class="min-w-0 flex-1"
                  @keydown.enter.prevent="commitRenameGroup(entry.group)"
                  @keydown.escape.prevent.stop="cancelRenameGroup"
                  @blur="commitRenameGroup(entry.group)"
                />
              </div>

              <ChatGroupHeader
                v-else
                :group="entry.group"
                :chat-count="entry.conversations.length"
                :running-count="entry.runningCount"
                :needs-input-count="entry.needsInputCount"
                :collapsed="isSearching ? false : entry.group.collapsed"
                :can-open-all="false"
                :draggable="true"
                :is-dragging="dnd.draggingGroupId.value === entry.group.id"
                :is-drop-target="dnd.isChatDropTarget(entry.group.id)"
                :drop-position="dnd.groupDropPosition(index, visibleGroups.length)"
                @dragstart="dnd.onGroupDragStart($event, entry.group.id)"
                @dragend="dnd.endDrag()"
                @dragover="dnd.onGroupHeaderDragOver($event, entry.group.id, index)"
                @drop="dnd.onDrop"
                @toggle="toggleGroup(entry.group.id)"
                @new-chat="createChatInGroup(entry.group.id)"
                @rename="startRenameGroup(entry.group)"
                @update-icon="(sel) => updateGroupIcon(entry.group.id, sel)"
                @delete="deleteGroup(entry.group.id)"
              />

              <div
                v-if="isSearching || !entry.group.collapsed"
                :data-hub-chat-group-body="entry.group.id"
                class="flex flex-col gap-0.5 rounded-md ps-2 transition-colors"
                :class="
                  dnd.isChatDropTarget(entry.group.id) &&
                  'bg-primary/5 ring-1 ring-inset ring-primary/30'
                "
                @dragover="dnd.onGroupBodyDragOver($event, entry.group.id)"
                @drop="dnd.onDrop"
              >
                <ReuseChatRow
                  v-for="conv in entry.conversations"
                  :key="conv.id"
                  :conv="conv"
                />
                <p
                  v-if="entry.conversations.length === 0"
                  class="px-2 py-0.5 text-xs text-dimmed"
                >
                  Drop chats here
                </p>
              </div>
            </div>
          </div>

          <!-- Ungrouped Hub Chats -->
          <div
            v-if="showUngroupedZone"
            data-hub-chats-ungrouped
            class="flex flex-col gap-0.5 rounded-md transition-colors"
            :class="
              dnd.isChatDropTarget(null) &&
              'bg-primary/10 ring-1 ring-inset ring-primary/40 p-1 -m-1'
            "
            @dragover="dnd.onUngroupedDragOver"
            @drop="dnd.onDrop"
          >
            <p
              v-if="filteredUngrouped.length === 0 && dnd.draggingChatId.value"
              class="px-2 py-1.5 text-center text-xs text-muted"
            >
              Drop here to ungroup
            </p>
            <ReuseChatRow
              v-for="conv in displayedUngrouped"
              :key="conv.id"
              :conv="conv"
            />
            <UButton
              v-if="!isSearching && hiddenUngroupedCount > 0"
              variant="ghost"
              color="neutral"
              size="xs"
              data-hub-chats-show-more
              class="w-full justify-start rounded-lg px-2 text-xs text-muted hover:text-default"
              @click="showAllUngrouped = true"
            >
              Show {{ hiddenUngroupedCount }} more
            </UButton>
            <UButton
              v-else-if="
                !isSearching && showAllUngrouped && filteredUngrouped.length > PREVIEW_LIMIT
              "
              variant="ghost"
              color="neutral"
              size="xs"
              data-hub-chats-show-less
              class="w-full justify-start rounded-lg px-2 text-xs text-muted hover:text-default"
              @click="showAllUngrouped = false"
            >
              Show less
            </UButton>
          </div>
        </template>

        <p
          v-else
          class="px-2 py-0.5 text-xs text-dimmed"
          data-hub-chats-empty
        >
          No recent chats yet
        </p>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import { useOverlay, useToast } from '@nuxt/ui/composables'
import type { ContextMenuItem } from '@nuxt/ui'
import ChatGroupHeader from '@renderer/components/chat/ChatGroupHeader.vue'
import type { ChatGroupIconSelection } from '@renderer/components/chat/ChatGroupIconPicker.vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useChatGroupDnd } from '@renderer/composables/useChatGroupDnd'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useMissionsStore } from '@renderer/stores/missions'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { notifyError } from '@renderer/utils/notifyError'
import { previewPlainText } from '@renderer/utils/previewMarkdown'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'
import type { MissionWithMilestones } from '@shared/missions'

const PREVIEW_LIMIT = 5

const [DefineChatRow, ReuseChatRow] = createReusableTemplate<{ conv: ConversationSummary }>()

const chatStore = useChatStore()
const missionsStore = useMissionsStore()
const agentRunsStore = useAgentRunsStore()
const backgroundTasksStore = useBackgroundTasksStore()
const newProject = useHubNewProject()
const sideChat = useHubSideChat()
const needsYou = useNeedsYou()
const overlay = useOverlay()
const toast = useToast()

const chatsCollapsed = ref(false)
const searchOpen = ref(false)
const query = ref('')
const showAllUngrouped = ref(false)
const searchInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

const isSearching = computed(() => query.value.trim().length > 0)

const isNewChatActive = computed(
  () => !newProject.isOpen.value && !chatStore.hubConversationId && !missionsStore.missionDraftMode
)

const activeMissions = computed(() =>
  missionsStore.missions.filter((m) => m.status !== 'completed')
)

function missionNeedsAttention(mission: MissionWithMilestones): boolean {
  return (
    mission.status === 'interrupted' ||
    mission.status === 'paused' ||
    mission.status === 'failed' ||
    mission.milestones.some((ms) => ms.status === 'needs-you')
  )
}

function isMissionActive(mission: MissionWithMilestones): boolean {
  return !newProject.isOpen.value && chatStore.hubConversationId === mission.conversationId
}

function isChatActive(conversationId: string): boolean {
  return !newProject.isOpen.value && chatStore.hubConversationId === conversationId
}

function onNewChat(): void {
  newProject.close()
  missionsStore.cancelMissionDraftMode()
  chatStore.setSidebarOpen(false)
  chatStore.startNewChat()
}

function onNewProject(): void {
  newProject.open()
}

async function selectHubConversation(conversationId: string): Promise<void> {
  if (editingId.value === conversationId) return
  newProject.close()
  missionsStore.cancelMissionDraftMode()
  chatStore.setSidebarOpen(false)
  try {
    await chatStore.switchConversation(conversationId)
  } catch (err) {
    notifyError({ title: "Couldn't open that chat", error: err })
  }
}

async function toggleSearch(): Promise<void> {
  if (searchOpen.value) {
    searchOpen.value = false
    query.value = ''
    return
  }
  chatsCollapsed.value = false
  searchOpen.value = true
  await nextTick()
  searchInputRef.value?.inputRef?.focus()
}

function onSearchEscape(e: KeyboardEvent): void {
  e.preventDefault()
  e.stopPropagation()
  if (query.value) {
    query.value = ''
    return
  }
  searchOpen.value = false
}

const listed = computed(() => chatStore.sortedHubConversations)
const activeGroups = computed(() => chatStore.hubChatGroups)
const groupIdSet = computed(() => new Set(activeGroups.value.map((g) => g.id)))

function groupIdOf(conv: ConversationSummary): string | null {
  return conv.groupId && groupIdSet.value.has(conv.groupId) ? conv.groupId : null
}

function matchesConv(conv: ConversationSummary, groupName?: string): boolean {
  const q = query.value.trim()
  if (!q) return true
  if (fuzzyScore(q, conv.title) > 0) return true
  const preview = previewPlainText(conv.lastMessagePreview)
  if (preview && fuzzyScore(q, preview) > 0) return true
  return groupName ? fuzzyScore(q, groupName) > 0 : false
}

function sortPinnedFirst(convs: ConversationSummary[]): ConversationSummary[] {
  return [...convs].sort((a, b) => {
    const pa = a.pinned ? 1 : 0
    const pb = b.pinned ? 1 : 0
    if (pa !== pb) return pb - pa
    return b.updatedAt - a.updatedAt
  })
}

function isConvRunning(convId: string): boolean {
  return (
    agentRunsStore.byConversationId(convId)?.status === 'running' ||
    chatStore.getSessionStatus(convId) === 'streaming'
  )
}

function isConvNeedsInput(convId: string): boolean {
  return chatStore.conversationsNeedingInput.includes(convId)
}

interface HubGroupEntry {
  group: ChatGroup
  conversations: ConversationSummary[]
  runningCount: number
  needsInputCount: number
}

const visibleGroups = computed<HubGroupEntry[]>(() => {
  const q = query.value.trim()
  const entries: HubGroupEntry[] = []
  for (const group of activeGroups.value) {
    const members = sortPinnedFirst(
      listed.value.filter((c) => groupIdOf(c) === group.id && matchesConv(c, group.name))
    )
    if (q && members.length === 0 && fuzzyScore(q, group.name) === 0) continue
    const runningCount = members.filter((c) => isConvRunning(c.id)).length
    const needsInputCount = members.filter((c) => isConvNeedsInput(c.id)).length
    entries.push({ group, conversations: members, runningCount, needsInputCount })
  }
  return entries
})

const filteredUngrouped = computed(() =>
  sortPinnedFirst(listed.value.filter((c) => groupIdOf(c) === null && matchesConv(c)))
)

const displayedUngrouped = computed(() => {
  if (isSearching.value || showAllUngrouped.value) return filteredUngrouped.value
  return filteredUngrouped.value.slice(0, PREVIEW_LIMIT)
})

const hiddenUngroupedCount = computed(() =>
  Math.max(0, filteredUngrouped.value.length - displayedUngrouped.value.length)
)

const dnd = useChatGroupDnd({
  groups: () => activeGroups.value,
  chatIdsInGroup: (groupId) =>
    listed.value.filter((c) => groupIdOf(c) === groupId).map((c) => c.id),
  onReorderGroups: async (orderedIds) => {
    try {
      await chatStore.reorderGroups(orderedIds, 'hub')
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
  () => filteredUngrouped.value.length > 0 || dnd.draggingChatId.value !== null
)

const confirmDeleteId = ref<string | null>(null)
let confirmTimer: ReturnType<typeof setTimeout> | null = null

watch(confirmDeleteId, (id) => {
  if (confirmTimer) clearTimeout(confirmTimer)
  if (id) {
    confirmTimer = setTimeout(() => {
      confirmDeleteId.value = null
    }, 3000)
  }
})

onUnmounted(() => {
  if (confirmTimer) clearTimeout(confirmTimer)
})

function onDelete(conversationId: string): void {
  confirmDeleteId.value = null
  void chatStore.deleteConversation(conversationId)
  agentRunsStore.dropConversation(conversationId)
  backgroundTasksStore.dropConversation(conversationId)
}

const editingId = ref<string | null>(null)
const editTitle = ref('')
const editInputRef = ref<
  { inputRef?: HTMLInputElement }[] | { inputRef?: HTMLInputElement } | null
>(null)

let suppressCloseAutoFocus = false
function handleContextCloseAutoFocus(e: Event): void {
  if (!suppressCloseAutoFocus) return
  suppressCloseAutoFocus = false
  e.preventDefault()
}

async function startEdit(conversationId: string): Promise<void> {
  const conv = chatStore.summaryOf(conversationId)
  if (!conv) return
  editTitle.value = conv.title
  editingId.value = conversationId
  await nextTick()
  const target = Array.isArray(editInputRef.value) ? editInputRef.value[0] : editInputRef.value
  target?.inputRef?.focus()
  target?.inputRef?.select()
}

function commitEdit(): void {
  if (!editingId.value) return
  const id = editingId.value
  const title = editTitle.value.trim()
  editingId.value = null
  if (title) void chatStore.renameConversation(id, title)
}

function cancelEdit(): void {
  editingId.value = null
}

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
      'hub'
    )
    if (created) {
      chatsCollapsed.value = false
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
    await chatStore.toggleGroupCollapsed(groupId, 'hub')
  } catch (e) {
    notifyError({ title: "Couldn't toggle chat group", error: e })
  }
}

async function createChatInGroup(groupId: string): Promise<void> {
  try {
    const convId = await chatStore.createConversation(undefined, { hub: true, groupId })
    if (!convId) return
    await selectHubConversation(convId)
  } catch (e) {
    notifyError({ title: "Couldn't create chat in group", error: e })
  }
}

async function updateGroupIcon(groupId: string, selection: ChatGroupIconSelection): Promise<void> {
  try {
    await chatStore.updateGroup(groupId, selection, 'hub')
  } catch (e) {
    notifyError({ title: "Couldn't update group icon", error: e })
  }
}

async function deleteGroup(groupId: string): Promise<void> {
  try {
    await chatStore.deleteGroup(groupId, 'hub')
  } catch (e) {
    notifyError({ title: "Couldn't delete chat group", error: e })
  }
}

const renamingGroupId = ref<string | null>(null)
const renameGroupDraft = ref('')
const renameGroupInputRef = ref<
  { inputRef?: HTMLInputElement }[] | { inputRef?: HTMLInputElement } | null
>(null)

function startRenameGroup(group: ChatGroup): void {
  renamingGroupId.value = group.id
  renameGroupDraft.value = group.name
  void nextTick(() => {
    setTimeout(() => {
      const target = Array.isArray(renameGroupInputRef.value)
        ? renameGroupInputRef.value[0]
        : renameGroupInputRef.value
      target?.inputRef?.focus()
      target?.inputRef?.select()
    }, 0)
  })
}

function cancelRenameGroup(): void {
  renamingGroupId.value = null
  renameGroupDraft.value = ''
}

async function commitRenameGroup(group: ChatGroup): Promise<void> {
  if (renamingGroupId.value !== group.id) return
  const next = renameGroupDraft.value.trim()
  renamingGroupId.value = null
  renameGroupDraft.value = ''
  if (!next || next === group.name) return
  try {
    await chatStore.updateGroup(group.id, { name: next }, 'hub')
  } catch (e) {
    notifyError({ title: "Couldn't rename chat group", error: e })
  }
}

function contextMenuItems(conv: ConversationSummary): ContextMenuItem[][] {
  const moveTargets = dnd.chatGroupMoveItems(conv.id, groupIdOf(conv))
  const groups: ContextMenuItem[][] = [
    [
      {
        label: 'Rename',
        icon: 'i-tabler-pencil',
        onSelect: () => {
          suppressCloseAutoFocus = true
          void startEdit(conv.id)
        }
      },
      {
        label: conv.pinned ? 'Unpin' : 'Pin',
        icon: conv.pinned ? 'i-tabler-pin-off' : 'i-tabler-pin',
        onSelect: () => void chatStore.togglePin(conv.id)
      }
    ]
  ]
  if (moveTargets.length > 0) {
    groups.push([
      {
        label: 'Move to group',
        icon: 'i-tabler-folder-up',
        children: moveTargets
      }
    ])
  }
  groups.push([
    {
      label: 'Delete',
      icon: 'i-tabler-trash',
      color: 'error',
      onSelect: () => {
        confirmDeleteId.value = conv.id
      }
    }
  ])
  return groups
}

onMounted(() => {
  missionsStore.ensureLoaded()
  void chatStore.loadConversations()
  void chatStore.loadGroups()
})
</script>
