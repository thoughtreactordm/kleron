<template>
  <div class="flex h-full">
    <div class="flex h-full min-w-0 flex-1 flex-col bg-elevated/50">
      <!-- Header -->
      <div class="flex items-center justify-between px-3 py-2 border-b border-default">
        <span class="type-panel-title text-muted">Chats</span>
        <div class="flex items-center gap-0.5">
          <UButton
            icon="i-lucide-plus"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="New chat"
            @click="$emit('new-chat')"
          />
          <UButton
            icon="i-lucide-panel-left-close"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="Close sidebar"
            @click="chatStore.toggleSidebar()"
          />
        </div>
      </div>

      <!-- Content -->
      <div class="flex-1 min-h-0 overflow-y-auto">
        <!-- Loading state -->
        <div
          v-if="chatStore.conversationsLoading"
          class="flex flex-col items-center justify-center py-12 text-muted"
        >
          <UIcon
            name="i-lucide-loader-2"
            class="size-5 animate-spin mb-2"
          />
          <span class="text-xs">Loading conversations…</span>
        </div>

        <!-- Empty state -->
        <div
          v-else-if="listed.length === 0"
          class="flex flex-col items-center justify-center py-12 px-4 text-center"
        >
          <UIcon
            name="i-lucide-message-square-plus"
            class="size-8 text-muted mb-2"
          />
          <p class="text-xs text-muted">No conversations yet</p>
          <p class="text-xs text-dimmed mt-1">Start chatting to create one.</p>
        </div>

        <!-- Conversation list -->
        <div
          v-else
          class="py-1"
        >
          <UContextMenu
            v-for="conv in listed"
            :key="conv.id"
            :items="contextMenuItems(conv)"
            :modal="false"
          >
            <button
              class="group flex w-full items-start gap-2 px-3 py-2.5 text-left transition-colors"
              :class="
                conv.id === focusedId
                  ? 'bg-elevated border-l-2 border-primary'
                  : 'hover:bg-elevated'
              "
              @click="onConvClick(conv.id)"
            >
              <!-- Agent icon -->
              <UTooltip
                v-if="conv.agentIcon === 'i-lucide-layers'"
                text="Multiple agents"
              >
                <UIcon
                  :name="conv.agentIcon || 'i-lucide-bot'"
                  class="size-4 shrink-0 mt-0.5 text-muted"
                />
              </UTooltip>
              <UIcon
                v-else
                :name="conv.agentIcon || 'i-lucide-bot'"
                class="size-4 shrink-0 mt-0.5 text-muted"
              />

              <!-- Content -->
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 min-w-0">
                  <!-- Inline title edit -->
                  <input
                    v-if="editingId === conv.id"
                    :ref="(el) => setEditRef(el as HTMLInputElement | null)"
                    v-model="editTitle"
                    aria-label="Chat title"
                    class="type-item-title bg-transparent border border-primary rounded px-1 min-w-0 w-full text-default focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    @keydown.enter.prevent="commitEdit"
                    @keydown.escape.prevent="cancelEdit"
                    @blur="commitEdit"
                    @click.stop
                  />
                  <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- mouse shortcut; Rename in the row's context menu is the keyboard path -->
                  <span
                    v-else
                    class="type-item-title text-default truncate min-w-0"
                    @dblclick.stop="startEdit(conv.id)"
                    >{{ conv.title }}</span
                  >
                  <UIcon
                    v-if="conv.pinned && editingId !== conv.id"
                    name="i-lucide-pin"
                    class="size-3 shrink-0 text-primary"
                  />
                  <!-- Unapplied worktree changes kept for later (WS24-13). -->
                  <UTooltip
                    v-if="pendingChanges(conv.id)"
                    :text="`${pendingChanges(conv.id)} unapplied file change${pendingChanges(conv.id) === 1 ? '' : 's'}`"
                  >
                    <UIcon
                      name="i-lucide-git-branch"
                      class="size-3 shrink-0 text-warning"
                    />
                  </UTooltip>
                  <!-- Lightweight agent-run status badge (C6) — fed by the same
                       AgentRun store as the Agents panel; absent when no run. -->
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
                  <!-- WS20-3: cold hydrate in flight for this conversation -->
                  <UIcon
                    v-if="chatStore.isHydratingFor(conv.id)"
                    name="i-lucide-loader-circle"
                    class="size-3.5 shrink-0 animate-spin text-muted"
                  />
                  <UIcon
                    v-if="chatStore.getSessionStatus(conv.id) === 'streaming'"
                    name="i-lucide-brain"
                    class="size-3.5 shrink-0 text-primary animate-pulse"
                  />
                  <UIcon
                    v-else-if="chatStore.getSessionStatus(conv.id) === 'idle'"
                    name="i-lucide-circle-check"
                    class="size-3.5 shrink-0 text-success"
                  />
                  <UIcon
                    v-else-if="chatStore.getSessionStatus(conv.id) === 'error'"
                    name="i-lucide-circle-x"
                    class="size-3.5 shrink-0 text-error"
                  />
                  <UIcon
                    v-else-if="chatStore.getSessionStatus(conv.id) === 'timed-out'"
                    name="i-lucide-clock"
                    class="size-3.5 shrink-0 text-warning"
                  />
                  <UIcon
                    v-else-if="chatStore.getSessionStatus(conv.id) === 'closed'"
                    name="i-lucide-circle-minus"
                    class="size-3.5 shrink-0 text-muted"
                  />
                </div>
                <p class="text-xs text-dimmed truncate mt-0.5">
                  {{ conv.lastMessagePreview || 'No messages' }}
                </p>
                <span class="text-xs text-dimmed mt-0.5 block">{{
                  relativeTime(conv.updatedAt)
                }}</span>
              </div>

              <!-- Actions (visible on hover, or always if confirming delete) -->
              <div
                class="flex items-center shrink-0 transition-opacity"
                :class="
                  confirmDeleteId === conv.id
                    ? ''
                    : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                "
              >
                <template v-if="confirmDeleteId === conv.id">
                  <UButton
                    icon="i-lucide-check"
                    label="Delete?"
                    variant="ghost"
                    color="error"
                    size="xs"
                    @click.stop="onDelete(conv.id)"
                  />
                  <UButton
                    icon="i-lucide-x"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    aria-label="Cancel delete"
                    @click.stop="confirmDeleteId = null"
                  />
                </template>
                <template v-else>
                  <UButton
                    :icon="conv.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    :aria-label="conv.pinned ? 'Unpin conversation' : 'Pin conversation'"
                    @click.stop="chatStore.togglePin(conv.id)"
                  />
                  <UButton
                    icon="i-lucide-trash-2"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    aria-label="Delete conversation"
                    @click.stop="confirmDeleteId = conv.id"
                  />
                </template>
              </div>
            </button>
          </UContextMenu>
        </div>
      </div>
    </div>

    <!-- Resize handle: drag, or focus it and use the arrow keys -->
    <div
      role="separator"
      tabindex="0"
      aria-label="Resize chat list"
      aria-orientation="vertical"
      :aria-valuenow="width"
      :aria-valuemin="SIDEBAR_WIDTH.min"
      :aria-valuemax="SIDEBAR_WIDTH.max"
      class="w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 focus-visible:bg-primary/50 outline-none transition-colors border-r border-default"
      @mousedown="onResizeStart"
      @keydown="onResizeKey"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { RUN_STATUS_LABELS, statusDotClass } from '@renderer/components/agents/runStatusStyle'
