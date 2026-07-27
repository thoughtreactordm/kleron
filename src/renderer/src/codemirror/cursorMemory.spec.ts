import { beforeEach, describe, expect, it } from 'vitest'
import {
  _resetCursorMemory,
  forgetCursor,
  recallCursor,
  rememberCursor,
  type CursorPosition
} from './cursorMemory'

beforeEach(() => {
  _resetCursorMemory()
})

const at = (offset: number): CursorPosition => ({ anchor: offset, head: offset })

describe('rememberCursor / recallCursor', () => {
  it('returns null for a file that has not been open this session', () => {
    expect(recallCursor('/home/m/a.ts')).toBeNull()
  })

  it('round-trips a caret', () => {
    rememberCursor('/home/m/a.ts', at(42))
    expect(recallCursor('/home/m/a.ts')).toEqual({ anchor: 42, head: 42 })
  })

  it('keeps a selection range, not just the head', () => {
    rememberCursor('/home/m/a.ts', { anchor: 10, head: 25 })
    expect(recallCursor('/home/m/a.ts')).toEqual({ anchor: 10, head: 25 })
  })

  it('replaces the previous position rather than accumulating', () => {
    rememberCursor('/home/m/a.ts', at(1))
    rememberCursor('/home/m/a.ts', at(2))
    expect(recallCursor('/home/m/a.ts')).toEqual(at(2))
  })

  it('keeps files independent', () => {
    rememberCursor('/home/m/a.ts', at(1))
    rememberCursor('/home/m/b.ts', at(2))
    expect(recallCursor('/home/m/a.ts')).toEqual(at(1))
    expect(recallCursor('/home/m/b.ts')).toEqual(at(2))
  })

  it('survives recall, so reopening twice restores twice', () => {
    rememberCursor('/home/m/a.ts', at(7))
    expect(recallCursor('/home/m/a.ts')).toEqual(at(7))
    expect(recallCursor('/home/m/a.ts')).toEqual(at(7))
  })

  it('treats paths the same way the document registry does', () => {
    rememberCursor('C:\\src\\a.ts', at(3))
    expect(recallCursor('c:/src/a.ts')).toEqual(at(3))
  })
})

describe('forgetCursor', () => {
  it('drops the entry', () => {
    rememberCursor('/home/m/a.ts', at(5))
    forgetCursor('/home/m/a.ts')
    expect(recallCursor('/home/m/a.ts')).toBeNull()
  })

  it('is a no-op for an unknown path', () => {
    expect(() => forgetCursor('/home/m/nope.ts')).not.toThrow()
  })
})

describe('eviction', () => {
  it('bounds the map so a long session cannot grow without limit', () => {
    for (let i = 0; i < 250; i++) rememberCursor(`/home/m/f${i}.ts`, at(i))

    // The 50 oldest are gone, the newest 200 remain.
    expect(recallCursor('/home/m/f0.ts')).toBeNull()
    expect(recallCursor('/home/m/f49.ts')).toBeNull()
    expect(recallCursor('/home/m/f50.ts')).toEqual(at(50))
    expect(recallCursor('/home/m/f249.ts')).toEqual(at(249))
  })

  it('does not evict a file that keeps being reopened', () => {
    rememberCursor('/home/m/hot.ts', at(1))

    for (let i = 0; i < 199; i++) {
      rememberCursor(`/home/m/f${i}.ts`, at(i))
      // Recalling counts as a use, which is what keeps it off the eviction end.
      recallCursor('/home/m/hot.ts')
    }
    for (let i = 200; i < 260; i++) rememberCursor(`/home/m/f${i}.ts`, at(i))

    expect(recallCursor('/home/m/hot.ts')).toEqual(at(1))
  })

  it('re-recording an existing path does not consume a new slot', () => {
    for (let i = 0; i < 200; i++) rememberCursor(`/home/m/f${i}.ts`, at(i))
    rememberCursor('/home/m/f0.ts', at(999))

    expect(recallCursor('/home/m/f1.ts')).toEqual(at(1))
    expect(recallCursor('/home/m/f0.ts')).toEqual(at(999))
  })
})
