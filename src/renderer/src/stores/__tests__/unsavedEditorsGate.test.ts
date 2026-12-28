import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness } from './_harness'
import { useCodeStore, PRIMARY_EDITOR_INSTANCE_ID } from '../code'
import { useAppStore } from '../app'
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
})
