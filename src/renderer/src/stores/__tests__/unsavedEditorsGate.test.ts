import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness } from './_harness'
import { useCodeStore, PRIMARY_EDITOR_INSTANCE_ID } from '../code'
import { useAppStore } from '../app'
import { useProseStore } from '../prose'
import { useWikiStore } from '../wiki'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceId } from '@shared/spaces'
import {
  answerUnsavedGate,
  confirmLeaveDirtyEditors,
  unsavedGate
} from '@renderer/composables/useUnsavedEditorsGate'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

// The gate before a project switch, close or quit tears the editor down; unsaved buffers are not
// dropped without a word.
describe('unsaved-editors gate', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    // An open project makes the editor persist its recents.
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k)
    })
    notifyError.mockClear()
    answerUnsavedGate('cancel')
    code = useCodeStore()
    code.ensureInstance(PRIMARY_EDITOR_INSTANCE_ID)
    useAppStore().currentProject = { path: '/proj', name: 'proj' }
  })

  function dirtyTab(path = '/proj/src/a.ts'): string {
    const id = code.openFile(path, 'before', 'typescript')
    code.markDirty(id, 'after')
    return id
  }

  async function answerWhenOpen(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
    await nextTick()
    expect(unsavedGate.open).toBe(true)
    answerUnsavedGate(choice)
  }

  it('lets the leave go ahead without asking when nothing is dirty', async () => {
    code.openFile('/proj/src/a.ts', 'same', 'typescript')
    await expect(confirmLeaveDirtyEditors()).resolves.toBe(true)
    expect(unsavedGate.open).toBe(false)
  })

  it('lists dirty files relative to the project and stays on Cancel', async () => {
    dirtyTab()
    const onPrompt = vi.fn()
    const result = confirmLeaveDirtyEditors({ onPrompt })
    await nextTick()
    expect(onPrompt).toHaveBeenCalledOnce()
    expect(unsavedGate.files).toEqual(['src/a.ts'])
    answerUnsavedGate('cancel')
    await expect(result).resolves.toBe(false)
    expect(unsavedGate.open).toBe(false)
  })

  it('goes ahead on Discard', async () => {
    dirtyTab()
    const result = confirmLeaveDirtyEditors()
    await answerWhenOpen('discard')
    await expect(result).resolves.toBe(true)
  })

  it('saves every dirty tab on Save all, then goes ahead', async () => {
    const id = dirtyTab()
    code.registerSaveFn(id, async () => code.markSaved(id, 'after'))
    const result = confirmLeaveDirtyEditors()
    await answerWhenOpen('save')
    await expect(result).resolves.toBe(true)
    expect(code.getTab(id)!.isDirty).toBe(false)
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('stays and reports when a save leaves a tab dirty', async () => {
    const id = dirtyTab()
    code.registerSaveFn(id, async () => {}) // a failed write: CodeTab only logs it
    const result = confirmLeaveDirtyEditors()
    await answerWhenOpen('save')
    await expect(result).resolves.toBe(false)
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't save a file" })
    )
  })

  describe('unsaved text held by a review diff', () => {
    /** An agent wrote the file while the tab was dirty: the edits live only in the review. */
    function dirtyReview(): string {
      return code.reviewInPlace(dirtyTab(), 'theirs', 'after', 'theirs')!
    }

    it('is listed, and written to disk on Save all', async () => {
      const fsWriteFile = vi.fn(async () => undefined)
      window.api.fsWriteFile = fsWriteFile
      const id = dirtyReview()
      const result = confirmLeaveDirtyEditors()
      await nextTick()
      expect(unsavedGate.files).toEqual(['src/a.ts'])
      await answerWhenOpen('save')
      await expect(result).resolves.toBe(true)
      expect(fsWriteFile).toHaveBeenCalledWith('/proj/src/a.ts', 'after')
      expect(code.getDiffTab(id)!.review!.savedContent).toBe('after')
    })

    it('does not ask about a review of an outside change alone', async () => {
      const tab = code.openFile('/proj/src/a.ts', 'before', 'typescript')
      code.reviewInPlace(tab, 'before', 'theirs', 'theirs')
      await expect(confirmLeaveDirtyEditors()).resolves.toBe(true)
    })
  })

  describe('unsaved wiki docs', () => {
    const DOC = '/proj/.kleron/wiki/a.md'

    function edited(id: string): void {
      useWikiStore().setDraft(id, 'edited')
      useWikiStore().setDirty(id, true)
    }

    it('are listed, and written on Save all', async () => {
      const fsWriteFile = vi.fn(async () => undefined)
      window.api.fsWriteFile = fsWriteFile
      edited(useWikiStore().openTab({ path: DOC }))
      const result = confirmLeaveDirtyEditors()
      await nextTick()
      expect(unsavedGate.files).toEqual(['.kleron/wiki/a.md'])
      await answerWhenOpen('save')
      await expect(result).resolves.toBe(true)
      expect(fsWriteFile).toHaveBeenCalledWith(DOC, 'edited')
    })

    it('in a hidden space: a doc with a file is saved, a new one keeps the space open', async () => {
      const fsWriteFile = vi.fn(async () => undefined)
      const wikiCreate = vi.fn()
      Object.assign(window.api, { fsWriteFile, wikiCreate })
      const wiki = useWikiStore()
      edited(wiki.openTab({ path: DOC }))
      edited(wiki.newDoc())
      const hidden = shownSpaceId.value
      shownSpaceId.value = 'other' as SpaceId

      expect(wiki.dirtyTabsIn('other' as SpaceId)).toEqual([])
      const result = confirmLeaveDirtyEditors()
      await answerWhenOpen('save')
      await expect(result).resolves.toBe(false)
      expect(fsWriteFile).toHaveBeenCalledWith(DOC, 'edited')
      expect(wikiCreate).not.toHaveBeenCalled()
      expect(wiki.dirtyTabsIn(hidden).map((t) => t.title)).toEqual(['Untitled'])
      shownSpaceId.value = hidden
    })
  })

  describe('unsaved Prose docs', () => {
    const DOC = '/proj/notes/a.md'

    /** The file on disk, as Prose re-reads it before a write. */
    function proseApi(disk: string): ReturnType<typeof vi.fn> {
      const fsWriteFile = vi.fn(async () => undefined)
      Object.assign(window.api, { fsWriteFile, fsReadFileIfExists: vi.fn(async () => disk) })
      return fsWriteFile
    }

    function openDoc(filepath: string, content: string): string {
      const id = `doc:${filepath}`
      const filename = filepath.split('/').pop() ?? ''
      useProseStore().openTab({
        id,
        filename,
        filepath,
        title: filename || 'Untitled',
        isDirty: false,
        content
      })
      return id
    }

    it('are listed, and written on Save all, also in a hidden space', async () => {
      const fsWriteFile = proseApi('before')
      const id = openDoc(DOC, 'before')
      useProseStore().updateContent(id, 'after')
      const shown = shownSpaceId.value
      shownSpaceId.value = 'other' as SpaceId
      const result = confirmLeaveDirtyEditors()
      await nextTick()
      expect(unsavedGate.files).toEqual([DOC])
      await answerWhenOpen('save')
      await expect(result).resolves.toBe(true)
      expect(fsWriteFile).toHaveBeenCalledWith(DOC, 'after')
      shownSpaceId.value = shown
    })

    it('keeps the window open for an untitled doc, which asks where to go', async () => {
      proseApi('')
      const id = openDoc('', '')
      useProseStore().updateContent(id, 'typed')
      const result = confirmLeaveDirtyEditors()
      await nextTick()
      expect(unsavedGate.files).toEqual(['Untitled'])
      await answerWhenOpen('save')
      await expect(result).resolves.toBe(false)
      expect(useProseStore().saveToTabId).toBe(id)
    })
  })
})
