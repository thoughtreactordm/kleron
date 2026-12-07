import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { registerProseFidelityChecker, useProseStore } from '../prose'
import { checkFidelity } from '../../utils/proseFidelity'

// Live reload and conflicts (WS27-11): what an outside write does to an open tab.

function open(content: string): ReturnType<typeof useProseStore> {
  const prose = useProseStore()
  prose.openTab({
    id: 't',
    filename: 'doc.md',
    filepath: '/p/doc.md',
    title: 'Doc',
    isDirty: false,
    content
  })
  return prose
}

describe('prose store — disk sync', () => {
  beforeEach(() => {
    setupHarness()
    registerProseFidelityChecker(checkFidelity)
  })

  it('treats our own last write as an echo', () => {
    const prose = open('# A\n')
    prose.updateContent('t', '# A\n\nmore\n')
    prose.markSaved('t', 'doc.md', '/p/doc.md', 'A', '# A\n\nmore\n')
    expect(prose.applyDiskContent('t', '# A\n\nmore\n')).toBe('unchanged')
    expect(prose.getTab('t')).toMatchObject({ isDirty: false, conflict: null })
  })

  it('reloads a clean tab in place', () => {
    const prose = open('# A\n')
    expect(prose.applyDiskContent('t', '# A\n\nfrom agent\n')).toBe('reloaded')
    expect(prose.getTab('t')).toMatchObject({
      content: '# A\n\nfrom agent\n',
      savedContent: '# A\n\nfrom agent\n',
      isDirty: false,
      mode: 'wysiwyg'
    })
  })

  it('drops to source mode when the reloaded text would lose content in WYSIWYG', () => {
    const prose = open('# A\n')
    prose.applyDiskContent('t', '<div>x</div>\n')
    expect(prose.getTab('t')).toMatchObject({ mode: 'source', content: '<div>x</div>\n' })
  })

  it('raises a conflict instead of overwriting unsaved edits', () => {
    const prose = open('# A\n')
    prose.updateContent('t', '# A\n\nmine\n')
    expect(prose.applyDiskContent('t', '# A\n\ntheirs\n')).toBe('conflict')
    expect(prose.getTab('t')).toMatchObject({
      content: '# A\n\nmine\n',
      conflict: '# A\n\ntheirs\n',
      isDirty: true
    })
  })

  it('settles without a conflict when disk already matches the edits', () => {
    const prose = open('# A\n')
    prose.updateContent('t', '# B\n')
    expect(prose.applyDiskContent('t', '# B\n')).toBe('unchanged')
    expect(prose.getTab('t')).toMatchObject({ isDirty: false, savedContent: '# B\n' })
  })

  it('take theirs replaces the edits; a later save clears an orphan', () => {
    const prose = open('# A\n')
    prose.updateContent('t', 'mine\n')
    prose.applyDiskContent('t', 'theirs\n')
    prose.reloadTab('t', prose.getTab('t')!.conflict!)
    expect(prose.getTab('t')).toMatchObject({ content: 'theirs\n', conflict: null, isDirty: false })

    prose.markOrphaned('t')
    expect(prose.getTab('t')!.orphaned).toBe(true)
    prose.markSaved('t', 'doc.md', '/p/doc.md', 'Doc', 'theirs\n')
    expect(prose.getTab('t')!.orphaned).toBe(false)
  })
})
