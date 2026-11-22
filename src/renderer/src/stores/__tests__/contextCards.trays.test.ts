import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useContextCardsStore } from '../contextCards'
import { useChatStore } from '../chat'
import type { ContextCard } from '@shared/contextCards'

// ---------------------------------------------------------------------------
// SK10 — pin trays keyed by tray: one per conversation, apart from the focused chat's.
// ---------------------------------------------------------------------------

function makeCard(id: string, type: ContextCard['type'] = 'file'): ContextCard {
  return {
    id,
    type,
    title: id,
    summary: '',
    content: `${id} body`,
    source: { panelId: 'test', metadata: {} },
    pinned: true,
    createdAt: 0
  }
}

describe('contextCards — trays (SK10)', () => {
  let store: ReturnType<typeof useContextCardsStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useContextCardsStore()
  })

  it("keeps another tray apart from the focused chat's", () => {
    const tray = 'conv-other'
    store.add(makeCard('chat-pin'))
    store.add(makeCard('other-pin'), tray)

    expect(store.pinnedCards.map((c) => c.id)).toEqual(['chat-pin'])
    expect(store.pinnedCardsFor(tray).map((c) => c.id)).toEqual(['other-pin'])
    expect(store.serialize(undefined, tray)).toContain('--- file: other-pin ---')
    expect(store.serialize(undefined, tray)).not.toContain('chat-pin')

    store.clearAll(tray)
    expect(store.cardCountFor(tray)).toBe(0)
    expect(store.cardCount).toBe(1)
  })

  it("chat's pinnedCardsFor reads the conversation's tray", () => {
    store.add(makeCard('a'), 'conv-1')
    expect(
      useChatStore()
        .pinnedCardsFor('conv-1')
        .map((c) => c.id)
    ).toEqual(['a'])
    expect(useChatStore().pinnedCardsFor(null)).toEqual([])
  })

  it('moves the draft tray to a new conversation and drops trays', () => {
    store.add(makeCard('draft-pin'), null)
    store.moveTray(null, 'conv-2')
    expect(store.pinnedCardsFor(null)).toEqual([])
    expect(store.pinnedCardsFor('conv-2').map((c) => c.id)).toEqual(['draft-pin'])

    store.dropTray('conv-2')
    expect(store.pinnedCardsFor('conv-2')).toEqual([])
  })

  it('serializes images as files every brand can read', () => {
    const tray = 'conv-other'
    store.add({ ...makeCard('shot.png', 'image'), content: 'data:image/png;base64,AA' }, tray)
    const text = store.serialize(
      { imageMode: 'file', imagePaths: { 'shot.png': '/attach/shot.png' } },
      tray
    )
    expect(text).toContain('[Image: /attach/shot.png — read this file to view the image]')
  })
})
