import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewSession } from '@shared/preview/preview'

vi.mock('../../composables/useProjectLifecycle', () => ({
  useProjectLifecycle: () => ({
    onSpaceShow: () => {},
    onSpaceLeave: () => {},
    onSpaceOpen: () => {},
    onSpaceClose: () => {}
  })
}))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

const { usePreviewSessionsStore } = await import('../previewSessions')

function makeSession(overrides: Partial<PreviewSession> = {}): PreviewSession {
  return {
    id: 'sess-1',
    kind: 'dev-server',
    worktreeId: '/proj',
    projectRoot: '/proj',
    projectSupport: {
      framework: 'vue-vite',
      previewable: 'web',
      reason: 'Vite + Vue',
      devCommand: 'npm run dev'
    },
    status: 'ready',
    tabs: [],
    activeTabId: null,
    devServerPtyId: 'preview:sess-1',
    url: 'http://localhost:5173/',
    staticUrl: null,
    debuggerAttached: true,
    zoomFactor: 1,
    lastErrorLog: null,
    lastActiveAt: 1,
    createdAt: 1,
    ...overrides
  }
}

describe('previewSessionsStore navigation state (WS56-3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('updates session url and canGoBack/canGoForward on applyNavigation', () => {
    const store = usePreviewSessionsStore()
    store.upsertSession(makeSession())

    expect(store.navigationState('sess-1')).toEqual({ canGoBack: false, canGoForward: false })

    // Forward SPA navigation
    store.applyNavigation({
      sessionId: 'sess-1',
      url: 'http://localhost:5173/about',
      canGoBack: true,
      canGoForward: false
    })
    expect(store.sessionForProject('/proj')?.url).toBe('http://localhost:5173/about')
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: true, canGoForward: false })

    // Back navigation
    store.applyNavigation({
      sessionId: 'sess-1',
      url: 'http://localhost:5173/',
      canGoBack: false,
      canGoForward: true
    })
    expect(store.sessionForProject('/proj')?.url).toBe('http://localhost:5173/')
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: false, canGoForward: true })
  })

  it('preserves navigationState on ready session:changed and clears it on stop/crash/sleep', () => {
    const store = usePreviewSessionsStore()
    const base = makeSession()
    store.upsertSession(base)
    store.applyNavigation({
      sessionId: 'sess-1',
      url: 'https://example.com/',
      canGoBack: true,
      canGoForward: true
    })

    // A zoom or debugger change while ready must not wipe navigation history state
    store.applyEvent('changed', { ...base, url: 'https://example.com/', zoomFactor: 1.25 })
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: true, canGoForward: true })

    // Sleeping clears the view and its navigation history
    store.applyEvent('changed', { ...base, status: 'sleeping' })
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: false, canGoForward: false })

    // Crashed and stopped also clear navigation history
    store.applyNavigation({
      sessionId: 'sess-1',
      url: 'http://localhost:5173/other',
      canGoBack: true,
      canGoForward: false
    })
    store.applyEvent('crashed', { session: { ...base, status: 'crashed' }, reason: 'boom' })
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: false, canGoForward: false })

    store.applyNavigation({
      sessionId: 'sess-1',
      url: 'http://localhost:5173/other',
      canGoBack: true,
      canGoForward: false
    })
    store.applyEvent('changed', { ...base, status: 'stopped' })
    expect(store.navigationState('sess-1')).toEqual({ canGoBack: false, canGoForward: false })
  })

  it('updates matching tab url/history on applyNavigation and supports optimistic reorderTab', async () => {
    const store = usePreviewSessionsStore()
    const reorderMock = vi.fn(async () => [
      {
        id: 't2',
        url: 'http://localhost:5173/two',
        title: 'Two',
        state: 'warm' as const,
        lastFocusedAt: 2
      },
      {
        id: 't1',
        url: 'http://localhost:5173/one',
        title: 'One',
        state: 'active' as const,
        lastFocusedAt: 1
      }
    ])
    ;(globalThis as { window?: unknown }).window = {
      api: {
        previewReorderTab: reorderMock,
        previewCreateTab: vi.fn(),
        previewSwitchTab: vi.fn(),
        previewCloseTab: vi.fn()
      }
    }

    store.upsertSession(
      makeSession({
        activeTabId: 't1',
        tabs: [
          {
            id: 't1',
            url: 'http://localhost:5173/one',
            title: 'One',
            state: 'active',
            lastFocusedAt: 1,
            canGoBack: false,
            canGoForward: false
          },
          {
            id: 't2',
            url: 'http://localhost:5173/two',
            title: 'Two',
            state: 'warm',
            lastFocusedAt: 2,
            canGoBack: false,
            canGoForward: false
          }
        ]
      })
    )

    store.applyNavigation({
      sessionId: 'sess-1',
      tabId: 't1',
      url: 'http://localhost:5173/one-next',
      canGoBack: true,
      canGoForward: false
    })
    expect(store.activeTabForSession('sess-1')?.url).toBe('http://localhost:5173/one-next')
    expect(store.activeTabForSession('sess-1')?.canGoBack).toBe(true)

    await store.reorderTab('sess-1', 't2', 0)
    expect(reorderMock).toHaveBeenCalledWith('sess-1', 't2', 0)
    expect(store.sessionForProject('/proj')?.tabs.map((t) => t.id)).toEqual(['t2', 't1'])

    // Reverts local order when IPC rejects
    reorderMock.mockRejectedValueOnce(new Error('ipc failed'))
    await expect(store.reorderTab('sess-1', 't1', 0)).rejects.toThrow('ipc failed')
    expect(store.sessionForProject('/proj')?.tabs.map((t) => t.id)).toEqual(['t2', 't1'])
  })

  it('starts with no folder rather than an undefined one, and opens a tab as asked', async () => {
    const create = vi.fn(async () => makeSession())
    const createTab = vi.fn(async () => ({ id: 'tab-1' }))
    const w = globalThis as unknown as { window: { api: Record<string, unknown> } }
    w.window.api = {
      previewCreate: create,
      previewStart: vi.fn(async () => makeSession()),
      previewCreateTab: createTab
    }
    const store = usePreviewSessionsStore()
    const env = reactive({ PORT: '3000' })
    await store.createAndStart({ projectRoot: '/proj', cwd: undefined, env, devCommand: null })
    expect(structuredClone(create.mock.lastCall)).toStrictEqual([
      { projectRoot: '/proj', env: { PORT: '3000' }, devCommand: null }
    ])

    await store.createTab('sess-1', reactive({ url: 'http://localhost:5173/a', activate: false }))
    expect(structuredClone(createTab.mock.lastCall)).toStrictEqual([
      'sess-1',
      { url: 'http://localhost:5173/a', activate: false }
    ])
  })
})