import type { AgentRunStatus } from '@shared/agents/run'
import type { ConversationSummary } from '@shared/chatDb'
import { separatorKeyValue } from '@renderer/utils/separatorKeys'

const { width = 256 } = defineProps<{
  /** The sidebar's current width in px, which the resize handle reports. */
  width?: number
}>()

const emit = defineEmits<{
  select: [conversationId: string]
  'new-chat': []
  resize: [width: number]
}>()

const chatStore = useChatStore()
const layoutStore = useLayoutStore()
// The welcome-screen chat has no panel layout to open a conversation into.
const { embedded } = useChatEmbed()
// The Hub's chat lists the Hub's own threads (spec-hub); a space's lists its own.
const listed = computed(() =>
  embedded ? chatStore.sortedHubConversations : chatStore.sortedConversations
)
const focusedId = computed(() =>
  embedded ? chatStore.hubConversationId : chatStore.currentConversationId
)
const agentRunsStore = useAgentRunsStore()
const worktreesStore = useWorktreesStore()

/** How many files a chat's kept-for-later worktree has changed (0 when none). */
function pendingChanges(convId: string): number {
  return worktreesStore.changesForConversation(convId).length
}
const backgroundTasksStore = useBackgroundTasksStore()

// ── Agent-run status badge (C6) ──────────────────────────────────────
// Reactive read off the AgentRun store — the single source for run status
// (D-PANEL). Undefined when the conversation has no run, so no badge renders.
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
  // Prune the conversation's runs from the Agents panel live (its persisted runs
  // cascade-delete in SQLite); otherwise a ghost run lingers until project reopen.
  agentRunsStore.dropConversation(conversationId)
  backgroundTasksStore.dropConversation(conversationId)
}

