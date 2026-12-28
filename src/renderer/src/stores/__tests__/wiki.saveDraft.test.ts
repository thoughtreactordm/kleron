import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useWikiStore } from '../wiki'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

// Only the active tab has an edit view, which registers the save handler. A background tab's text
// is the draft the store keeps.
describe('saving a wiki tab with no edit view mounted', () => {
  let wiki: ReturnType<typeof useWikiStore>

  beforeEach(() => {
    setupHarness()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    notifyError.mockClear()
    useAppStore().currentProject = { path: '/proj', name: 'proj' }
    wiki = useWikiStore()
  })

  function edit(id: string, text: string): void {
    wiki.setDraft(id, text)
    wiki.setDirty(id, true)
  }

  it('writes the draft to its file', async () => {
    const fsWriteFile = vi.fn(async () => undefined)
    window.api.fsWriteFile = fsWriteFile
    const id = wiki.openTab({ path: '/proj/.kleron/wiki/a.md' })
    edit(id, 'edited')

    await expect(wiki.runSave(id)).resolves.toBe(true)
    expect(fsWriteFile).toHaveBeenCalledWith('/proj/.kleron/wiki/a.md', 'edited')
    expect(wiki.getTab(id)!.isDirty).toBe(false)
  })

  it('creates a doc that has no file yet', async () => {
    const wikiCreate = vi.fn(async () => ({ name: 'my-notes', title: 'My notes' }))
    window.api.wikiCreate = wikiCreate as unknown as typeof window.api.wikiCreate
    const id = wiki.newDoc()
    edit(id, '# My notes\n\ntext')

    await expect(wiki.runSave(id)).resolves.toBe(true)
    expect(wikiCreate).toHaveBeenCalledWith({ title: 'My notes', body: '# My notes\n\ntext' })
    expect(wiki.currentPath(wiki.getTab(id)!)).toBe('/proj/.kleron/wiki/my-notes.md')
  })

  it('reports a failed write and keeps the draft', async () => {
    window.api.fsWriteFile = vi.fn(async () => Promise.reject(new Error('read-only')))
    const id = wiki.openTab({ path: '/proj/.kleron/wiki/a.md' })
    edit(id, 'edited')

    await expect(wiki.runSave(id)).resolves.toBe(false)
    expect(wiki.getDraft(id)).toBe('edited')
    expect(wiki.getTab(id)!.isDirty).toBe(true)
    expect(notifyError).toHaveBeenCalledOnce()
  })
})
