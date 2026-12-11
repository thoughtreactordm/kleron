import { createPinia, setActivePinia } from 'pinia'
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
})
