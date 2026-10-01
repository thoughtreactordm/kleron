import { describe, expect, it } from 'vitest'
import { getSchema, type JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { MarkdownManager } from '@tiptap/markdown'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { Node as PMNode } from '@tiptap/pm/model'
import { PROSE_EXTENSIONS, PROSE_MARKDOWN_OPTIONS } from '../proseFidelity'
import {
  applyProseAi,
  cleanProseAiResult,
  proseAiPrompt,
  proseAiTarget,
  sectionRange
} from '../proseAi'

const extensions = [StarterKit, ...PROSE_EXTENSIONS]
const schema = getSchema(extensions)
const markdown = new MarkdownManager({ ...PROSE_MARKDOWN_OPTIONS, extensions })
const serialize = (json: JSONContent): string => markdown.serialize(json)

/** Position of the first text node containing `text`, offset into it. */
function posOf(doc: PMNode, text: string, offset = 0): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text)) {
      found = pos + node.text.indexOf(text) + offset
    }
    return found < 0
  })
  return found
}

function stateWith(md: string, from: string, to?: string): EditorState {
  const doc = PMNode.fromJSON(schema, markdown.parse(md))
  const anchor = posOf(doc, from)
  const head = to === undefined ? anchor : posOf(doc, to, to.length)
  return EditorState.create({ doc, selection: TextSelection.create(doc, anchor, head) })
}

const DOC = [
  '# Title',
  '',
  'Intro paragraph.',
  '',
  '## Goals',
  '',
  'First goal here. Second goal there.',
  '',
  'Another goal.',
  '',
  '## Scope',
  '',
  'Out of scope.'
].join('\n')

describe('sectionRange', () => {
  it('runs from the heading above to the next heading of the same level', () => {
    const state = stateWith(DOC, 'Another')
    const { from, to } = sectionRange(state.doc, state.selection.from)
    const md = serialize({ type: 'doc', content: state.doc.slice(from, to).content.toJSON() })
    expect(md.trim()).toBe('## Goals\n\nFirst goal here. Second goal there.\n\nAnother goal.')
  })
})

describe('proseAiTarget', () => {
  it('takes a selection as is, with its section for context', () => {
    const state = stateWith(DOC, 'Second', 'there.')
    const target = proseAiTarget(state, 'rewrite', serialize)!
    expect(target.text).toBe('Second goal there.')
    expect(target.section).toContain('## Goals')
    expect(target.section).not.toContain('Out of scope')
  })

  it('takes the whole paragraph from a bare caret', () => {
    const state = stateWith(DOC, 'goal there')
    const target = proseAiTarget(state, 'expand', serialize)!
    expect(target.text).toBe('First goal here. Second goal there.')
  })

  it('continues after the caret block, from the section up to it', () => {
    const state = stateWith(DOC, 'First')
    const target = proseAiTarget(state, 'continue', serialize)!
    expect(target.from).toBe(target.to)
    expect(target.text).toBe('## Goals\n\nFirst goal here. Second goal there.')
    expect(state.doc.resolve(target.from).index(0)).toBe(4)
  })

  it('refuses an empty paragraph and code blocks', () => {
    expect(proseAiTarget(stateWith('```\ncode here\n```', 'code'), 'rewrite', serialize)).toBeNull()
    const empty = EditorState.create({ schema })
    expect(proseAiTarget(empty, 'rewrite', serialize)).toBeNull()
  })
})

describe('proseAiPrompt', () => {
  it('carries the action, the instruction, the section and the target', () => {
    const state = stateWith(DOC, 'Second', 'there.')
    const target = proseAiTarget(state, 'rewrite', serialize)!
    const prompt = proseAiPrompt({
      action: 'rewrite',
      target,
      instruction: 'more formal',
      docName: 'plan.md'
    })
    expect(prompt.startsWith('Prose AI: Rewrite in plan.md.\n')).toBe(true)
    expect(prompt).toContain("The author's instruction: more formal")
    expect(prompt).toContain('<section>\n## Goals')
    expect(prompt).toContain('<target>\nSecond goal there.\n</target>')
  })
})

describe('cleanProseAiResult', () => {
  it('unwraps a fence or an echoed target tag', () => {
    expect(cleanProseAiResult('```markdown\nNew *text*.\n```\n')).toBe('New *text*.')
    expect(cleanProseAiResult('<target>\nNew text.\n</target>')).toBe('New text.')
    expect(cleanProseAiResult('  Plain.  ')).toBe('Plain.')
  })
})

describe('applyProseAi', () => {
  it('replaces a sentence inside its paragraph', () => {
    const state = stateWith(DOC, 'Second', 'there.')
    const { from, to } = state.selection
    const tr = applyProseAi(state, { from, to }, markdown.parse('Then the *second* one.'))
    const md = serialize(state.apply(tr).doc.toJSON())
    expect(md).toContain('First goal here. Then the *second* one.\n\nAnother goal.')
  })

  it('replaces a paragraph with several blocks', () => {
    const state = stateWith(DOC, 'Another')
    const target = proseAiTarget(state, 'expand', serialize)!
    const tr = applyProseAi(state, target, markdown.parse('One more.\n\n- a\n- b'))
    const md = serialize(state.apply(tr).doc.toJSON())
    expect(md).toContain('Second goal there.\n\nOne more.\n\n- a\n- b\n\n## Scope')
  })

  it('inserts continued text as new blocks', () => {
    const state = stateWith(DOC, 'First')
    const target = proseAiTarget(state, 'continue', serialize)!
    const tr = applyProseAi(state, target, markdown.parse('Next thought.'))
    const md = serialize(state.apply(tr).doc.toJSON())
    expect(md).toContain('Second goal there.\n\nNext thought.\n\nAnother goal.')
  })
})
