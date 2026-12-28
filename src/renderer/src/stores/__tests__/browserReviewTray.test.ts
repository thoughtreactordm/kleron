import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useBrowserReviewTrayStore } from '../browserReviewTray'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import {
  a11yDraftId,
  a11yFindingToReviewDraft,
  registerBrowserReviewTrayHandler,
  useBrowserReviewTrayHook
} from '@renderer/composables/useBrowserReviewTrayHook'
import type { A11yFinding } from '@shared/preview/insights'
import type { BrowserAnnotationMicroRecordingItem } from '@shared/preview/annotations'

describe('useBrowserReviewTrayStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    registerBrowserReviewTrayHandler(null)
    shownSpaceId.value = 'space-a'
  })

  afterEach(() => vi.unstubAllGlobals())

  it('adds DOM pins, groups multi-node picks into target item, and dedupes within a group', () => {
    const store = useBrowserReviewTrayStore()

    const first = store.addDomNode(
      {
        selector: '#header',
        tag: 'header',
        rect: { x: 0, y: 0, w: 800, h: 64 },
        htmlSnippet: '<header id="header">Top</header>',
        sourceBinding: { file: 'src/Header.vue', line: 10, column: 2 }
      },
      { pageUrl: 'http://localhost:5173/' }
    )
    expect(first.added).toBe(true)
    expect(store.trayOpen).toBe(true)
    expect(store.items[0].index).toBe(1)

    store.setTargetItemId(first.item.id)

    const second = store.addDomNode({
      selector: '#footer',
      tag: 'footer',
      rect: { x: 0, y: 500, w: 800, h: 40 },
      htmlSnippet: '<footer id="footer">Bottom</footer>'
    })
    expect(second.grouped).toBe(true)
    expect(second.added).toBe(true)
    expect(store.items).toHaveLength(1)
    expect(store.items[0].kind === 'dom-nodes' && store.items[0].nodes).toHaveLength(2)

    const dup = store.addDomNode({
      selector: '#footer',
      tag: 'footer',
      rect: { x: 0, y: 500, w: 800, h: 40 },
      htmlSnippet: '<footer id="footer">Bottom</footer>'
    })
    expect(dup.added).toBe(false)
    expect(store.items[0].kind === 'dom-nodes' && store.items[0].nodes).toHaveLength(2)
  })

  it('supports note editing, text highlights, node/item removal, and re-indexing', () => {
    const store = useBrowserReviewTrayStore()
    const a = store.addDomNode({
      selector: '.a',
      tag: 'div',
      rect: { x: 0, y: 0, w: 10, h: 10 },
      htmlSnippet: '<div class="a" />'
    }).item
    store.setTargetItemId(a.id)
    store.addDomNode({
      selector: '.b',
      tag: 'div',
      rect: { x: 1, y: 1, w: 10, h: 10 },
      htmlSnippet: '<div class="b" />'
    })
    const text = store.addTextHighlight({
      quote: 'Check this copy',
      selector: 'p.intro',
      pageUrl: 'http://localhost:5173/'
    })

    store.updateNote(text.id, 'Tighten wording')
    expect(store.items[1].note).toBe('Tighten wording')

    store.removeNodeFromItem(a.id, 0)
    expect(store.items[0].kind === 'dom-nodes' && store.items[0].nodes[0].selector).toBe('.b')

    store.removeNodeFromItem(a.id, 0)
    expect(store.items).toHaveLength(1)
    expect(store.items[0].id).toBe(text.id)
    expect(store.items[0].index).toBe(1)
  })

  it('isolates Review Tray state per space via spaceSlots', () => {
    const store = useBrowserReviewTrayStore()
    store.addTextHighlight({ quote: 'Space A', selector: 'h1' }, { spaceId: 'space-a' })
    store.addTextHighlight({ quote: 'Space B', selector: 'h2' }, { spaceId: 'space-b' })

    expect(store.itemsFor('space-a')).toHaveLength(1)
    expect(store.itemsFor('space-b')).toHaveLength(1)
    expect(store.items[0].kind === 'text-highlight' && store.items[0].quote).toBe('Space A')

    shownSpaceId.value = 'space-b'
    expect(store.items[0].kind === 'text-highlight' && store.items[0].quote).toBe('Space B')

    store.dropSpace('space-a')
    expect(store.itemsFor('space-a')).toHaveLength(0)
  })

  it('unifies useBrowserReviewTrayHook with the store for a11y findings', () => {
    const store = useBrowserReviewTrayStore()
    const hook = useBrowserReviewTrayHook()
    const finding: A11yFinding = {
      id: 'f1',
      ruleId: 'button-name',
      impact: 'critical',
      category: 'aria',
      summary: 'Buttons must have discernible text',
      selector: 'button.icon-only',
      snippet: '<button class="icon-only"></button>',
      rect: { x: 20, y: 30, width: 32, height: 32 },
      sourceBinding: { file: 'src/Toolbar.vue', line: 14, column: 4 }
    }

    const draft = a11yFindingToReviewDraft(finding, 'http://localhost:5173/')
    expect(hook.addItem(draft)).toBe(true)
    expect(hook.hasItem(a11yDraftId(finding))).toBe(true)
    expect(hook.addItem(draft)).toBe(false)
    expect(store.items).toHaveLength(1)
    expect(store.items[0].kind === 'dom-nodes' && store.items[0].a11y?.impact).toBe('critical')
    expect(hook.items.value).toHaveLength(1)

    hook.clearItems()
    expect(store.items).toHaveLength(0)
    expect(hook.hasItem(a11yDraftId(finding))).toBe(false)
  })

  it('cleans up temporary micro-recording directories on removeItem, clear, and dropSpace', () => {
    const cleaned: string[] = []
    vi.stubGlobal('window', {
      ...window,
      kleron: { preview: { cleanupMicroRecording: async (id: string) => cleaned.push(id) } }
    })
    const store = useBrowserReviewTrayStore()

    const makeRec = (id: string, recordingId: string): BrowserAnnotationMicroRecordingItem => ({
      id,
      recordingId,
      index: 1,
      kind: 'micro-recording' as const,
      note: 'clip',
      fps: 10 as const,
      durationMs: 1200,
      scope: 'viewport' as const,
      annotatedFrames: [],
      correlatedEvents: [],
      createdAt: 1
    })

    store.addItem(makeRec('item-1', 'rec-one-1234'))
    store.removeItem('item-1')
    expect(cleaned).toEqual(['rec-one-1234'])

    store.addItem(makeRec('item-2', 'rec-two-1234'))
    store.clear()
    expect(cleaned).toEqual(['rec-one-1234', 'rec-two-1234'])

    store.addItem(makeRec('item-3', 'rec-three-1234'), 'space-b')
    store.dropSpace('space-b')
    expect(cleaned).toEqual(['rec-one-1234', 'rec-two-1234', 'rec-three-1234'])
  })
})
