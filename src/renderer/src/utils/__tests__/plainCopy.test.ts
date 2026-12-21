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

  it('unwraps reactive Map/Set containers to their raw targets', () => {
    const map = reactive(new Map([['k', 1]]))
    const out = toPlain(map)
    expect(isReactive(out)).toBe(false)
    expect(out).toBeInstanceOf(Map)
    expect(() => structuredClone(out)).not.toThrow()
  })

  it('preserves array holes', () => {
    const input: number[] = new Array(3)
    input[0] = 1
    input[2] = 3
    const out = toPlain(input)
    expect(out.length).toBe(3)
    expect(1 in out).toBe(false)
  })

  it('keeps a __proto__ key as data instead of mutating the prototype', () => {
    const input = JSON.parse('{"__proto__":{"x":1}}') as Record<string, unknown>
    const out = toPlain(input)
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true)
    expect(() => structuredClone(out)).not.toThrow()
  })
})
