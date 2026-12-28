// @vitest-environment happy-dom

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubWindowApi } from '@renderer/__tests__/mount'
import { createMergeEditor, type MergeHandle } from './merge'

const lines = (...changed: number[]): string =>
  Array.from({ length: 30 }, (_, i) => (changed.includes(i) ? `changed ${i}` : `line ${i}`)).join(
    '\n'
  )

let merge: MergeHandle

beforeEach(() => {
  setActivePinia(createPinia())
  stubWindowApi({})
  merge = createMergeEditor({
    parent: document.body.appendChild(document.createElement('div')),
    original: lines(),
    modified: lines(5, 15, 25),
    layout: 'split',
    languageId: 'plaintext'
  })
})

afterEach(() => merge.destroy())

describe('side-by-side diff', () => {
  it('accepts and reverts the change that navigation stopped at', () => {
    merge.goToNext()
    merge.goToNext()
    expect(merge.chunkState()).toEqual({ total: 3, current: 2 })

    expect(merge.accept()).toBe(true)
    expect(merge.getOriginal()).toBe(lines(15))

    merge.goToNext()
    expect(merge.revert()).toBe(true)
    expect(merge.getModified()).toBe(lines(5, 15))
  })

  it('accepts and reverts every change', () => {
    merge.acceptAll()
    expect(merge.getOriginal()).toBe(lines(5, 15, 25))

    merge.setOriginal(lines())
    merge.revertAll()
    expect(merge.getModified()).toBe(lines())
  })
})
