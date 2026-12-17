// Per-project chat groups slice inside useChatStore (WS57-1, spec-agents-panel-3 §3).
// Shared by AgentsPanel and ChatSidebar with zero duplicated state.

import { ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { shownSpaceId } from '../../composables/spaceScope'
import type {
  ChatGroup,
  ChatScope,
  ConversationSummary,
  CreateChatGroupInput,
  UpdateChatGroupInput
} from '@shared/chatDb'
import type { ChatGroupsContext } from './context'

function sortGroups(list: ChatGroup[]): ChatGroup[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createChatGroups(c: ChatGroupsContext) {
  const {
    chatGroups,
    hubChatGroups,
    conversations,
    hubConversations,
    spaceSlotsByChat,
    pinnedFirst,
    summaryOf,
    runConvWrite,
    reportPersistFailure
  } = c

  const groupsLoading = ref(false)

  function groupsListFor(scope: ChatScope = 'space'): ChatGroup[] {
    return scope === 'hub' ? hubChatGroups.value : chatGroups.value
  }

  function setGroupsListFor(scope: ChatScope, next: ChatGroup[]): void {
    const sorted = sortGroups(next)
    if (scope === 'hub') hubChatGroups.value = sorted
    else chatGroups.value = sorted
  }

  function convsListFor(scope: ChatScope = 'space'): ConversationSummary[] {
    return scope === 'hub' ? hubConversations.value : conversations.value
  }

  /** Resolve the ChatGroup a conversation belongs to (space or Hub), or null when ungrouped. */
  function groupForConversation(conversationId: string | null): ChatGroup | null {
    const groupId = summaryOf(conversationId)?.groupId
    if (!groupId) return null
    return (
      chatGroups.value.find((g) => g.id === groupId) ??
      hubChatGroups.value.find((g) => g.id === groupId) ??
      null
    )
  }

  /**
   * Conversations belonging to `groupId` (or Ungrouped when `groupId === null`),
   * sorted with pinned conversations first, then most recently updated
   * (`ORDER BY pinned DESC, updatedAt DESC` within each section).
   */
  function conversationsInGroup(
    groupId: string | null,
    scope: ChatScope = 'space'
  ): ConversationSummary[] {
    const matching = convsListFor(scope).filter((conv) => (conv.groupId ?? null) === groupId)
    return pinnedFirst(matching)
  }

  /**
   * Reload both group lists: the shown space's (when a project is open) and the Hub's.
   * Mirrors `loadConversations` so space switches and MCP self-grouping stay in sync.
   */
  async function loadGroups(): Promise<void> {
    const spaceId = shownSpaceId.value
    const slot = spaceSlotsByChat.for(spaceId)
    const isInitialLoad = slot.groups.length === 0 && hubChatGroups.value.length === 0
    if (isInitialLoad) groupsLoading.value = true
    try {
      const [space, hub] = await Promise.all([
        useAppStore().currentProject ? window.api.chatListGroups('space') : [],
        window.api.chatListGroups('hub')
      ])
      slot.groups = sortGroups(space)
      hubChatGroups.value = sortGroups(hub)
    } catch (err) {
      console.error('[chat-groups] failed to load groups:', err)
      if (isInitialLoad) {
        slot.groups = []
        hubChatGroups.value = []
      }
    } finally {
      if (isInitialLoad) groupsLoading.value = false
    }
  }

  async function createGroup(
    input: CreateChatGroupInput,
    scope: ChatScope = 'space'
  ): Promise<ChatGroup | null> {
    try {
      const created = await window.api.chatCreateGroup(input, scope)
      setGroupsListFor(scope, [...groupsListFor(scope), created])
      return created
    } catch (err) {
      reportPersistFailure('create chat group')(err)
      return null
    }
  }

  async function updateGroup(
    id: string,
    input: UpdateChatGroupInput,
    scope: ChatScope = 'space'
  ): Promise<ChatGroup | null> {
    const list = groupsListFor(scope)
    const idx = list.findIndex((g) => g.id === id)
    if (idx === -1) return null
    const previous = { ...list[idx] }
    const optimistic: ChatGroup = {
      ...previous,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.iconKind !== undefined ? { iconKind: input.iconKind } : {}),
      ...(input.iconValue !== undefined ? { iconValue: input.iconValue } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
      ...(input.collapsed !== undefined ? { collapsed: input.collapsed } : {})
    }
    const next = [...list]
    next[idx] = optimistic
    setGroupsListFor(scope, next)

    try {
      const updated = await window.api.chatUpdateGroup(id, input, scope)
      const current = [...groupsListFor(scope)]
      const curIdx = current.findIndex((g) => g.id === id)
      if (curIdx !== -1) {
        current[curIdx] = updated
        setGroupsListFor(scope, current)
      }
      return updated
    } catch (err) {
      const rollback = [...groupsListFor(scope)]
      const curIdx = rollback.findIndex((g) => g.id === id)
      if (curIdx !== -1) {
        rollback[curIdx] = previous
        setGroupsListFor(scope, rollback)
      }
      reportPersistFailure('update chat group')(err)
      return null
    }
  }

  async function toggleGroupCollapsed(id: string, scope: ChatScope = 'space'): Promise<void> {
    const group = groupsListFor(scope).find((g) => g.id === id)
    if (!group) return
    await updateGroup(id, { collapsed: !group.collapsed }, scope)
  }

  async function reorderGroups(orderedIds: string[], scope: ChatScope = 'space'): Promise<void> {
    const previous = groupsListFor(scope).map((g) => ({ ...g }))
    const orderIndex = new Map(orderedIds.map((id, index) => [id, index]))
    const next = previous.map((g) =>
      orderIndex.has(g.id) ? { ...g, sortOrder: orderIndex.get(g.id)! } : g
    )
    setGroupsListFor(scope, next)

    try {
      await window.api.chatReorderGroups(orderedIds, scope)
    } catch (err) {
      setGroupsListFor(scope, previous)
      reportPersistFailure('reorder chat groups')(err)
    }
  }

  async function deleteGroup(id: string, scope: ChatScope = 'space'): Promise<void> {
    const previousGroups = groupsListFor(scope).map((g) => ({ ...g }))
    if (!previousGroups.some((g) => g.id === id)) return

    const convs = convsListFor(scope)
    const affectedConvIds: string[] = []
    for (const conv of convs) {
      if (conv.groupId === id) {
        affectedConvIds.push(conv.id)
        conv.groupId = null
      }
    }
    setGroupsListFor(
      scope,
      previousGroups.filter((g) => g.id !== id)
    )

    try {
      await window.api.chatDeleteGroup(id, scope)
    } catch (err) {
      setGroupsListFor(scope, previousGroups)
      for (const convId of affectedConvIds) {
        const conv = convsListFor(scope).find((item) => item.id === convId)
        if (conv) conv.groupId = id
      }
      reportPersistFailure('delete chat group')(err)
    }
  }

  async function setConversationGroup(
    conversationId: string,
    groupId: string | null
  ): Promise<void> {
    const conv = summaryOf(conversationId)
    if (!conv) return
    const previousGroupId = conv.groupId ?? null
    if (previousGroupId === groupId) return

    conv.groupId = groupId
    try {
      const res = await runConvWrite(conversationId, 'Moving chat to group', () =>
        window.api.chatSetConversationGroup(conversationId, groupId)
      )
      if (res === null) {
        conv.groupId = previousGroupId
      }
    } catch (err) {
      conv.groupId = previousGroupId
      reportPersistFailure('move chat to group')(err)
    }
  }

  return {
    groupsLoading,
    conversationsInGroup,
    groupForConversation,
    loadGroups,
    createGroup,
    updateGroup,
    toggleGroupCollapsed,
    reorderGroups,
    deleteGroup,
    setConversationGroup
  }
}
