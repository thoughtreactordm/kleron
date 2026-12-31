import { beforeEach, describe, expect, it } from 'vitest'
import { orderQueueItems, resolveQueueCurrent, useHubSideChat } from '../useHubSideChat'

describe('useHubSideChat', () => {
  beforeEach(() => {
    useHubSideChat().close()
  })

  it('starts closed and shares singleton state across callers', () => {
    const a = useHubSideChat()
    const b = useHubSideChat()
    expect(a.isOpen.value).toBe(false)
    expect(a.target.value).toBeNull()

    a.openSpace('space-1', 'conv-1')
    expect(b.isOpen.value).toBe(true)
    expect(b.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-1',
      conversationId: 'conv-1'
    })

    b.close()
    expect(a.isOpen.value).toBe(false)
    expect(a.target.value).toBeNull()
  })

  it('switches cleanly between space, familiar, and queue targets', () => {
    const sideChat = useHubSideChat()

    sideChat.openSpace('space-a')
    expect(sideChat.target.value).toEqual({ kind: 'space', spaceId: 'space-a' })

    sideChat.openFamiliar('vivi', 'thread-vivi')
    expect(sideChat.target.value).toEqual({
      kind: 'familiar',
      familiarId: 'vivi',
      threadId: 'thread-vivi'
    })

    sideChat.openQueue('ask-1')
    expect(sideChat.target.value).toEqual({
      kind: 'queue',
      currentKey: 'ask-1',
      skippedKeys: []
    })
  })

  it('tracks skipped keys and current key in queue mode only', () => {
    const sideChat = useHubSideChat()

    // No-op when not in queue mode.
    sideChat.openSpace('space-a')
    sideChat.skipQueueKey('item-1')
    sideChat.setQueueCurrentKey('item-2')
    expect(sideChat.target.value).toEqual({ kind: 'space', spaceId: 'space-a' })

    // Queue mode tracks skips and clears currentKey when the current item is skipped.
    sideChat.openQueue('item-1')
    sideChat.skipQueueKey('item-1')
    expect(sideChat.target.value).toEqual({
      kind: 'queue',
      currentKey: null,
      skippedKeys: ['item-1']
    })

    sideChat.setQueueCurrentKey('item-2')
    sideChat.skipQueueKey('item-2')
    expect(sideChat.target.value).toEqual({
      kind: 'queue',
      currentKey: null,
      skippedKeys: ['item-1', 'item-2']
    })

    // Re-skipping moves an item to the tail without duplicates.
    sideChat.skipQueueKey('item-1')
    expect(sideChat.target.value).toEqual({
      kind: 'queue',
      currentKey: null,
      skippedKeys: ['item-2', 'item-1']
    })
  })
})

describe('orderQueueItems & resolveQueueCurrent', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

  it('rotates skipped items to the tail while keeping unskipped items oldest-first', () => {
    expect(orderQueueItems(items, []).map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(orderQueueItems(items, ['a']).map((i) => i.id)).toEqual(['b', 'c', 'a'])
    expect(orderQueueItems(items, ['b', 'a']).map((i) => i.id)).toEqual(['c', 'b', 'a'])
  })

  it('resolves explicit currentKey or falls back to the head of the ordered queue', () => {
    expect(resolveQueueCurrent(items, 'b')).toEqual({ item: { id: 'b' }, index: 1 })
    expect(resolveQueueCurrent(items, 'missing')).toEqual({ item: { id: 'a' }, index: 0 })
    expect(resolveQueueCurrent([], 'a')).toEqual({ item: null, index: -1 })
  })
})
