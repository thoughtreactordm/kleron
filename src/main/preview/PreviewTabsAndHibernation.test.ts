import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EventEmitter } from 'events'
import type { BrowserWindow } from 'electron'
import type { PreviewSession } from '@shared/preview/preview'

interface FakeDebugger extends EventEmitter {
  isAttached: Mock<() => boolean>
  attach: Mock<(version?: string) => void>
  detach: Mock<() => void>
  sendCommand: Mock<(method: string, params?: unknown) => Promise<unknown>>
}

interface FakeNavigationHistory {
  canGoBack: Mock<() => boolean>
  canGoForward: Mock<() => boolean>
  goBack: Mock<() => void>
  goForward: Mock<() => void>
  clear: Mock<() => void>
}

interface FakeWebContents extends EventEmitter {
  isDestroyed: Mock<() => boolean>
  isLoading: Mock<() => boolean>
  loadURL: Mock<(url: string) => Promise<void>>
  reload: Mock<() => void>
  close: Mock<() => void>
  getURL: Mock<() => string>
  getTitle: Mock<() => string>
  getZoomFactor: Mock<() => number>
  setZoomFactor: Mock<(z: number) => void>
  executeJavaScript: Mock<(code: string) => Promise<unknown>>
  setWindowOpenHandler: Mock<
    (
      handler: (details: { url: string; disposition?: string }) => { action: 'deny' | 'allow' }
    ) => void
  >
  navigationHistory: FakeNavigationHistory
  debugger: FakeDebugger
  scrollYValue: number
  executedScripts: string[]
  invokeWindowOpen: (url: string, disposition?: string) => { action: 'deny' | 'allow' }
}

interface FakeView {
  options: Record<string, unknown>
  webContents: FakeWebContents
  setBackgroundColor: Mock<(color: string) => void>
  setBounds: Mock<(bounds: { x: number; y: number; width: number; height: number }) => void>
  setVisible: Mock<(visible: boolean) => void>
}

const createdViews: FakeView[] = []
let failNextLoadUrl: string | null = null

function makeFakeView(options: Record<string, unknown> = {}): FakeView {
  let destroyed = false
  let attached = false
  let currentUrl = ''
  let currentTitle = ''
  let zoom = 1
  let windowOpenHandler:
    ((details: { url: string; disposition?: string }) => { action: 'deny' | 'allow' }) | null = null

  const history: FakeNavigationHistory = {
    canGoBack: vi.fn(() => false),
    canGoForward: vi.fn(() => false),
    goBack: vi.fn(),
    goForward: vi.fn(),
    clear: vi.fn()
  }

  const dbg = Object.assign(new EventEmitter(), {
    isAttached: vi.fn(() => attached),
    attach: vi.fn(() => {
      if (destroyed) throw new Error('Object has been destroyed')
      if (attached) throw new Error('Debugger already attached')
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn(async (method: string) => {
      if (destroyed) throw new Error('Object has been destroyed')
      if (!attached) throw new Error('Debugger is not attached')
      if (method === 'Page.captureScreenshot') return { data: 'ZmFrZQ==' }
      return {}
    })
  }) as FakeDebugger

  const executedScripts: string[] = []
  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => destroyed),
    isLoading: vi.fn(() => false),
    loadURL: vi.fn(async (url: string) => {
      if (destroyed) throw new Error('Object has been destroyed')
      if (failNextLoadUrl === url) {
        failNextLoadUrl = null
        throw new Error('ERR_CONNECTION_REFUSED')
      }
      currentUrl = url
      if (!currentTitle) currentTitle = url === 'about:blank' ? '' : `Title: ${url}`
    }),
    reload: vi.fn(),
    close: vi.fn(() => {
      destroyed = true
      attached = false
      wc.emit('destroyed')
    }),
    getURL: vi.fn(() => currentUrl),
    getTitle: vi.fn(() => currentTitle),
    getZoomFactor: vi.fn(() => zoom),
    setZoomFactor: vi.fn((z: number) => {
      zoom = z
    }),
    scrollYValue: 0,
    executedScripts,
    executeJavaScript: vi.fn(async (code: string) => {
      executedScripts.push(code)
      if (code.includes('window.scrollY')) return wc.scrollYValue
      return undefined
    }),
    setWindowOpenHandler: vi.fn((handler) => {
      windowOpenHandler = handler
    }),
    navigationHistory: history,
    debugger: dbg,
    invokeWindowOpen: (url: string, disposition?: string) => {
      if (!windowOpenHandler) throw new Error('windowOpenHandler was not registered')
      return windowOpenHandler({ url, disposition })
    }
  }) as FakeWebContents

  const view: FakeView = {
    options,
    webContents: wc,
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    setVisible: vi.fn()
  }
  wc.on('page-title-updated', (_event: unknown, title: string) => {
    currentTitle = title
  })
  createdViews.push(view)
  return view
}

