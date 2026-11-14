import { describe, expect, it } from 'vitest'
import { isForSpace, shownSpaceAfter, type LiveSpace } from '../spaces'

const live = (id: string, visible = false): LiveSpace => ({
  id,
  kind: 'project',
  pmRoot: `/p/${id}`,
  visible
})

describe('shownSpaceAfter', () => {
  it('follows the visible space', () => {
    expect(shownSpaceAfter(null, [live('a'), live('b', true)])).toBe('b')
    expect(shownSpaceAfter('a', [live('a'), live('b', true)])).toBe('b')
  })

  it('keeps the last shown space behind the Hub while it stays live', () => {
    expect(shownSpaceAfter('a', [live('a'), live('b')])).toBe('a')
  })

  it('drops a shown space that is no longer live', () => {
    expect(shownSpaceAfter('a', [live('b')])).toBeNull()
    expect(shownSpaceAfter(null, [])).toBeNull()
  })
})

describe('isForSpace', () => {
  it('passes an untagged event', () => {
    expect(isForSpace(undefined, null)).toBe(true)
    expect(isForSpace({}, 'a')).toBe(true)
  })

  it('passes only events tagged with the shown space', () => {
    expect(isForSpace({ spaceIds: ['a', 'b'] }, 'b')).toBe(true)
    expect(isForSpace({ spaceIds: ['a'] }, 'b')).toBe(false)
    expect(isForSpace({ spaceIds: ['a'] }, null)).toBe(false)
  })
})
