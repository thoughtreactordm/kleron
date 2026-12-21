import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EventEmitter } from 'events'
import type { SessionNavigatedEvent } from '@shared/preview/types'

interface HistoryEntry {
  url: string
  inPage: boolean
}

interface FakeNavigationHistory {
  canGoBack: Mock<() => boolean>
  canGoForward: Mock<() => boolean>
  goBack: Mock<() => void>
  goForward: Mock<() => void>
  clear: Mock<() => void>
  push: (url: string, inPage: boolean) => void
}

interface FakeDebugger extends EventEmitter {
  isAttached: Mock<() => boolean>
  attach: Mock<(version?: string) => void>
  detach: Mock<() => void>
  sendCommand: Mock<(method: string, params?: unknown) => Promise<unknown>>
}

interface FakeWebContents extends EventEmitter {
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
  reload: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  getTitle: ReturnType<typeof vi.fn>
  getZoomFactor: ReturnType<typeof vi.fn>
  setZoomFactor: ReturnType<typeof vi.fn>
  debugger: FakeDebugger
  navigationHistory: FakeNavigationHistory
}

interface FakeView {
  webContents: FakeWebContents
  setBackgroundColor: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
}

const createdViews: FakeView[] = []

function makeFakeView(): FakeView {
  let destroyed = false
  let attached = false
  let zoomFactor = 1
  const entries: HistoryEntry[] = []
  let activeIndex = -1

  const currentUrl = (): string => (activeIndex >= 0 ? entries[activeIndex].url : '')

  const dbg = Object.assign(new EventEmitter(), {
    isAttached: vi.fn(() => attached),
    attach: vi.fn(() => {
      if (destroyed) throw new Error('Object has been destroyed')
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn(async () => ({}))
  }) as FakeDebugger

  const emitCommit = (entry: HistoryEntry): void => {
    if (entry.inPage) {
      wc.emit('did-navigate-in-page', {}, entry.url, true, 1, 1)
    } else {
      // Simulate Chromium resetting per-origin zoom on document navigation.
      zoomFactor = 1
      wc.emit('did-navigate', {}, entry.url)
    }
  }

  const navigationHistory: FakeNavigationHistory = {
    canGoBack: vi.fn(() => activeIndex > 0),
    canGoForward: vi.fn(() => activeIndex >= 0 && activeIndex < entries.length - 1),
    goBack: vi.fn(() => {
      if (activeIndex <= 0) return
      const leaving = entries[activeIndex]
      activeIndex -= 1
      const target = entries[activeIndex]
      // Staying within the same origin SPA transition emits did-navigate-in-page;
      // cross-document / cross-origin transitions emit did-navigate.
      const sameOrigin = new URL(leaving.url).origin === new URL(target.url).origin
      emitCommit({ url: target.url, inPage: leaving.inPage && sameOrigin })
    }),
    goForward: vi.fn(() => {
      if (activeIndex < 0 || activeIndex >= entries.length - 1) return
      const leaving = entries[activeIndex]
      activeIndex += 1
      const target = entries[activeIndex]
      const sameOrigin = new URL(leaving.url).origin === new URL(target.url).origin
      emitCommit({ url: target.url, inPage: target.inPage && sameOrigin })
    }),
    clear: vi.fn(() => {
      if (activeIndex >= 0) {
        const current = entries[activeIndex]
        entries.length = 0
        entries.push(current)
        activeIndex = 0
      } else {
        entries.length = 0
      }
    }),
    push: (url: string, inPage: boolean) => {
      entries.splice(activeIndex + 1)
      entries.push({ url, inPage })
      activeIndex = entries.length - 1
      emitCommit({ url, inPage })
    }
  }

  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => destroyed),
    isLoading: vi.fn(() => false),
    loadURL: vi.fn(async (url: string) => {
      if (destroyed) throw new Error('Object has been destroyed')
      navigationHistory.push(url, false)
    }),
    reload: vi.fn(),
    close: vi.fn(() => {
      destroyed = true
      wc.emit('destroyed')
    }),
    getURL: vi.fn(() => currentUrl()),
    getTitle: vi.fn(() => 'Preview'),
    getZoomFactor: vi.fn(() => zoomFactor),
    setZoomFactor: vi.fn((z: number) => {
      zoomFactor = z
    }),
    debugger: dbg,
    navigationHistory
  }) as FakeWebContents

  const view: FakeView = {
    webContents: wc,
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    setVisible: vi.fn()
  }
  createdViews.push(view)
  return view
}

vi.mock('electron', () => ({
  app: new EventEmitter(),
  BrowserWindow: class {},
  WebContentsView: vi.fn(function () {
    return makeFakeView()
  }),
  shell: { openExternal: vi.fn() }
}))

vi.mock('../window/windowTheme', () => ({
  currentWindowChrome: () => ({ view: '#000000' })
}))

import { PreviewSessionManager } from './PreviewSessionManager'

function fakeParentWindow(): import('electron').BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: { getZoomFactor: () => 1, focus: vi.fn(), sendInputEvent: vi.fn() },
    contentView: {
      addChildView: vi.fn(),
      removeChildView: vi.fn()
    }
  } as unknown as import('electron').BrowserWindow
}