const settingsState: Record<string, unknown> = {
  'browser.maxWarmTabs': 4,
  'agents.preview.control': true
}
const settingsEmitter = new EventEmitter()

vi.mock('electron', () => ({
  app: new EventEmitter(),
  BrowserWindow: class {},
  WebContentsView: vi.fn(function (opts: Record<string, unknown>) {
    return makeFakeView(opts)
  }),
  shell: { openExternal: vi.fn() }
}))

vi.mock('../window/windowTheme', () => ({
  currentWindowChrome: () => ({ view: '#000000' })
}))

vi.mock('../services/SettingsService', () => ({
  settingsService: {
    get: vi.fn((key: string) => settingsState[key]),
    onChange: vi.fn((cb: (s: Record<string, unknown>) => void) => {
      settingsEmitter.on('changed', cb)
      return () => settingsEmitter.off('changed', cb)
    })
  }
}))

function updateSetting(key: string, value: unknown): void {
  settingsState[key] = value
  settingsEmitter.emit('changed', { ...settingsState })
}

function fakeParentWindow(
  sentMessages: Array<{ channel: string; payload: unknown }> = []
): BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: {
      getZoomFactor: () => 1,
      focus: vi.fn(),
      sendInputEvent: vi.fn(),
      send: (channel: string, payload: unknown) => {
        sentMessages.push({ channel, payload })
      }
    },
    contentView: {
      addChildView: vi.fn(),
      removeChildView: vi.fn()
    }
  } as unknown as BrowserWindow
}

const { PreviewSessionManager, getPreviewSessionManager } = await import('./PreviewSessionManager')
const { initInsightsBridge } = await import('./InsightsBridge')
const { initPreviewReadback } = await import('./previewReadback')
const { setPreviewViewport } = await import('./previewInput')

async function startManualSession(
  manager: InstanceType<typeof PreviewSessionManager>,
  url: string
): Promise<PreviewSession> {
  const session = manager.create({
    kind: 'dev-server',
    projectRoot: '/proj',
    worktreeId: '/proj',
    staticUrl: url
  })
  await manager.start(session.id)
  return manager.get(session.id)!
}

