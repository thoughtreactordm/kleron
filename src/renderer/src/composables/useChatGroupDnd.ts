import { computed, type ComputedRef, type Ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ChatGroup } from '@shared/chatDb'
import { useOrderedGroups } from '@renderer/composables/useOrderedGroups'
import { groupOf, type OrderedGroups } from '@renderer/utils/orderedGroups'
import { DEFAULT_CHAT_GROUP_ICON } from '@renderer/utils/chatGroupPresentation'

/** Sentinel group key representing the Ungrouped section in `useOrderedGroups`. */
export const UNGROUPED_DROP_KEY = '__ungrouped__'

export interface ChatGroupDndOptions {
  /** Current ordered list of chat groups in display order. */
  groups: () => readonly ChatGroup[]
  /** Conversation ids currently belonging to `groupId` (`null` = ungrouped). */
  chatIdsInGroup: (groupId: string | null) => readonly string[]
  /** Persist a new group ordering (`chat:reorderGroups`). */
  onReorderGroups: (orderedIds: string[]) => void | Promise<void>
  /** Persist a conversation's group assignment (`chat:setConversationGroup`). */
  onMoveChat: (conversationId: string, groupId: string | null) => void | Promise<void>
}

export interface ChatGroupDndControls {
  /** Group id currently being dragged, if any. */
  draggingGroupId: Ref<string | null>
  /** Conversation id currently being dragged, if any. */
  draggingChatId: Ref<string | null>
  /** Group index where a dragged group would land (`null` = append to end). */
  dropGroupIndex: Ref<number | null>
  /** Target group id for a dragged chat (`null` = Ungrouped, `undefined` = none). */
  dropChatTargetGroupId: ComputedRef<string | null | undefined>
  /** Start dragging a group header to reorder groups. */
  onGroupDragStart: (e: DragEvent, groupId: string) => void
  /** Hover over a group header — handles both group reorder and chat drop into the group. */
  onGroupHeaderDragOver: (e: DragEvent, groupId: string, groupIndex: number) => void
  /** Hover over the end of the groups container while reordering groups. */
  onGroupsListDragOver: (e: DragEvent) => void
  /** Hover over a group's expanded body while dragging a chat. */
  onGroupBodyDragOver: (e: DragEvent, groupId: string) => void
  /** Hover over the Ungrouped section while dragging a chat. */
  onUngroupedDragOver: (e: DragEvent) => void
  /** Start dragging a chat row. */
  onChatDragStart: (e: DragEvent, conversationId: string) => void
  /** Complete whichever drag (group or chat) is active. */
  onDrop: (e: DragEvent) => void
  /** Clear drag state on `dragend`. */
  endDrag: () => void
  /** Visual insertion indicator for `ChatGroupHeader`'s `dropPosition` prop. */
  groupDropPosition: (index: number, totalGroups: number) => 'before' | 'after' | null
  /** Whether `groupId` (`null` = Ungrouped) is currently highlighted as a chat drop target. */
  isChatDropTarget: (groupId: string | null) => boolean
  /** Programmatic / keyboard path to move a chat into a group or Ungrouped (`null`). */
  moveChatToGroup: (conversationId: string, groupId: string | null) => void
  /** Programmatic / keyboard path to shift a group up (`-1`) or down (`+1`). */
  moveGroupBy: (groupId: string, delta: -1 | 1) => void
  /** Menu items for moving a chat to another group (or Ungrouped), for row context menus. */
  chatGroupMoveItems: (conversationId: string, currentGroupId?: string | null) => DropdownMenuItem[]
}

/**
 * Shared native HTML5 drag-and-drop wiring for chat groups (spec-agents-panel-3 §6.1, AP3).
 * Composes two `useOrderedGroups` instances — one for reordering groups and one for
 * moving chats into, between, and out of groups — so both `AgentsPanel` and `ChatSidebar`
 * share one drag state machine with zero duplicated HTML5 DnD plumbing.
 */
