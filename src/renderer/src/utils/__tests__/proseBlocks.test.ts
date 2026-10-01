import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { MarkdownManager } from '@tiptap/markdown'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { Node as PMNode } from '@tiptap/pm/model'
import { PROSE_EXTENSIONS, PROSE_MARKDOWN_OPTIONS } from '../proseFidelity'
import { headingAnchor, headingSlug, moveBlock } from '../proseBlocks'

const extensions = [StarterKit, ...PROSE_EXTENSIONS]
const schema = getSchema(extensions)
const markdown = new MarkdownManager({ ...PROSE_MARKDOWN_OPTIONS, extensions })

function stateAt(md: string, text: string): EditorState {
  const doc = PMNode.fromJSON(schema, markdown.parse(md))
  let caret = -1
  doc.descendants((node, pos) => {
    if (caret < 0 && node.isText && node.text?.includes(text)) caret = pos
    return caret < 0
  })
  return EditorState.create({ doc, selection: TextSelection.create(doc, caret + 1) })
}

function serialize(state: EditorState): string {
  return markdown.serialize(state.doc.toJSON())
}

describe('moveBlock', () => {
  it('reorders a list item and changes nothing else', () => {
    const before = stateAt('# Title\n\n- one\n- two\n- three\n\nAfter.', 'two')
    const tr = moveBlock(before, 'up')!
    expect(serialize(before.apply(tr))).toBe('# Title\n\n- two\n- one\n- three\n\nAfter.')
  })

  it('moves a task item within its list', () => {
    const before = stateAt('- [ ] a\n- [x] b', 'a')
    expect(serialize(before.apply(moveBlock(before, 'down')!))).toBe('- [x] b\n- [ ] a')
  })

  it('moves a heading past the next block and keeps the caret in it', () => {
    const before = stateAt('# A\n\nText.\n\n## B', 'A')
    const after = before.apply(moveBlock(before, 'down')!)
    expect(serialize(after)).toBe('Text.\n\n# A\n\n## B')
    expect(after.selection.$from.parent.textContent).toBe('A')
  })

  it('stops at the edge of the parent', () => {
    expect(moveBlock(stateAt('- one\n- two', 'one'), 'up')).toBeNull()
    expect(moveBlock(stateAt('Last.', 'Last'), 'down')).toBeNull()
  })
})

describe('headingAnchor', () => {
  it('slugs like GitHub', () => {
    expect(headingSlug('Hello, World — v2!')).toBe('hello-world--v2')
  })

  it('numbers repeated headings', () => {
    const doc = stateAt('# Notes\n\n## Notes\n\nText', 'Text').doc
    const positions: number[] = []
    doc.forEach((node, offset) => {
      if (node.type.name === 'heading') positions.push(offset)
    })
    expect(positions.map((pos) => headingAnchor(doc, pos))).toEqual(['notes', 'notes-1'])
    expect(headingAnchor(doc, doc.content.size - 6)).toBeNull()
  })
})
