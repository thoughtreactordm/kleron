<template>
  <div
    class="flex h-full min-w-0 flex-col"
    data-chat-sidebar
    :data-chat-sidebar-scope="scope"
  >
    <!-- Header: title + New chat, New group, Close -->
    <div class="flex items-center justify-between gap-1 px-3 py-2 border-b border-default">
      <span class="type-panel-title text-muted truncate">Chats</span>
      <div class="flex items-center gap-0.5 shrink-0">
        <IconButton
          icon="i-tabler-plus"
          label="New chat"
          variant="ghost"
          color="neutral"
          size="xs"
          data-chat-sidebar-new-chat
          @click="onNewChatClick"
        />
        <IconButton
          icon="i-tabler-folder-plus"
          label="New group"
          variant="ghost"
          color="neutral"
          size="xs"
          data-chat-sidebar-new-group
          @click="createNewGroup"
        />
        <IconButton
          icon="i-tabler-x"
          label="Close sidebar"
          variant="ghost"
          color="neutral"
          size="xs"
          data-chat-sidebar-close
          @click="chatStore.setSidebarOpen(false)"
        />
      </div>
    </div>

    <!-- Search input -->
    <div class="px-2.5 py-2 border-b border-default/60">
      <UInput
        v-model="query"
        aria-label="Search chats"
        icon="i-tabler-search"
        placeholder="Search chats..."
        size="sm"
        data-chat-sidebar-search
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
            aria-label="Clear search"
            @click="query = ''"
          />
        </template>
      </UInput>
    </div>

    <!-- Reusable conversation row template (shared by Groups and Recent) -->
    <DefineConvRow v-slot="{ conv }">
      <UContextMenu
        :items="contextMenuItems(conv)"
        :modal="false"
        :content="{ onCloseAutoFocus: handleContextCloseAutoFocus }"
      >
        <div
          data-chat-sidebar-row
          :data-conversation-id="conv.id"
          draggable="true"
          class="group flex w-full items-start gap-1.5 rounded-md px-2 py-2 transition-colors"
          :class="[
            conv.id === focusedId
              ? 'bg-elevated ring-1 ring-inset ring-default'
              : 'hover:bg-elevated/70',
            dnd.draggingChatId.value === conv.id && 'opacity-40'
          ]"
          @dragstart="dnd.onChatDragStart($event, conv.id)"
          @dragend="dnd.endDrag()"
        >
          <!-- Inline title edit mode -->
          <div
            v-if="editingId === conv.id"
            class="flex flex-1 min-w-0 items-center gap-2 py-0.5"
            @click.stop
            @dragstart.stop.prevent
          >
            <UIcon
              :name="conv.agentIcon || 'i-tabler-robot'"
              class="size-4 shrink-0 text-muted"
            />
            <UInput
              ref="editInputRef"
              v-model="editTitle"
              size="xs"
              aria-label="Chat title"
              data-chat-sidebar-rename-input
              class="min-w-0 flex-1"
              @keydown.enter.prevent="commitEdit"
              @keydown.escape.prevent.stop="cancelEdit"
              @blur="commitEdit"
            />
          </div>

          <!-- Normal selectable button -->
          <button
            v-else
            type="button"
            class="flex flex-1 min-w-0 items-start gap-2 text-left cursor-pointer rounded-sm focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
            @click="onConvClick(conv.id)"
          >
            <UTooltip
              v-if="conv.agentIcon === 'i-tabler-stack-2'"
              text="Multiple agents"
            >
              <UIcon
                :name="conv.agentIcon || 'i-tabler-robot'"
                class="size-4 shrink-0 mt-0.5 text-muted"
              />
            </UTooltip>
            <UIcon
              v-else
              :name="conv.agentIcon || 'i-tabler-robot'"
              class="size-4 shrink-0 mt-0.5 text-muted"
            />

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 min-w-0">
                <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- mouse shortcut; Rename in the row's context menu is the keyboard path -->
                <span
                  class="type-item-title text-default truncate min-w-0"
                  @dblclick.stop="startEdit(conv.id)"
                  >{{ conv.title }}</span
                >
                <UIcon
                  v-if="conv.pinned"
                  name="i-tabler-pin"
                  class="size-3 shrink-0 text-primary"
                />
                <UTooltip
                  v-if="pendingChanges(conv.id)"
                  :text="`${pendingChanges(conv.id)} unapplied file change${pendingChanges(conv.id) === 1 ? '' : 's'}`"
                >
                  <UIcon
                    name="i-tabler-git-branch"
                    class="size-3 shrink-0 text-warning"
                  />
                </UTooltip>
                <UTooltip
                  v-if="runStatus(conv.id)"
                  :text="`Agent run: ${RUN_STATUS_LABELS[runStatus(conv.id)!]}`"
                >
                  <span
                    role="img"
                    :aria-label="`Agent run status: ${RUN_STATUS_LABELS[runStatus(conv.id)!]}`"
                    class="size-2 shrink-0 rounded-full"
                    :class="statusDotClass(runStatus(conv.id)!)"
                  />
                </UTooltip>
                <UIcon
                  v-if="chatStore.isHydratingFor(conv.id)"
                  name="i-tabler-loader-2"
                  class="size-3.5 shrink-0 animate-spin text-muted"
                />
                <UIcon
                  v-if="chatStore.getSessionStatus(conv.id) === 'streaming'"
                  name="i-tabler-brain"
                  class="size-3.5 shrink-0 text-primary animate-pulse"
                />
                <UIcon
                  v-else-if="chatStore.getSessionStatus(conv.id) === 'idle'"
                  name="i-tabler-circle-check"
                  class="size-3.5 shrink-0 text-success"
                />
                <UIcon
                  v-else-if="chatStore.getSessionStatus(conv.id) === 'error'"
                  name="i-tabler-circle-x"
                  class="size-3.5 shrink-0 text-error"
                />
                <UIcon
                  v-else-if="chatStore.getSessionStatus(conv.id) === 'timed-out'"
                  name="i-tabler-clock"
                  class="size-3.5 shrink-0 text-warning"
                />
                <UIcon
                  v-else-if="chatStore.getSessionStatus(conv.id) === 'closed'"
                  name="i-tabler-circle-minus"
                  class="size-3.5 shrink-0 text-muted"
                />
              </div>
              <p class="text-xs text-dimmed truncate mt-0.5">
                <template v-if="previewSegments(conv.lastMessagePreview).length > 0">
                  <template
                    v-for="(seg, idx) in previewSegments(conv.lastMessagePreview)"
                    :key="idx"
                  >
                    <strong
                      v-if="seg.kind === 'bold'"
                      class="font-semibold text-muted"
                      >{{ seg.text }}</strong
                    >
                    <em
                      v-else-if="seg.kind === 'italic'"
                      class="italic"
                      >{{ seg.text }}</em
                    >
                    <code
                      v-else-if="seg.kind === 'code'"
                      class="rounded bg-elevated px-1 py-px font-mono text-xs text-muted"
                      >{{ seg.text }}</code
                    >
                    <template v-else>{{ seg.text }}</template>
                  </template>
                </template>
                <template v-else>No messages</template>
              </p>
              <span class="text-xs text-dimmed mt-0.5 block">{{
                relativeTime(conv.updatedAt)
              }}</span>
            </div>
          </button>

          <!-- Hover actions (sibling to button, never nested) -->
          <div
            v-if="editingId !== conv.id"
            class="flex items-center shrink-0 transition-opacity"
            :class="
              confirmDeleteId === conv.id
                ? ''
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
                @click.stop="onDelete(conv.id)"
              />
              <UButton
                icon="i-tabler-x"
                variant="ghost"
                color="neutral"
                size="xs"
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
                :aria-label="conv.pinned ? 'Unpin conversation' : 'Pin conversation'"
                @click.stop="chatStore.togglePin(conv.id)"
              />
              <UButton
                icon="i-tabler-trash"
                variant="ghost"
                color="neutral"
                size="xs"
                aria-label="Delete conversation"
                @click.stop="confirmDeleteId = conv.id"
              />
            </template>
          </div>
        </div>
      </UContextMenu>
    </DefineConvRow>

    <!-- Scrollable body -->
    <div class="flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-3">
      <!-- Loading state -->
      <div
        v-if="chatStore.conversationsLoading"
        class="flex flex-col items-center justify-center py-12 text-muted"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-5 animate-spin mb-2"
        />
        <span class="text-xs">Loading conversations…</span>
      </div>

      <!-- No search matches -->
      <div
        v-else-if="query.trim() && visibleGroups.length === 0 && recentConversations.length === 0"
        class="flex flex-col items-center justify-center py-12 px-4 text-center"
      >
        <UIcon
          name="i-tabler-search-off"
          class="size-7 text-dimmed mb-2"
        />
        <p class="text-xs text-muted">No chats match "{{ query.trim() }}"</p>
      </div>

      <!-- Empty state -->
      <div
        v-else-if="listed.length === 0 && visibleGroups.length === 0"
        class="flex flex-col items-center justify-center py-12 px-4 text-center"
      >
        <UIcon
          name="i-tabler-message-2-plus"
          class="size-8 text-muted mb-2"
        />
        <p class="text-xs text-muted">No conversations yet</p>
        <p class="text-xs text-dimmed mt-1">Start chatting to create one.</p>
      </div>

      <template v-else>
        <!-- 1. Pinned Chat Groups (shared ChatGroupHeader & ChatGroupIconPicker) -->
        <section
          v-if="visibleGroups.length > 0"
          data-chat-sidebar-section="groups"
          class="flex flex-col gap-3"
          @dragover="dnd.onGroupsListDragOver"
          @drop="dnd.onDrop"
        >
          <div
            v-for="(entry, index) in visibleGroups"
            :key="entry.group.id"
            data-chat-sidebar-group
            :data-chat-group-id="entry.group.id"
            class="flex flex-col gap-0.5"
          >
            <!-- Inline group rename -->
            <div
              v-if="renamingGroupId === entry.group.id"
              class="flex items-center gap-1 px-1.5 py-0.5"
            >
              <UInput
                ref="renameGroupInputRef"
                v-model="renameGroupDraft"
                size="xs"
                aria-label="Rename group"
                class="flex-1 min-w-0"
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
              :can-open-all="canOpenAll"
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

            <div
              v-if="!entry.group.collapsed"
              data-chat-sidebar-group-body
              :data-chat-group-id="entry.group.id"
              class="flex flex-col gap-0.5 rounded-md transition-colors"
              :class="
                dnd.isChatDropTarget(entry.group.id) &&
                'bg-primary/5 ring-1 ring-inset ring-primary/30'
              "
              @dragover="dnd.onGroupBodyDragOver($event, entry.group.id)"
              @drop="dnd.onDrop"
            >
              <ReuseConvRow
                v-for="conv in entry.conversations"
                :key="conv.id"
                :conv="conv"
              />
              <p
                v-if="entry.conversations.length === 0"
                class="px-2 py-1 text-xs text-dimmed"
              >
                Drop chats here or start a new chat
              </p>
            </div>
          </div>
        </section>

        <!-- 2. Recent (ungrouped) conversations with within-section pins -->
        <section
          v-if="showRecentZone"
          data-chat-sidebar-section="recent"
          class="flex flex-col gap-0.5 rounded-md transition-colors"
          :class="
            dnd.isChatDropTarget(null) && 'bg-primary/10 ring-1 ring-inset ring-primary/40 p-1 -m-1'
          "
          @dragover="dnd.onUngroupedDragOver"
          @drop="dnd.onDrop"
        >
          <h2
            v-if="activeGroups.length > 0"
            class="type-section-label text-dimmed flex items-center gap-1.5 px-1.5 pb-0.5"
          >
            Recent
            <span class="text-muted tabular-nums">{{ recentConversations.length }}</span>
          </h2>
          <p
            v-if="recentConversations.length === 0 && dnd.draggingChatId.value"
            class="px-2 py-2 text-xs text-muted text-center"
          >
            Drop here to ungroup
          </p>
          <ReuseConvRow
            v-for="conv in recentConversations"
            :key="conv.id"
            :conv="conv"
          />
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, nextTick } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import { useOverlay, useToast } from '@nuxt/ui/composables'
import type { ContextMenuItem } from '@nuxt/ui'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatGroupDnd } from '@renderer/composables/useChatGroupDnd'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { RUN_STATUS_LABELS, statusDotClass } from '@renderer/components/agents/runStatusStyle'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { notifyError } from '@renderer/utils/notifyError'
import {
  parsePreviewMarkdown,
  previewPlainText,
  type PreviewSegment
} from '@renderer/utils/previewMarkdown'
import type { AgentRunStatus } from '@shared/agents/run'
import type { ChatGroup, ChatScope, ConversationSummary } from '@shared/chatDb'
import IconButton from '@renderer/components/shared/IconButton.vue'
import ChatGroupHeader from '@renderer/components/chat/ChatGroupHeader.vue'
import type { ChatGroupIconSelection } from '@renderer/components/chat/ChatGroupIconPicker.vue'