export function useChatGroupDnd(opts: ChatGroupDndOptions): ChatGroupDndControls {
  function buildChatGroupMap(): OrderedGroups<string> {
    const map: Record<string, readonly string[]> = {}
    for (const g of opts.groups()) {
      map[g.id] = opts.chatIdsInGroup(g.id)
    }
    map[UNGROUPED_DROP_KEY] = opts.chatIdsInGroup(null)
    return map
  }

  const groupDnd = useOrderedGroups<'groups'>({
    groups: () => ({ groups: opts.groups().map((g) => g.id) }),
    save: (next) => {
      const prev = opts.groups().map((g) => g.id)
      const changed =
        next.groups.length !== prev.length || next.groups.some((id, i) => id !== prev[i])
      if (changed) void opts.onReorderGroups(next.groups)
    },
    groupLabel: () => 'Groups'
  })

  const chatDnd = useOrderedGroups<string>({
    groups: buildChatGroupMap,
    save: (next) => {
      const prev = buildChatGroupMap()
      for (const [targetKey, ids] of Object.entries(next)) {
        for (const convId of ids) {
          if (groupOf(prev, convId) !== targetKey) {
            void opts.onMoveChat(convId, targetKey === UNGROUPED_DROP_KEY ? null : targetKey)
          }
        }
      }
    },
    groupLabel: (key) => {
      if (key === UNGROUPED_DROP_KEY) return 'Ungrouped'
      return opts.groups().find((g) => g.id === key)?.name ?? key
    }
  })

  const dropChatTargetGroupId = computed<string | null | undefined>(() => {
    if (!chatDnd.dragging.value) return undefined
    const target = chatDnd.dropGroup.value
    if (target === null) return undefined
    return target === UNGROUPED_DROP_KEY ? null : target
  })

  function onGroupDragStart(e: DragEvent, groupId: string): void {
    chatDnd.endDrag()
    groupDnd.onDragStart(e, groupId)
  }

  function onChatDragStart(e: DragEvent, conversationId: string): void {
    groupDnd.endDrag()
    chatDnd.onDragStart(e, conversationId)
  }

  function onGroupHeaderDragOver(e: DragEvent, groupId: string, groupIndex: number): void {
    if (groupDnd.dragging.value) {
      groupDnd.onRowOver(e, 'groups', groupIndex)
      return
    }
    if (chatDnd.dragging.value) {
      e.stopPropagation()
      chatDnd.onGroupOver(e, groupId)
    }
  }

  function onGroupsListDragOver(e: DragEvent): void {
    if (groupDnd.dragging.value) {
      groupDnd.onGroupOver(e, 'groups')
    }
  }

  function onGroupBodyDragOver(e: DragEvent, groupId: string): void {
    if (chatDnd.dragging.value) {
      e.stopPropagation()
      chatDnd.onGroupOver(e, groupId)
    }
  }

  function onUngroupedDragOver(e: DragEvent): void {
    if (chatDnd.dragging.value) {
      e.stopPropagation()
      chatDnd.onGroupOver(e, UNGROUPED_DROP_KEY)
    }
  }

  function onDrop(e: DragEvent): void {
    if (groupDnd.dragging.value) {
      groupDnd.onDrop(e)
      return
    }
    if (chatDnd.dragging.value) {
      chatDnd.onDrop(e)
    }
  }

  function endDrag(): void {
    groupDnd.endDrag()
    chatDnd.endDrag()
  }

  function groupDropPosition(index: number, totalGroups: number): 'before' | 'after' | null {
    if (!groupDnd.dragging.value || groupDnd.dropGroup.value !== 'groups') return null
    if (groupDnd.dropIndex.value === index) return 'before'
    if (groupDnd.dropIndex.value === null && index === totalGroups - 1) return 'after'
    return null
  }

  function isChatDropTarget(groupId: string | null): boolean {
    if (!chatDnd.dragging.value) return false
    const key = groupId ?? UNGROUPED_DROP_KEY
    return chatDnd.dropGroup.value === key
  }

  function moveChatToGroup(conversationId: string, groupId: string | null): void {
    chatDnd.moveTo(conversationId, groupId ?? UNGROUPED_DROP_KEY, null)
  }

  function moveGroupBy(groupId: string, delta: -1 | 1): void {
    const ids = opts.groups().map((g) => g.id)
    const idx = ids.indexOf(groupId)
    if (idx < 0) return
    const target = delta < 0 ? idx - 1 : idx + 2
    if (target < 0 || target > ids.length) return
    groupDnd.moveTo(groupId, 'groups', target)
  }

  function chatGroupMoveItems(
    conversationId: string,
    currentGroupId?: string | null
  ): DropdownMenuItem[] {
    const current = currentGroupId ?? null
    const items: DropdownMenuItem[] = opts
      .groups()
      .filter((g) => g.id !== current)
      .map((g) => ({
        label: g.iconKind === 'emoji' && g.iconValue ? `${g.iconValue} ${g.name}` : g.name,
        icon: g.iconKind === 'tabler' ? g.iconValue || DEFAULT_CHAT_GROUP_ICON : undefined,
        onSelect: () => moveChatToGroup(conversationId, g.id)
      }))

    if (current !== null) {
      items.push({
        label: 'Ungrouped',
        icon: 'i-tabler-inbox',
        onSelect: () => moveChatToGroup(conversationId, null)
      })
    }
    return items
  }

  return {
    draggingGroupId: groupDnd.dragging,
    draggingChatId: chatDnd.dragging,
    dropGroupIndex: groupDnd.dropIndex,
    dropChatTargetGroupId,
    onGroupDragStart,
    onGroupHeaderDragOver,
    onGroupsListDragOver,
    onGroupBodyDragOver,
    onUngroupedDragOver,
    onChatDragStart,
    onDrop,
    endDrag,
    groupDropPosition,
    isChatDropTarget,
    moveChatToGroup,
    moveGroupBy,
    chatGroupMoveItems
  }
}