describe('PreviewSessionManager multi-tab & hibernation (WS66-2 / BR3)', () => {
  let manager: InstanceType<typeof PreviewSessionManager>

  beforeEach(() => {
    createdViews.length = 0
    failNextLoadUrl = null
    settingsState['browser.maxWarmTabs'] = 4
    settingsState['agents.preview.control'] = true
    manager = new PreviewSessionManager()
    manager.attachWindow(fakeParentWindow())
  })

  afterEach(async () => {
    await manager.stopAll()
    manager.dispose()
    vi.useRealTimers()
  })

  it('creates Tab 1 on initial mount with isolated browserTab preload', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/')
    expect(session.status).toBe('ready')
    expect(session.tabs).toHaveLength(1)
    expect(session.activeTabId).toBe(session.tabs[0].id)
    expect(session.tabs[0]).toMatchObject({
      url: 'http://localhost:5173/',
      state: 'active'
    })
    const webPrefs = createdViews[0].options.webPreferences as Record<string, unknown>
    expect(webPrefs.sandbox).toBe(true)
    expect(webPrefs.contextIsolation).toBe(true)
    expect(String(webPrefs.preload)).toContain('browserTab.js')
  })

  it('creates, switches, reorders, closes inactive/active tabs, and stops on closing the last tab', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/1')
    const t1 = session.tabs[0]
    const v1 = createdViews[0]

    const t2 = await manager.createTab(session.id, {
      url: 'http://localhost:5173/2',
      activate: true
    })
    const v2 = createdViews[1]
    expect(manager.get(session.id)?.tabs.map((t) => t.id)).toEqual([t1.id, t2.id])
    expect(manager.get(session.id)?.activeTabId).toBe(t2.id)
    expect(v1.setVisible).toHaveBeenLastCalledWith(false)
    expect(v1.webContents.debugger.isAttached()).toBe(false)
    expect(v1.webContents.debugger.listenerCount('message')).toBe(0)
    expect(v1.webContents.debugger.listenerCount('detach')).toBe(0)
    expect(v2.webContents.debugger.isAttached()).toBe(true)

    const t3 = await manager.createTab(session.id, {
      url: 'http://localhost:5173/3',
      activate: false
    })
    expect(manager.get(session.id)?.tabs.map((t) => t.id)).toEqual([t1.id, t2.id, t3.id])
    expect(manager.get(session.id)?.activeTabId).toBe(t2.id)

    // Reorder t3 to front
    const reordered = manager.reorderTab(session.id, t3.id, 0)
    expect(reordered.map((t) => t.id)).toEqual([t3.id, t1.id, t2.id])

    // Close inactive t1
    await manager.closeTab(session.id, t1.id)
    expect(manager.get(session.id)?.tabs.map((t) => t.id)).toEqual([t3.id, t2.id])
    expect(v1.webContents.isDestroyed()).toBe(true)

    // Close active t2 -> switches to t3
    await manager.closeTab(session.id, t2.id)
    expect(manager.get(session.id)?.tabs.map((t) => t.id)).toEqual([t3.id])
    expect(manager.get(session.id)?.activeTabId).toBe(t3.id)

    // Closing last tab stops session
    await manager.closeTab(session.id, t3.id)
    expect(manager.get(session.id)?.status).toBe('stopped')
    expect(manager.get(session.id)?.tabs).toEqual([])
    expect(manager.get(session.id)?.activeTabId).toBeNull()
  })

  it('intercepts setWindowOpenHandler, blocks popups, opens http(s) in tabs, and dedupes double fires', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/')
    const view1 = createdViews[0]

    // Background-tab disposition stays inactive
    expect(
      view1.webContents.invokeWindowOpen('http://localhost:5173/bg', 'background-tab')
    ).toEqual({
      action: 'deny'
    })
    // Immediate duplicate from auxclick + windowOpen is ignored
    await manager.openLinkInNewTab(session.id, 'http://localhost:5173/bg', {
      activate: false,
      disposition: 'background-tab'
    })
    // Non-http scheme is blocked and never opens a tab
    expect(view1.webContents.invokeWindowOpen('javascript:alert(1)', 'new-window')).toEqual({
      action: 'deny'
    })
    expect(view1.webContents.invokeWindowOpen('file:///etc/passwd', 'new-window')).toEqual({
      action: 'deny'
    })
    // Wait for async createTab kicked by setWindowOpenHandler
    await new Promise((r) => setTimeout(r, 20))
    const afterBg = manager.get(session.id)!
    expect(afterBg.tabs).toHaveLength(2)
    expect(afterBg.activeTabId).toBe(session.tabs[0].id)
    expect(afterBg.tabs[1].url).toBe('http://localhost:5173/bg')

    // Foreground disposition activates new tab
    expect(
      view1.webContents.invokeWindowOpen('http://localhost:5173/fg', 'foreground-tab')
    ).toEqual({
      action: 'deny'
    })
    await new Promise((r) => setTimeout(r, 20))
    const afterFg = manager.get(session.id)!
    expect(afterFg.tabs).toHaveLength(3)
    expect(afterFg.tabs[2].url).toBe('http://localhost:5173/fg')
    expect(afterFg.activeTabId).toBe(afterFg.tabs[2].id)
  })

  it('hibernates LRU warm tabs past browser.maxWarmTabs without emitting session:view-disposed and restores state', async () => {
    updateSetting('browser.maxWarmTabs', 2)
    const disposedEvents: unknown[] = []
    manager.on('session:view-disposed', (e) => disposedEvents.push(e))

    const session = await startManualSession(manager, 'http://localhost:5173/a')
    const tabA = session.tabs[0]
    const viewA = createdViews[0]
    viewA.webContents.scrollYValue = 420
    viewA.webContents.emit('page-title-updated', {}, 'Page A')
    viewA.webContents.emit('page-favicon-updated', {}, ['http://localhost:5173/a.ico'])
    await manager.setViewportOverride(session.id, {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    })

    // Open Tab B (cap=2: A stays warm, B active)
    const tabB = await manager.createTab(session.id, {
      url: 'http://localhost:5173/b',
      activate: true
    })
    expect(manager.get(session.id)?.tabs.find((t) => t.id === tabA.id)?.state).toBe('warm')
    expect(viewA.webContents.isDestroyed()).toBe(false)

    // Open Tab C (cap=2: oldest warm tab A hibernates; B warm, C active)
    await manager.createTab(session.id, { url: 'http://localhost:5173/c', activate: true })
    const afterC = manager.get(session.id)!
    const hibA = afterC.tabs.find((t) => t.id === tabA.id)!
    expect(hibA.state).toBe('hibernated')
    expect(hibA.title).toBe('Page A')
    expect(hibA.faviconUrl).toBe('http://localhost:5173/a.ico')
    expect(hibA.scrollY).toBe(420)
    expect(viewA.webContents.isDestroyed()).toBe(true)
    expect(afterC.tabs.find((t) => t.id === tabB.id)?.state).toBe('warm')
    expect(disposedEvents).toEqual([])

    // Focus hibernated Tab A -> recreates view, restores scrollY and viewportOverride
    const viewCountBeforeRestore = createdViews.length
    await manager.switchTab(session.id, tabA.id)
    expect(createdViews.length).toBe(viewCountBeforeRestore + 1)
    const restoredView = createdViews[createdViews.length - 1]
    expect(restoredView.webContents.getURL()).toBe('http://localhost:5173/a')
    expect(
      restoredView.webContents.executedScripts.some(
        (s) => s.includes('const y = 420') && s.includes('window.scrollTo(0, y)')
      )
    ).toBe(true)
    expect(restoredView.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true
      }
    )
    expect(
      manager.get(session.id)?.tabs.filter((t) => t.state !== 'hibernated').length
    ).toBeLessThanOrEqual(2)
  })

  it('hibernates excess warm tabs immediately when browser.maxWarmTabs is lowered', async () => {
    updateSetting('browser.maxWarmTabs', 4)
    const session = await startManualSession(manager, 'http://localhost:5173/1')
    await manager.createTab(session.id, { url: 'http://localhost:5173/2', activate: true })
    await manager.createTab(session.id, { url: 'http://localhost:5173/3', activate: true })
    expect(manager.get(session.id)?.tabs.filter((t) => t.state !== 'hibernated')).toHaveLength(3)

    updateSetting('browser.maxWarmTabs', 1)
    await new Promise((r) => setTimeout(r, 20))
    const afterLower = manager.get(session.id)!
    expect(afterLower.tabs.filter((t) => t.state !== 'hibernated')).toHaveLength(1)
    expect(afterLower.tabs[0].state).toBe('hibernated')
    expect(afterLower.tabs[1].state).toBe('hibernated')
    expect(afterLower.tabs[2].state).toBe('active')
  })

  it('keeps InsightsBridge and previewReadback cleanly rebound to the active tab without leaking listeners', async () => {
    vi.useFakeTimers()
    const sent: Array<{ channel: string; payload: unknown }> = []
    const singleton = getPreviewSessionManager()
    singleton.attachWindow(fakeParentWindow(sent))
    const bridge = initInsightsBridge(() => fakeParentWindow(sent))
    const readback = initPreviewReadback()

    const session = singleton.create({
      kind: 'dev-server',
      projectRoot: '/proj-singleton',
      worktreeId: '/proj-singleton',
      staticUrl: 'http://localhost:5173/tab-a'
    })
    await singleton.start(session.id)
    await bridge.enable(session.id)

    const viewA = createdViews[0]
    const tabA = singleton.get(session.id)!.tabs[0]
    viewA.webContents.debugger.emit('message', {}, 'Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ type: 'string', value: 'hello from A' }],
      timestamp: Date.now()
    })
    expect(readback.readConsole(session.id).entries.map((e) => e.text)).toEqual(['hello from A'])

    // Open Tab B while Tab A still has an unflushed Insights message queued
    const tabB = await singleton.createTab(session.id, {
      url: 'http://localhost:5173/tab-b',
      activate: true
    })
    const viewB = createdViews[1]

    // Tab A debugger detached and zero leaked listeners
    expect(viewA.webContents.debugger.isAttached()).toBe(false)
    expect(viewA.webContents.debugger.listenerCount('message')).toBe(0)
    expect(viewA.webContents.debugger.listenerCount('detach')).toBe(0)

    // Readback buffer reset cleanly on tab switch
    expect(readback.readConsole(session.id).entries).toEqual([])

    // Unflushed event from Tab A must have been dropped by rebindTab
    vi.advanceTimersByTime(100)
    expect(sent).toEqual([])

    // Events on Tab B carry Tab B's tabId and land in readback
    viewB.webContents.debugger.emit('message', {}, 'Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ type: 'string', value: 'hello from B' }],
      timestamp: Date.now()
    })
    vi.advanceTimersByTime(100)
    expect(readback.readConsole(session.id).entries.map((e) => e.text)).toEqual(['hello from B'])
    expect(sent).toHaveLength(1)
    const batch = sent[0].payload as Array<{
      kind: string
      event?: { tabId?: string; summary?: string }
    }>
    expect(batch[0].event?.tabId).toBe(tabB.id)
    expect(batch[0].event?.summary).toBe('hello from B')

    // Switch back to Tab A: Tab B detached cleanly, Tab A re-attached with exactly 1 message listener
    await singleton.switchTab(session.id, tabA.id)
    expect(viewB.webContents.debugger.listenerCount('message')).toBe(0)
    expect(viewA.webContents.debugger.listenerCount('message')).toBe(1)
    expect(viewA.webContents.debugger.isAttached()).toBe(true)

    await singleton.stopAll()
  })
})