const emit = defineEmits<{
  select: [conversationId: string]
  'new-chat': []
}>()

const [DefineConvRow, ReuseConvRow] = createReusableTemplate<{ conv: ConversationSummary }>()

const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const overlay = useOverlay()
const toast = useToast()

// Hub chat runs embedded with scope 'hub'; space chat runs with scope 'space'.
const { embedded } = useChatEmbed()
const scope = computed<ChatScope>(() => (embedded ? 'hub' : 'space'))

const listed = computed(() =>
  embedded ? chatStore.sortedHubConversations : chatStore.sortedConversations
)
const activeGroups = computed(() => (embedded ? chatStore.hubChatGroups : chatStore.chatGroups))
const focusedId = computed(() =>
  embedded ? chatStore.hubConversationId : chatStore.currentConversationId
)
const canOpenAll = computed(() => !embedded && layoutStore.multipleChatsAllowed)

const agentRunsStore = useAgentRunsStore()
const worktreesStore = useWorktreesStore()
const backgroundTasksStore = useBackgroundTasksStore()

const query = ref('')

function onSearchEscape(e: KeyboardEvent): void {
  if (!query.value) return
  e.preventDefault()
  e.stopPropagation()
  query.value = ''
}

function previewSegments(raw: string | null | undefined): PreviewSegment[] {
  return parsePreviewMarkdown(raw)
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

const groupIdSet = computed(() => new Set(activeGroups.value.map((g) => g.id)))

function groupIdOf(conv: ConversationSummary): string | null {
  return conv.groupId && groupIdSet.value.has(conv.groupId) ? conv.groupId : null
}

function isConvRunning(convId: string): boolean {
  return (
    agentRunsStore.byConversationId(convId)?.status === 'running' ||
    chatStore.getSessionStatus(convId) === 'streaming'
  )
}

interface SidebarGroupEntry {
  group: ChatGroup
  conversations: ConversationSummary[]
  runningCount: number
  needsInputCount: number
}

const visibleGroups = computed<SidebarGroupEntry[]>(() => {
  const q = query.value.trim()
  const entries: SidebarGroupEntry[] = []
  for (const group of activeGroups.value) {
    const members = sortPinnedFirst(
      listed.value.filter((c) => groupIdOf(c) === group.id && matchesConv(c, group.name))
    )
    if (q && members.length === 0 && fuzzyScore(q, group.name) === 0) continue
    const runningCount = members.filter((c) => isConvRunning(c.id)).length
    const needsInputCount = members.filter((c) =>
      chatStore.conversationsNeedingInput.includes(c.id)
    ).length
    entries.push({ group, conversations: members, runningCount, needsInputCount })
  }
  return entries
})

const recentConversations = computed(() =>
  sortPinnedFirst(listed.value.filter((c) => groupIdOf(c) === null && matchesConv(c)))
)

const dnd = useChatGroupDnd({
  groups: () => activeGroups.value,
  chatIdsInGroup: (groupId) =>
    listed.value.filter((c) => groupIdOf(c) === groupId).map((c) => c.id),
  onReorderGroups: async (orderedIds) => {
    try {
      await chatStore.reorderGroups(orderedIds, scope.value)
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

const showRecentZone = computed(
  () => recentConversations.value.length > 0 || dnd.draggingChatId.value !== null
)

/** How many files a chat's kept-for-later worktree has changed (0 when none). */
function pendingChanges(convId: string): number {
  return worktreesStore.changesForConversation(convId).length
}

function runStatus(conversationId: string): AgentRunStatus | undefined {
  return agentRunsStore.byConversationId(conversationId)?.status
}

// ── Delete confirmation ──────────────────────────────────────────────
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

function onDelete(conversationId: string): void {
  confirmDeleteId.value = null
  chatStore.deleteConversation(conversationId)
  agentRunsStore.dropConversation(conversationId)
  backgroundTasksStore.dropConversation(conversationId)
}

// ── Inline conversation rename ───────────────────────────────────────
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
  if (title) chatStore.renameConversation(id, title)
}

function cancelEdit(): void {
  editingId.value = null
}

// ── Group actions ────────────────────────────────────────────────────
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
      scope.value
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
    await chatStore.toggleGroupCollapsed(groupId, scope.value)
  } catch (e) {
    notifyError({ title: "Couldn't toggle chat group", error: e })
  }
}

async function openAllInGroup(groupId: string): Promise<void> {
  try {
    await layoutStore.openChatGroup(groupId)
    chatStore.setSidebarOpen(false)
  } catch (e) {
    notifyError({ title: "Couldn't open chat group", error: e })
  }
}

async function createChatInGroup(groupId: string): Promise<void> {
  try {
    const convId = await chatStore.createConversation()
    if (!convId) return
    await chatStore.setConversationGroup(convId, groupId)
    if (!embedded && layoutStore.multipleChatsAllowed) {
      await layoutStore.openConversationInGroup(convId, groupId)
    } else {
      emit('select', convId)
    }
    chatStore.setSidebarOpen(false)
  } catch (e) {
    notifyError({ title: "Couldn't create chat in group", error: e })
  }
}

async function updateGroupIcon(groupId: string, selection: ChatGroupIconSelection): Promise<void> {
  try {
    await chatStore.updateGroup(groupId, selection, scope.value)
  } catch (e) {
    notifyError({ title: "Couldn't update group icon", error: e })
  }
}

async function deleteGroup(groupId: string): Promise<void> {
  try {
    await chatStore.deleteGroup(groupId, scope.value)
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
    await chatStore.updateGroup(group.id, { name: next }, scope.value)
  } catch (e) {
    notifyError({ title: "Couldn't rename chat group", error: e })
  }
}

// ── Context menu ─────────────────────────────────────────────────────
function contextMenuItems(conv: ConversationSummary): ContextMenuItem[][] {
  const moveTargets = dnd.chatGroupMoveItems(conv.id, groupIdOf(conv))
  const groups: ContextMenuItem[][] = [
    [
      ...(!embedded && layoutStore.multipleChatsAllowed
        ? [
            {
              label: 'Open in new panel',
              icon: 'i-tabler-layout-sidebar-right-expand',
              onSelect: () => {
                const gid = groupIdOf(conv)
                if (gid) {
                  void layoutStore.openConversationInGroup(conv.id, gid)
                } else {
                  void layoutStore.showConversationPanel(conv.id)
                }
                chatStore.setSidebarOpen(false)
              }
            }
          ]
        : []),
      {
        label: 'Rename',
        icon: 'i-tabler-pencil',
        onSelect: () => {
          suppressCloseAutoFocus = true
          void startEdit(conv.id)
        }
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

// ── Auto-close actions (AP6) ─────────────────────────────────────────
function onConvClick(conversationId: string): void {
  if (editingId.value === conversationId) return
  emit('select', conversationId)
  chatStore.setSidebarOpen(false)
}

function onNewChatClick(): void {
  emit('new-chat')
  chatStore.setSidebarOpen(false)
}

onMounted(() => {
  chatStore.loadConversations()
  void chatStore.loadGroups()
})

function relativeTime(epochMs: number): string {
  const s = Math.round((Date.now() - epochMs) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  if (d < 7) return `${d}d ago`
  return new Date(epochMs).toLocaleDateString()
}
</script>
