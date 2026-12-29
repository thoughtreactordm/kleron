// @vitest-environment happy-dom

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubWindowApi } from '@renderer/__tests__/mount'
import { createMergeEditor, type CreateMergeEditorOptions, type MergeHandle } from './merge'

const lines = (...changed: number[]): string =>
  Array.from({ length: 30 }, (_, i) => (changed.includes(i) ? `changed ${i}` : `line ${i}`)).join(
    '\n'
  )

let merge: MergeHandle

function open(options: Partial<CreateMergeEditorOptions>): void {
  merge = createMergeEditor({
    parent: document.body.appendChild(document.createElement('div')),
    original: lines(),
    modified: lines(5, 15, 25),
    layout: 'split',
    languageId: 'plaintext',
    ...options
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  stubWindowApi({})
})

afterEach(() => merge.destroy())

describe('line endings', () => {
  it.each(['split', 'unified'] as const)('keeps CRLF on the modified side (%s)', (layout) => {
    const changes: string[] = []
    open({
      layout,
      original: 'a\nb\n',
      modified: 'a\r\nc\r\n',
      onModifiedChange: (text) => changes.push(text)
    })
    expect(merge.getModified()).toBe('a\r\nc\r\n')
    merge.view.dispatch({ changes: { from: 0, insert: 'x' } })
    expect(changes).toEqual(['xa\r\nc\r\n'])
    // The same text again is no change.
    merge.setModified('xa\r\nc\r\n')
    expect(changes).toHaveLength(1)
    merge.setModified('a\nd\n')
    expect(merge.getModified()).toBe('a\nd\n')
  })
})

describe('side-by-side diff', () => {
  beforeEach(() => open({}))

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
