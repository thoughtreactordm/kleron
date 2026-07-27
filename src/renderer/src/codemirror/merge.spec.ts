import { describe, expect, it } from 'vitest'
import { Chunk } from '@codemirror/merge'
import { chunkNear, collapseFor, indexOfChunkAt } from './merge'

/**
 * `MergeView` itself needs real layout measurement, so what is tested here is
 * the logic Kleron adds on top: how a cursor position maps onto a chunk, which
 * is what makes the toolbar's accept/revert buttons act on the change the user
 * means.
 */

/** A chunk covering the same offsets on both sides — enough for position logic. */
function chunkAt(from: number, to: number): Chunk {
  return new Chunk([], from, to, from, to)
}

describe('chunkNear', () => {
  const chunks = [chunkAt(10, 20), chunkAt(50, 60), chunkAt(90, 100)]

  it('returns the chunk containing the position', () => {
    expect(chunkNear(chunks, 55, 'b')).toBe(chunks[1])
  })

  it('includes both boundaries of a chunk', () => {
    expect(chunkNear(chunks, 50, 'b')).toBe(chunks[1])
    // `endB` stops one short of `toB` when the chunk covers whole lines.
    expect(chunkNear(chunks, chunks[1].endB, 'b')).toBe(chunks[1])
  })

  it('falls forward to the next chunk when the position is between chunks', () => {
    // The reviewer has not clicked into the document yet: offset 0 must still
    // resolve the first change rather than reporting "nothing to do".
    expect(chunkNear(chunks, 0, 'b')).toBe(chunks[0])
    expect(chunkNear(chunks, 30, 'b')).toBe(chunks[1])
  })

  it('returns null past the last chunk', () => {
    expect(chunkNear(chunks, 500, 'b')).toBeNull()
  })

  it('returns null when there is nothing to resolve', () => {
    expect(chunkNear([], 0, 'b')).toBeNull()
  })

  it('reads the a-side offsets when asked for side a', () => {
    const shifted = [new Chunk([], 100, 110, 0, 5)]
    expect(chunkNear(shifted, 105, 'a')).toBe(shifted[0])
    expect(chunkNear(shifted, 105, 'b')).toBeNull()
  })
})

describe('indexOfChunkAt', () => {
  const chunks = [chunkAt(10, 20), chunkAt(50, 60)]

  it('is 1-based, for display as "N of M"', () => {
    expect(indexOfChunkAt(chunks, 15, 'b')).toBe(1)
    expect(indexOfChunkAt(chunks, 55, 'b')).toBe(2)
  })

  it('is 0 outside any chunk — it does not fall forward', () => {
    // Unlike `chunkNear`: the counter reports where the caret *is*, and claiming
    // "1 of 2" while the caret sits in untouched code would be a lie.
    expect(indexOfChunkAt(chunks, 30, 'b')).toBe(0)
    expect(indexOfChunkAt([], 0, 'b')).toBe(0)
  })
})

describe('collapseFor', () => {
  const short = 'x\n'.repeat(100)
  const long = 'x\n'.repeat(1000)

  it('leaves small diffs fully expanded', () => {
    expect(collapseFor(short, short)).toBeUndefined()
  })

  it('collapses once either side is large', () => {
    expect(collapseFor(short, long)).toBeDefined()
    expect(collapseFor(long, short)).toBeDefined()
  })

  it('keeps context lines around each change', () => {
    const config = collapseFor(long, long)
    expect(config?.margin).toBeGreaterThan(0)
    expect(config?.minSize).toBeGreaterThan(config!.margin)
  })
})
