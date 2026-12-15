import { describe, expect, it, vi } from 'vitest'
import type { ChatGroup } from '@shared/chatDb'
import { useChatGroupDnd } from '../useChatGroupDnd'

function makeGroup(id: string, name: string, sortOrder: number): ChatGroup {
  return {
    id,
    name,
    iconKind: 'lucide',
    iconValue: 'i-lucide-folder',
    color: null,
    sortOrder,
    collapsed: false,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeDragEvent(): DragEvent {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    dataTransfer: {
      setData: vi.fn(),
      effectAllowed: 'none',
      dropEffect: 'none'
    }
  } as unknown as DragEvent
}

describe('useChatGroupDnd', () => {
  function setup(): {
    dnd: ReturnType<typeof useChatGroupDnd>
    groups: ChatGroup[]
    onReorderGroups: ReturnType<typeof vi.fn>
    onMoveChat: ReturnType<typeof vi.fn>
  } {
    const groups = [
      makeGroup('g1', 'Alpha', 0),
      makeGroup('g2', 'Beta', 1),
      makeGroup('g3', 'Gamma', 2)
    ]
    const membership: Record<string, string[]> = {
      g1: ['c1', 'c2'],
      g2: ['c3'],
      g3: [],
      __ungrouped: ['c4']
    }
    const onReorderGroups = vi.fn()
    const onMoveChat = vi.fn()

    const dnd = useChatGroupDnd({
      groups: () => groups,
      chatIdsInGroup: (groupId) => membership[groupId ?? '__ungrouped'] ?? [],
      onReorderGroups,
      onMoveChat
    })

    return { dnd, groups, onReorderGroups, onMoveChat }
  }

  it('reorders groups when dragging a group header onto another group header', () => {
    const { dnd, onReorderGroups, onMoveChat } = setup()

    dnd.onGroupDragStart(makeDragEvent(), 'g3')
    expect(dnd.draggingGroupId.value).toBe('g3')
    expect(dnd.draggingChatId.value).toBeNull()

    dnd.onGroupHeaderDragOver(makeDragEvent(), 'g1', 0)
    expect(dnd.groupDropPosition(0, 3)).toBe('before')
    expect(dnd.isChatDropTarget('g1')).toBe(false)

    dnd.onDrop(makeDragEvent())
    expect(onReorderGroups).toHaveBeenCalledWith(['g3', 'g1', 'g2'])
    expect(onMoveChat).not.toHaveBeenCalled()
    expect(dnd.draggingGroupId.value).toBeNull()
  })

  it('moves an ungrouped chat into a group when dropped on a group header', () => {
    const { dnd, onReorderGroups, onMoveChat } = setup()

    dnd.onChatDragStart(makeDragEvent(), 'c4')
    dnd.onGroupHeaderDragOver(makeDragEvent(), 'g2', 1)
    expect(dnd.isChatDropTarget('g2')).toBe(true)
    expect(dnd.dropChatTargetGroupId.value).toBe('g2')
    expect(dnd.groupDropPosition(1, 3)).toBeNull()

    dnd.onDrop(makeDragEvent())
    expect(onMoveChat).toHaveBeenCalledWith('c4', 'g2')
    expect(onReorderGroups).not.toHaveBeenCalled()
    expect(dnd.draggingChatId.value).toBeNull()
  })

  it('moves a chat between groups when dropped on another group body', () => {
    const { dnd, onMoveChat } = setup()

    dnd.onChatDragStart(makeDragEvent(), 'c1')
    dnd.onGroupBodyDragOver(makeDragEvent(), 'g3')
    expect(dnd.isChatDropTarget('g3')).toBe(true)

    dnd.onDrop(makeDragEvent())
    expect(onMoveChat).toHaveBeenCalledWith('c1', 'g3')
  })

  it('ungroups a chat when dropped on the Ungrouped section', () => {
    const { dnd, onMoveChat } = setup()

    dnd.onChatDragStart(makeDragEvent(), 'c3')
    dnd.onUngroupedDragOver(makeDragEvent())
    expect(dnd.isChatDropTarget(null)).toBe(true)
    expect(dnd.dropChatTargetGroupId.value).toBeNull()

    dnd.onDrop(makeDragEvent())
    expect(onMoveChat).toHaveBeenCalledWith('c3', null)
  })

  it('does not call onMoveChat when dropping a chat onto its current group', () => {
    const { dnd, onMoveChat } = setup()

    dnd.onChatDragStart(makeDragEvent(), 'c1')
    dnd.onGroupHeaderDragOver(makeDragEvent(), 'g1', 0)
    dnd.onDrop(makeDragEvent())

    expect(onMoveChat).not.toHaveBeenCalled()
  })

  it('supports programmatic keyboard moves and generates row move-to-group menu items', () => {
    const { dnd, onReorderGroups, onMoveChat } = setup()

    dnd.moveGroupBy('g2', -1)
    expect(onReorderGroups).toHaveBeenCalledWith(['g2', 'g1', 'g3'])

    dnd.moveChatToGroup('c1', 'g2')
    expect(onMoveChat).toHaveBeenCalledWith('c1', 'g2')

    const items = dnd.chatGroupMoveItems('c1', 'g1')
    expect(items.map((i) => i.label)).toEqual(['Beta', 'Gamma', 'Ungrouped'])
  })
})