describe('viewport emulation, fit scale, and preset sync (BR4)', () => {
  let manager: InstanceType<typeof PreviewSessionManager>

  beforeEach(() => {
    createdViews.length = 0
    failNextLoadUrl = null
    settingsState['browser.maxWarmTabs'] = 4
    settingsState['agents.preview.control'] = true
    manager = new PreviewSessionManager()
    manager.attachWindow(fakeParentWindow())
  })

  afterEach(async () => {
    await manager.stopAll()
    await getPreviewSessionManager().stopAll()
  })

  it('includes CDP scale only when fitScale differs from 1 and keeps unscaled payloads minimal', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/vp')
    const view = createdViews[0]

    await manager.setViewportOverride(
      session.id,
      { presetId: 'tablet', width: 768, height: 1024, deviceScaleFactor: 2, mobile: true },
      1
    )
    expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      {
        width: 768,
        height: 1024,
        deviceScaleFactor: 2,
        mobile: true
      }
    )

    view.webContents.debugger.sendCommand.mockClear()
    await manager.setViewportOverride(
      session.id,
      { presetId: 'desktop', width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
      0.5
    )
    expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
        scale: 0.5
      }
    )
  })

  it('updates fit scale without emitting session:changed and dedupes tiny deltas', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/fit')
    const view = createdViews[0]
    await manager.setViewportOverride(
      session.id,
      { presetId: 'desktop', width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
      0.8
    )

    const onChanged = vi.fn()
    manager.on('session:changed', onChanged)
    view.webContents.debugger.sendCommand.mockClear()

    // Delta < 0.002 is ignored
    await manager.setViewportFitScale(session.id, 0.801)
    expect(view.webContents.debugger.sendCommand).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()

    await manager.setViewportFitScale(session.id, 0.6)
    expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
        scale: 0.6
      }
    )
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('supports DPR-only responsive overrides and clears when dimensions and DPR are zero', async () => {
    const session = await startManualSession(manager, 'http://localhost:5173/dpr')
    const view = createdViews[0]

    await manager.setViewportOverride(session.id, {
      presetId: 'responsive',
      width: 0,
      height: 0,
      deviceScaleFactor: 2,
      mobile: false
    })
    expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      {
        width: 0,
        height: 0,
        deviceScaleFactor: 2,
        mobile: false
      }
    )

    view.webContents.debugger.sendCommand.mockClear()
    await manager.setViewportOverride(session.id, {
      width: 0,
      height: 0,
      deviceScaleFactor: 0,
      mobile: false
    })
    expect(view.webContents.debugger.sendCommand).toHaveBeenCalledWith(
      'Emulation.clearDeviceMetricsOverride'
    )
    expect(manager.getViewportOverride(session.id)).toBeNull()
  })

  it('enriches setPreviewViewport with matched presetId and rotated flag', async () => {
    const singleton = getPreviewSessionManager()
    singleton.attachWindow(fakeParentWindow())
    const session = await startManualSession(singleton, 'http://localhost:5173/agent-vp')
    const view = createdViews[0]
    view.webContents.debugger.sendCommand.mockImplementation(async (method: string) => {
      if (method === 'Page.getLayoutMetrics') {
        return { cssLayoutViewport: { clientWidth: 667, clientHeight: 375 } }
      }
      return {}
    })

    const result = await setPreviewViewport(session.id, {
      width: 667,
      height: 375,
      deviceScaleFactor: 2,
      mobile: true
    })
    expect(result.override).toEqual({
      presetId: 'mobile-sm',
      width: 667,
      height: 375,
      deviceScaleFactor: 2,
      mobile: true,
      rotated: true
    })
    expect(singleton.getViewportOverride(session.id)).toEqual(result.override)
  })
})
