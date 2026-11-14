import { beforeEach, describe, expect, it } from 'vitest'
import { forgetShown, recentlyShown, warmSpaceIds } from '../spaceGrids'
import { shownSpaceId } from '../spaceScope'

// WS35-12 (spec-hub H21): the shown space and the most recently shown live
// ones keep their grids; the least recently shown is evicted first.

describe('warmSpaceIds', () => {
  it('keeps the most recently shown live spaces, the shown one first', () => {
    expect(warmSpaceIds(['d', 'c', 'b', 'a'], ['a', 'b', 'c', 'd'], 3)).toEqual(['d', 'c', 'b'])
  })

  it('skips spaces that are no longer live', () => {
    expect(warmSpaceIds(['d', 'c', 'b', 'a'], ['a', 'b', 'd'], 3)).toEqual(['d', 'b', 'a'])
  })

  it('always keeps at least the shown space', () => {
    expect(warmSpaceIds(['b', 'a'], ['a', 'b'], 0)).toEqual(['b'])
    expect(warmSpaceIds(['b', 'a'], ['a', 'b'], Number.NaN)).toEqual(['b'])
  })
})

describe('recentlyShown', () => {
  beforeEach(() => {
    shownSpaceId.value = null
    recentlyShown.value = []
  })

  it('moves each shown space to the front', () => {
    for (const id of ['a', 'b', 'c', 'a']) shownSpaceId.value = id
    expect(recentlyShown.value).toEqual(['a', 'c', 'b'])
    // Showing no space (the shown one closed) keeps the order.
    shownSpaceId.value = null
    expect(recentlyShown.value).toEqual(['a', 'c', 'b'])
  })

  it('forgets a closed space', () => {
    for (const id of ['a', 'b']) shownSpaceId.value = id
    forgetShown('a')
    expect(recentlyShown.value).toEqual(['b'])
  })

  it('evicts the least recently shown once four spaces are live', () => {
    for (const id of ['a', 'b', 'c', 'd']) shownSpaceId.value = id
    expect(warmSpaceIds(recentlyShown.value, ['a', 'b', 'c', 'd'], 3)).toEqual(['d', 'c', 'b'])
    // Back to a: rebuilt, and now b is the oldest.
    shownSpaceId.value = 'a'
    expect(warmSpaceIds(recentlyShown.value, ['a', 'b', 'c', 'd'], 3)).toEqual(['a', 'd', 'c'])
  })
})
