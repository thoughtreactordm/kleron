import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { registerProseFidelityChecker, useProseStore } from '../prose'
import { checkFidelity } from '../../utils/proseFidelity'

// The fidelity guard as the store applies it (WS27-4): opening never dirties a
// tab, and anything WYSIWYG emits that still serializes to the loaded body maps
// back to the exact original text.

function open(content: string, filepath = '/p/doc.md'): ReturnType<typeof useProseStore> {
  const prose = useProseStore()
  prose.openTab({ id: 't', filename: 'doc.md', filepath, title: 'Doc', isDirty: false, content })
  return prose
}

describe('prose store — fidelity guard', () => {
  beforeEach(() => {
    setupHarness()
    registerProseFidelityChecker(checkFidelity)
  })

  it('opens a style-only file in WYSIWYG, clean, with its exact text', () => {
    const raw = '---\ntitle: x\n---\n\n* a\n* b\n'
    const tab = open(raw).getTab('t')!
    expect(tab).toMatchObject({ mode: 'wysiwyg', isDirty: false, content: raw })
    expect(tab.fidelity.kind).toBe('style')
    expect(tab.wysiwygBody).toBe('- a\n- b')
  })

  it("ignores the editor's load-time echo, including an appended trailing paragraph", () => {
    const raw = '* a\n'
    const prose = open(raw)
    prose.updateFromWysiwyg('t', '- a\n\n')
    expect(prose.getTab('t')).toMatchObject({ isDirty: false, content: raw })
  })

  it('a real edit re-attaches frontmatter; undoing it restores the original bytes', () => {
    const raw = '---\na: 1\n---\n\n* a\n'
    const prose = open(raw)
    prose.updateFromWysiwyg('t', '- a\n- b')
    expect(prose.getTab('t')).toMatchObject({
      isDirty: true,
      content: '---\na: 1\n---\n\n- a\n- b'
    })
    prose.updateFromWysiwyg('t', '- a')
    expect(prose.getTab('t')).toMatchObject({ isDirty: false, content: raw })
  })

  it('opens a lossy file in source mode and only leaves it when forced', () => {
    const prose = open('<div>x</div>\n')
    expect(prose.getTab('t')).toMatchObject({ mode: 'source', fidelity: { lost: ['HTML block'] } })
    prose.setMode('t', 'wysiwyg')
    expect(prose.getTab('t')!.mode).toBe('source')
    prose.setMode('t', 'wysiwyg', true)
    expect(prose.getTab('t')!.mode).toBe('wysiwyg')
  })

  it('re-runs the guard on the way back from source mode', () => {
    const prose = open('# T\n')
    prose.toggleMode('t')
    prose.updateContent('t', '# T\n\n<div>x</div>\n')
    prose.toggleMode('t')
    expect(prose.getTab('t')).toMatchObject({ mode: 'source', fidelity: { lost: ['HTML block'] } })
    prose.updateContent('t', '# T\n\nPlain.\n')
    prose.toggleMode('t')
    expect(prose.getTab('t')).toMatchObject({ mode: 'wysiwyg', wysiwygBody: '# T\n\nPlain.' })
  })

  it('source edits are dirty only while they differ from disk', () => {
    const prose = open('# T\n')
    prose.toggleMode('t')
    prose.updateContent('t', '# T!\n')
    expect(prose.getTab('t')!.isDirty).toBe(true)
    prose.updateContent('t', '# T\n')
    expect(prose.getTab('t')!.isDirty).toBe(false)
  })

  it('markSaved makes the written text the clean baseline', () => {
    const prose = open('# T\n')
    prose.updateContent('t', '# T2\n')
    prose.markSaved('t', 'doc.md', '/p/doc.md', 'T2', '# T2\n')
    expect(prose.getTab('t')).toMatchObject({ isDirty: false, savedContent: '# T2\n' })
  })
})
