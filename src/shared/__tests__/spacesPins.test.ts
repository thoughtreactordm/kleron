import { describe, expect, it } from 'vitest'
import { dropPin, movePin, pinnedIds, type SpaceEntry } from '../spaces'

const entry = (id: string, pinOrder?: number): SpaceEntry => ({
  id,
  kind: 'project',
  name: id,
  location: { type: 'local', path: `/p/${id}` },
  pinned: pinOrder !== undefined,
  ...(pinOrder !== undefined && { pinOrder }),
  lastOpened: '2026-11-13T00:00:00.000Z'
})

// Registry order is by lastOpened, not pin order, so the helpers must sort.
const entries = [entry('c', 2), entry('x'), entry('a', 0), entry('b', 1)]

describe('pin order helpers', () => {
  it('lists pins by slot, ignoring unpinned spaces', () => {
    expect(pinnedIds(entries)).toEqual(['a', 'b', 'c'])
  })

  it('moves a pin before another, or to the end', () => {
    expect(movePin(entries, 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(movePin(entries, 'a', null)).toEqual(['b', 'c', 'a'])
    expect(movePin(entries, 'a', 'c')).toEqual(['b', 'a', 'c'])
  })

  it('leaves the order alone for an unpinned or unknown id', () => {
    expect(movePin(entries, 'x', 'a')).toEqual(['a', 'b', 'c'])
    expect(movePin(entries, 'nope', null)).toEqual(['a', 'b', 'c'])
  })

  it('a drop takes the target slot, whichever way the pin moves', () => {
    expect(dropPin(entries, 'a', 'b')).toEqual(['b', 'a', 'c'])
    expect(dropPin(entries, 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(dropPin(entries, 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(dropPin(entries, 'b', 'b')).toEqual(['a', 'b', 'c'])
  })
})
