// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import type { LspLocation } from '@shared/lsp'
import { stubWindowApi } from '@renderer/__tests__/mount'
import { clickToDefinitionExtension } from './clickToDefinition'

let answer: (locations: LspLocation[] | null) => void
vi.mock('./navigation', () => ({
  definitionsAt: () => new Promise((resolve) => (answer = resolve)),
  goToDefinitionAt: () => true
}))

describe('definition underline', () => {
  let view: EditorView

  beforeEach(() => {
    stubWindowApi()
    view = new EditorView({
      doc: 'word    next',
      parent: document.body,
      extensions: clickToDefinitionExtension()
    })
  })
  afterEach(() => view.destroy())

  function hover(pos: number): void {
    vi.spyOn(view, 'posAtCoords').mockReturnValue(pos)
    view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { ctrlKey: true, bubbles: true }))
  }

  async function underlinedAfterAnswer(): Promise<string | undefined> {
    answer([{} as LspLocation])
    await new Promise((r) => setTimeout(r))
    return view.dom.querySelector('.cm-definitionLink')?.textContent
  }

  it('marks the word once the server confirms a target', async () => {
    hover(1)
    expect(await underlinedAfterAnswer()).toBe('word')
  })

  it('ignores an answer that arrives after the pointer moved to blank space', async () => {
    hover(1)
    hover(6)
    expect(await underlinedAfterAnswer()).toBeUndefined()
  })

  it('ignores an answer that arrives after an edit', async () => {
    hover(9)
    view.dispatch({ changes: { from: 0, insert: 'abc' } })
    expect(await underlinedAfterAnswer()).toBeUndefined()
  })
})
