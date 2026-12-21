// toPlain unwraps Vue reactive proxies into structured-cloneable plain data.
import { describe, it, expect } from 'vitest'
import { ref, reactive, isReactive } from 'vue'
import { toPlain } from '../plainCopy'

describe('toPlain', () => {
  it('unwraps a ref array proxy into a plain cloneable array', () => {
    const selection = ref(['/proj/a.txt', '/proj/b.txt'])
    const out = toPlain(selection.value)
    expect(isReactive(out)).toBe(false)
    expect(out).toEqual(['/proj/a.txt', '/proj/b.txt'])
    expect(() => structuredClone(out)).not.toThrow()
    expect(out).not.toBe(selection.value)
  })

  it('unwraps nested reactive objects and arrays', () => {
    const state = reactive({ paths: ['/proj/a.txt'], meta: { tags: ['x'] } })
    const out = toPlain(state)
    expect(isReactive(out)).toBe(false)
    expect(isReactive(out.paths)).toBe(false)
    expect(isReactive(out.meta)).toBe(false)
    expect(isReactive(out.meta.tags)).toBe(false)
    expect(out).toEqual({ paths: ['/proj/a.txt'], meta: { tags: ['x'] } })
    expect(() => structuredClone(out)).not.toThrow()
  })

  it('passes primitives and non-plain objects through by reference', () => {
    const when = new Date(0)
    const bytes = new Uint8Array([1, 2])
    const map = new Map([['k', 1]])
    expect(toPlain(42)).toBe(42)
    expect(toPlain('s')).toBe('s')
    expect(toPlain(null)).toBe(null)
    expect(toPlain(when)).toBe(when)
    expect(toPlain(bytes)).toBe(bytes)
    expect(toPlain(map)).toBe(map)
  })

  it('preserves cycles', () => {
    const input: Record<string, unknown> = { name: 'root' }
    input.self = input
    const out = toPlain(input)
    expect(out).not.toBe(input)
    expect(out.self).toBe(out)
  })

  it('copies already-plain input into fresh containers with equal values', () => {
    const input = { paths: ['/proj/a.txt'] }
    const out = toPlain(input)
    expect(out).toEqual(input)
    expect(out).not.toBe(input)
    expect(out.paths).not.toBe(input.paths)
  })
})
