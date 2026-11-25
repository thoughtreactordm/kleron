import { beforeEach, describe, expect, it, vi } from 'vitest'

const openWiki = vi.fn()
const openDoc = vi.fn()

vi.mock('../useWikiPanel', () => ({
  useWikiPanel: () => ({ openWiki, openDoc, ensureVisible: vi.fn() })
}))

vi.mock('../useWikiIndex', () => ({
  useWikiIndex: () => ({ entryFor: vi.fn(), pathForEntry: vi.fn() })
}))

import { useWikiOpenHandlers } from '../useWikiOpenHandlers'

let emitOpenDoc: (payload: { path: string }) => void

beforeEach(() => {
  openWiki.mockReset()
  openDoc.mockReset()
  ;(window as unknown as { api: unknown }).api = {
    onKleronOpenDoc: (cb: (payload: { path: string }) => void) => {
      emitOpenDoc = cb
    },
    onKleronOpenCard: vi.fn(),
    kanbanGetCardPath: vi.fn()
  }
  useWikiOpenHandlers()
})

describe('kleron:open-doc', () => {
  it('resolves a vault-relative name against the wiki, as kleron_open_doc documents', () => {
    emitOpenDoc({ path: 'about-page-direction' })
    expect(openDoc).toHaveBeenCalledWith('about-page-direction')
    expect(openWiki).not.toHaveBeenCalled()
  })

  it('drops a trailing .md from a vault-relative name', () => {
    emitOpenDoc({ path: 'personal/rydia-quiz-log.md' })
    expect(openDoc).toHaveBeenCalledWith('personal/rydia-quiz-log')
  })

  it('opens an absolute POSIX path directly', () => {
    emitOpenDoc({ path: '/home/me/repo/.kleron/wiki/spec-hub.md' })
    expect(openWiki).toHaveBeenCalledWith('/home/me/repo/.kleron/wiki/spec-hub.md')
    expect(openDoc).not.toHaveBeenCalled()
  })

  it('opens an absolute Windows path directly', () => {
    emitOpenDoc({ path: 'C:\\repo\\.kleron\\wiki\\spec-hub.md' })
    expect(openWiki).toHaveBeenCalledWith('C:\\repo\\.kleron\\wiki\\spec-hub.md')
    expect(openDoc).not.toHaveBeenCalled()
  })

  it('ignores an empty path', () => {
    emitOpenDoc({ path: '' })
    expect(openWiki).not.toHaveBeenCalled()
    expect(openDoc).not.toHaveBeenCalled()
  })
})
