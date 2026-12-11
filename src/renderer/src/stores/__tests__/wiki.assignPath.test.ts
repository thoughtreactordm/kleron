import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useWikiStore } from '../wiki'

function stubLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
    clear: () => {
      store.clear()
    }
  })
  return store
}

describe('wiki store — assignPath & recents', () => {
  let wiki: ReturnType<typeof useWikiStore>
  let app: ReturnType<typeof useAppStore>

  beforeEach(() => {
    stubLocalStorage()
    setupHarness()
    app = useAppStore()
    app.currentProject = { path: '/proj', name: 'proj' }
    wiki = useWikiStore()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('assignPath updates path, title, dirty/draft state, and records the doc in recents', () => {
    const tabId = wiki.newDoc()
    wiki.setDraft(tabId, '# Architecture\n\nBody')
    wiki.setDirty(tabId, true)

    const savedPath = '/proj/.kleron/wiki/architecture.md'
    wiki.assignPath(tabId, savedPath, 'Architecture')

    const tab = wiki.getTab(tabId)!
    expect(wiki.currentPath(tab)).toBe(savedPath)
    expect(tab.title).toBe('Architecture')
    expect(tab.isDirty).toBe(false)
    expect(wiki.getDraft(tabId)).toBeUndefined()
    expect(wiki.recents).toEqual(['architecture'])
    expect(localStorage.getItem('kleron-wiki-recents:/proj')).toBe(JSON.stringify(['architecture']))
  })

  it('assignPath moves a newly assigned doc to the front of recents without duplicates', () => {
    wiki.recordVisit('/proj/.kleron/wiki/older-doc.md')
    wiki.recordVisit('/proj/.kleron/wiki/newer-doc.md')

    const tabId = wiki.newDoc()
    wiki.assignPath(tabId, '/proj/.kleron/wiki/older-doc.md', 'Older Doc')

    expect(wiki.recents).toEqual(['older-doc', 'newer-doc'])
  })

  it('clearSaveHandler with handler identity does not clobber a newer handler', async () => {
    const tabId = wiki.newDoc()
    const stale = vi.fn(async () => {})
    const current = vi.fn(async () => {})

    wiki.registerSaveHandler(tabId, stale)
    wiki.registerSaveHandler(tabId, current)
    wiki.clearSaveHandler(tabId, stale)

    await wiki.runSave(tabId)
    expect(current).toHaveBeenCalledTimes(1)
    expect(stale).not.toHaveBeenCalled()
  })
})
