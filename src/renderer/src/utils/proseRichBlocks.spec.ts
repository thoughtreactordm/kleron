import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import { Document } from '@tiptap/extension-document'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Text } from '@tiptap/extension-text'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { addRowBefore, tableEditing } from '@tiptap/pm/tables'
import { PROSE_RICH_BLOCKS, calloutTone, headerRowPlugin, mathSources } from './proseRichBlocks'
import { checkFidelity } from './proseFidelity'

const schema = getSchema([Document, Paragraph, Text, ...PROSE_RICH_BLOCKS])

const cell = (type: string, text: string): object => ({
  type,
  content: [{ type: 'text', text }]
})

describe('table header row', () => {
  it('keeps the first row as the only header row when a row is added above it', () => {
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [cell('tableHeader', 'h')] },
            { type: 'tableRow', content: [cell('tableCell', 'b')] }
          ]
        }
      ]
    })
    let state = EditorState.create({ doc, plugins: [tableEditing(), headerRowPlugin()] })
    // Caret in the header cell (table 0 → row 1 → cell 2 → text 3).
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
    addRowBefore(state, (tr) => {
      state = state.apply(tr)
    })

    const types: string[][] = []
    state.doc.firstChild!.forEach((row) => {
      const cells: string[] = []
      row.forEach((c) => cells.push(c.type.name))
      types.push(cells)
    })
    expect(types).toEqual([['tableHeader'], ['tableCell'], ['tableCell']])
  })
})

describe('callout tones', () => {
  it('maps types case-insensitively, with Obsidian aliases and a note fallback', () => {
    expect(calloutTone('WARNING').label).toBe('Warning')
    expect(calloutTone('hint').label).toBe('Tip')
    expect(calloutTone('my-custom').label).toBe('Note')
  })
})

describe('math', () => {
  it('collects TeX in document order', () => {
    expect(
      mathSources({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: 'a' } }] },
          { type: 'mathBlock', attrs: { latex: '\nb\n' } }
        ]
      })
    ).toEqual(['mathInline:a', 'mathBlock:\nb\n'])
  })

  it('keeps math and plain text apart in one paragraph', () => {
    expect(checkFidelity('Pay $5, then $x^2$ and \\$y.\n').serializedBody).toBe(
      'Pay $5, then $x^2$ and $y.'
    )
  })
})