describe('Preview navigation & history sync (WS56-3)', () => {
  let manager: PreviewSessionManager

  beforeEach(() => {
    createdViews.length = 0
    manager = new PreviewSessionManager()
    manager.attachWindow(fakeParentWindow())
  })

  afterEach(async () => {
    await manager.stopAll()
    vi.restoreAllMocks()
  })

  it('prunes the internal about:blank entry on first load so Back starts disabled', async () => {
    const navEvents: SessionNavigatedEvent[] = []
    manager.on('session:navigated', (e: SessionNavigatedEvent) => navEvents.push(e))

    const session = manager.create({
      kind: 'dev-server',
      projectRoot: '/proj',
      worktreeId: '/proj',
      staticUrl: 'http://localhost:5173/'
    })
    await manager.start(session.id)

    const view = createdViews[0]
    expect(view.webContents.navigationHistory.clear).toHaveBeenCalledTimes(1)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/')
    expect(navEvents.some((e) => e.url === 'about:blank')).toBe(false)
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'http://localhost:5173/',
      canGoBack: false,
      canGoForward: false
    })
  })

  it('syncs session.url and history flags on SPA did-navigate-in-page and native back/forward without emitting session:changed', async () => {
    const session = manager.create({
      kind: 'dev-server',
      projectRoot: '/proj',
      worktreeId: '/proj',
      staticUrl: 'http://localhost:5173/'
    })
    await manager.start(session.id)
    const view = createdViews[0]

    const navEvents: SessionNavigatedEvent[] = []
    const changedEvents: unknown[] = []
    manager.on('session:navigated', (e: SessionNavigatedEvent) => navEvents.push(e))
    manager.on('session:changed', (s: unknown) => changedEvents.push(s))

    // SPA pushState navigations
    view.webContents.navigationHistory.push('http://localhost:5173/about', true)
    view.webContents.navigationHistory.push('http://localhost:5173/settings', true)

    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/settings')
    expect(navEvents).toEqual([
      {
        sessionId: session.id,
        tabId: manager.getActiveTabId(session.id),
        url: 'http://localhost:5173/about',
        canGoBack: true,
        canGoForward: false
      },
      {
        sessionId: session.id,
        tabId: manager.getActiveTabId(session.id),
        url: 'http://localhost:5173/settings',
        canGoBack: true,
        canGoForward: false
      }
    ])

    // Sub-frame in-page navigation must be ignored
    view.webContents.emit(
      'did-navigate-in-page',
      {},
      'http://localhost:5173/iframe#hash',
      false,
      2,
      2
    )
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/settings')
    expect(navEvents).toHaveLength(2)

    // Back -> /about (both back and forward available)
    manager.goBack(session.id)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/about')
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'http://localhost:5173/about',
      canGoBack: true,
      canGoForward: true
    })

    // Back -> / (at start of history)
    manager.goBack(session.id)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/')
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'http://localhost:5173/',
      canGoBack: false,
      canGoForward: true
    })

    // Extra goBack at start of history is a no-op
    view.webContents.navigationHistory.goBack.mockClear()
    manager.goBack(session.id)
    expect(view.webContents.navigationHistory.goBack).not.toHaveBeenCalled()

    // Forward -> /about -> /settings
    manager.goForward(session.id)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/about')
    manager.goForward(session.id)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/settings')
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'http://localhost:5173/settings',
      canGoBack: true,
      canGoForward: false
    })

    // Extra goForward at end of history is a no-op
    view.webContents.navigationHistory.goForward.mockClear()
    manager.goForward(session.id)
    expect(view.webContents.navigationHistory.goForward).not.toHaveBeenCalled()

    // No duplicate session:changed path on navigation
    expect(changedEvents).toHaveLength(0)
  })

  it('syncs session.url, history flags, and zoom across cross-origin did-navigate back/forward', async () => {
    const session = manager.create({
      kind: 'dev-server',
      projectRoot: '/proj',
      worktreeId: '/proj',
      staticUrl: 'http://localhost:5173/',
      zoomFactor: 1.25
    })
    await manager.start(session.id)
    const view = createdViews[0]

    const navEvents: SessionNavigatedEvent[] = []
    const changedEvents: unknown[] = []
    manager.on('session:navigated', (e: SessionNavigatedEvent) => navEvents.push(e))
    manager.on('session:changed', (s: unknown) => changedEvents.push(s))

    // Cross-origin full-document navigation
    view.webContents.navigationHistory.push('https://example.com/docs', false)
    expect(manager.get(session.id)?.url).toBe('https://example.com/docs')
    expect(view.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.25)
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'https://example.com/docs',
      canGoBack: true,
      canGoForward: false
    })

    // Navigate back across origins using native navigationHistory
    manager.goBack(session.id)
    expect(manager.get(session.id)?.url).toBe('http://localhost:5173/')
    expect(view.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.25)
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'http://localhost:5173/',
      canGoBack: false,
      canGoForward: true
    })

    // Navigate forward back to the external origin
    manager.goForward(session.id)
    expect(manager.get(session.id)?.url).toBe('https://example.com/docs')
    expect(navEvents.at(-1)).toEqual({
      sessionId: session.id,
      tabId: manager.getActiveTabId(session.id),
      url: 'https://example.com/docs',
      canGoBack: true,
      canGoForward: false
    })

    expect(changedEvents).toHaveLength(0)
  })
})