// ── Inline title editing ─────────────────────────────────────────────
const editingId = ref<string | null>(null)
const editTitle = ref('')
const editInputRef = ref<HTMLInputElement | null>(null)

function setEditRef(el: HTMLInputElement | null): void {
  editInputRef.value = el
}

async function startEdit(conversationId: string): Promise<void> {
  const conv = chatStore.summaryOf(conversationId)
  if (!conv) return
  editTitle.value = conv.title
  editingId.value = conversationId
  await nextTick()
  editInputRef.value?.focus()
  editInputRef.value?.select()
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

// ── Context menu ─────────────────────────────────────────────────────
function contextMenuItems(conv: ConversationSummary): ContextMenuItem[][] {
  return [
    [
      // One-chat mode has no second panel to open into (WS24-3), and neither
      // has the project-less welcome chat.
      ...(!embedded && layoutStore.multipleChatsAllowed
        ? [
            {
              label: 'Open in new panel',
              icon: 'i-lucide-panel-right-open',
              onSelect: () => void layoutStore.showConversationPanel(conv.id)
            }
          ]
        : []),
      {
        label: 'Rename',
        icon: 'i-lucide-pencil',
        onSelect: () => startEdit(conv.id)
      },
      {
        label: 'Export',
        icon: 'i-lucide-download',
        disabled: true
      }
    ],
    [
      {
        label: 'Delete',
        icon: 'i-lucide-trash-2',
        color: 'error',
        onSelect: () => {
          confirmDeleteId.value = conv.id
        }
      }
    ]
  ]
}

// ── Conversation click ────────────────────────────────────────────────
function onConvClick(conversationId: string): void {
  if (editingId.value === conversationId) return
  emit('select', conversationId)
}

onMounted(() => {
  // Refresh on open. The canonical load happens in the chat store's init() and
  // on project open, so summaries exist even if this panel never mounts.
  chatStore.loadConversations()
})

// ── Resize handle ─────────────────────────────────────────────────────
const SIDEBAR_WIDTH = { min: 180, max: 360, step: 16 }

function onResizeKey(e: KeyboardEvent): void {
  const next = separatorKeyValue(e, width, SIDEBAR_WIDTH)
  if (next === null) return
  e.preventDefault()
  emit('resize', next)
}

let resizing = false
let startX = 0
let startWidth = 0

function onResizeStart(e: MouseEvent): void {
  resizing = true
  startX = e.clientX
  const root = (e.target as HTMLElement).parentElement
  startWidth = root?.offsetWidth ?? 256
  document.addEventListener('mousemove', onResizeMove)
  document.addEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResizeMove(e: MouseEvent): void {
  if (!resizing) return
  const delta = e.clientX - startX
  const newWidth = Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, startWidth + delta))
  emit('resize', newWidth)
}

function onResizeEnd(): void {
  resizing = false
  document.removeEventListener('mousemove', onResizeMove)
  document.removeEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onUnmounted(() => {
  if (resizing) onResizeEnd()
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
