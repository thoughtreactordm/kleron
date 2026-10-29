import { describe, expect, it } from 'vitest'
import type { FamiliarFeedCard } from '@shared/familiar/types'
import { keepUnchanged } from '../familiar'

// ---------------------------------------------------------------------------
// The Summary feed's reload keeps every unchanged card as the same object, so
// the inbox re-renders only the cards main actually changed.
// ---------------------------------------------------------------------------

function card(id: string, headline = `Card ${id}`): FamiliarFeedCard {
  return {
    id,
    kind: 'run',
    runId: `run-${id}`,
    mandateId: 'm1',
    updates: [{ at: 1, author: 'host', headline }],
    readAt: null,
    createdAt: 1,
    updatedAt: 1,
    pinned: false,
    item: null,
    run: null,
    chain: null
  } as FamiliarFeedCard
}

/** A reload: main sends fresh copies of every card. */
const reload = (cards: FamiliarFeedCard[]): FamiliarFeedCard[] => structuredClone(cards)

describe('keepUnchanged', () => {
  it('keeps unchanged cards and swaps the one that changed', () => {
    const signatures = new WeakMap<FamiliarFeedCard, string>()
    const first = keepUnchanged([], [card('a'), card('b'), card('c')], signatures)

    const sent = reload(first)
    sent[1] = card('b', 'Finished')
    const next = keepUnchanged(first, sent, signatures)

    expect(next).not.toBe(first)
    expect(next[0]).toBe(first[0])
    expect(next[1]).not.toBe(first[1])
    expect(next[1].updates[0].headline).toBe('Finished')
    expect(next[2]).toBe(first[2])
  })

  it('returns the same list when nothing changed, so nothing re-renders', () => {
    const signatures = new WeakMap<FamiliarFeedCard, string>()
    const first = keepUnchanged([], [card('a'), card('b')], signatures)
    expect(keepUnchanged(first, reload(first), signatures)).toBe(first)
  })

  it('keeps the cards but not the list when only the order or the set changed', () => {
    const signatures = new WeakMap<FamiliarFeedCard, string>()
    const first = keepUnchanged([], [card('a'), card('b')], signatures)

    const swapped = keepUnchanged(first, reload([first[1], first[0]]), signatures)
    expect(swapped).not.toBe(first)
    expect(swapped).toEqual([first[1], first[0]])
    expect(swapped[0]).toBe(first[1])

    const grown = keepUnchanged(swapped, [...reload(swapped), card('c')], signatures)
    expect(grown.slice(0, 2)).toEqual(swapped)
    expect(grown[0]).toBe(swapped[0])
    expect(grown[2].id).toBe('c')
    // The new card is remembered, so the next reload keeps it too.
    expect(keepUnchanged(grown, reload(grown), signatures)).toBe(grown)
  })
})
