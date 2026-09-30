import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useContextCardsStore } from '../contextCards'
import type { ContextCard } from '@shared/contextCards'
import { CARD_INTENT_DEFAULTS } from '@shared/contextCards'

// ---------------------------------------------------------------------------
// WS10-5 — per-type intent hints on pinned context cards.
// ---------------------------------------------------------------------------

function makeCard(partial: Partial<ContextCard> & Pick<ContextCard, 'id' | 'type'>): ContextCard {
  return {
    title: partial.title ?? partial.id,
    summary: partial.summary ?? '',
    content: partial.content ?? '',
    source: partial.source ?? { panelId: 'test', metadata: {} },
    pinned: true,
    createdAt: 0,
    ...partial
  }
}

describe('contextCards — intent hints (WS10-5)', () => {
  let store: ReturnType<typeof useContextCardsStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useContextCardsStore()
  })

  it('defaults hint to the per-type CARD_INTENT_DEFAULTS on add', () => {
    store.add(makeCard({ id: 'k1', type: 'kanban-card' }))
    store.add(makeCard({ id: 'f1', type: 'file' }))
    store.add(makeCard({ id: 'i1', type: 'image', content: 'data:image/png;base64,AA' }))
    store.add(makeCard({ id: 't1', type: 'terminal-output' }))
    store.add(makeCard({ id: 'p1', type: 'pasted-text', content: 'note' }))

    expect(store.cards.find((c) => c.id === 'k1')?.hint).toBe(CARD_INTENT_DEFAULTS['kanban-card'])
    expect(store.cards.find((c) => c.id === 'f1')?.hint).toBe(CARD_INTENT_DEFAULTS.file)
    expect(store.cards.find((c) => c.id === 'i1')?.hint).toBe(CARD_INTENT_DEFAULTS.image)
    expect(store.cards.find((c) => c.id === 't1')?.hint).toBe(
      CARD_INTENT_DEFAULTS['terminal-output']
    )
    expect(store.cards.find((c) => c.id === 'p1')?.hint).toBe(CARD_INTENT_DEFAULTS['pasted-text'])
  })

  it('preserves an explicitly provided hint on add', () => {
    store.add(makeCard({ id: 'k1', type: 'kanban-card', hint: 'ship this tonight' }))
    expect(store.cards[0]?.hint).toBe('ship this tonight')
  })

  it('setHint updates and clear (empty string) omits intent from serialize', () => {
    store.add(makeCard({ id: 'k1', type: 'kanban-card', title: 'WS10-5', content: 'body' }))
    expect(store.serialize()).toContain('Intent: work this card')

    store.setHint('k1', '')
    expect(store.serialize()).not.toContain('Intent:')
    expect(store.serialize()).toContain('--- card: WS10-5 ---')
  })

  it('serialize includes the intent line for text cards', () => {
    store.add(
      makeCard({
        id: 'f1',
        type: 'file',
        title: 'foo.ts',
        preview: 'const x = 1'
      })
    )
    const out = store.serialize()
    expect(out).toContain('--- file: foo.ts ---')
    expect(out).toContain('Intent: review this')
    expect(out).toContain('const x = 1')
  })

  it('customHintPrefix is empty for defaults and emits only customized hints', () => {
    store.add(makeCard({ id: 'k1', type: 'kanban-card', content: 'a' }))
    store.add(makeCard({ id: 'f1', type: 'file', content: 'b' }))
    expect(store.customHintPrefix()).toBe('')

    store.setHint('k1', 'implement and open a PR')
    expect(store.customHintPrefix()).toBe('implement and open a PR')

    store.setHint('f1', 'focus on the export')
    expect(store.customHintPrefix()).toBe('implement and open a PR\nfocus on the export')
  })

  it('customHintPrefix ignores cleared hints', () => {
    store.add(makeCard({ id: 'k1', type: 'kanban-card', hint: 'do the thing' }))
    store.setHint('k1', '')
    expect(store.customHintPrefix()).toBe('')
  })

  it('pins stay isolated per conversation', () => {
    store.add(makeCard({ id: 'a1', type: 'file', title: 'a.ts' }), 'conv-a')
    store.add(makeCard({ id: 'b1', type: 'file', title: 'b.ts' }), 'conv-b')

    expect(store.cardsFor('conv-a').map((c) => c.id)).toEqual(['a1'])
    expect(store.cardsFor('conv-b').map((c) => c.id)).toEqual(['b1'])
    expect(store.serialize(undefined, 'conv-a')).toContain('a.ts')
    expect(store.serialize(undefined, 'conv-a')).not.toContain('b.ts')
    expect(store.serialize(undefined, 'conv-b')).toContain('b.ts')
  })
})

describe('contextCards — max pinned limit', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('window', { api: { settingsSet: vi.fn(async () => undefined) } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('drops the oldest card once contextCards.maxPinned is reached', async () => {
    const { useSettingsStore } = await import('../settings')
    await useSettingsStore().set('contextCards.maxPinned', 2)
    const store = useContextCardsStore()

    store.add(makeCard({ id: 'a', type: 'file' }))
    store.add(makeCard({ id: 'b', type: 'file' }))
    store.add(makeCard({ id: 'c', type: 'file' }))

    expect(store.cards.map((c) => c.id)).toEqual(['b', 'c'])
  })
})
