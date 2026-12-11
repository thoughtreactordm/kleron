import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Regression tests for WS53-3 (Bug 2: main-process preview & artifact view
// races during rapid warm-space switching).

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
  destroyNow: () => void
}

interface FakeView {
  webContents: FakeWebContents
  setBackgroundColor: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
}

const createdViews: FakeView[] = []
let nextLoadUrlImpl: ((url: string, wc: FakeWebContents) => Promise<void>) | null = null
let nextSendCommandImpl: ((method: string, params?: unknown) => Promise<unknown>) | null = null

function makeFakeView(): FakeView {
  let destroyed = false
  let attached = false
  let currentUrl = ''

  const dbg = Object.assign(new EventEmitter(), {
    isAttached: vi.fn(() => attached),
    attach: vi.fn(() => {
      if (destroyed) throw new Error('Object has been destroyed')
      if (attached) throw new Error('Debugger is already attached to the target')
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn(async (method: string, params?: unknown) => {
      if (destroyed) throw new Error('Object has been destroyed')
      if (!attached) throw new Error('Debugger is not attached')
      if (nextSendCommandImpl) return nextSendCommandImpl(method, params)
      if (method === 'Page.captureScreenshot') return { data: 'ZmFrZQ==' }
      return {}
    })
  }) as FakeDebugger

  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: vi.fn(() => destroyed),
    isLoading: vi.fn(() => false),
    loadURL: vi.fn(async (url: string) => {
      if (destroyed) throw new Error('Object has been destroyed')
      currentUrl = url
      if (nextLoadUrlImpl) await nextLoadUrlImpl(url, wc)
    }),
    reload: vi.fn(),
    close: vi.fn(() => {
      destroyed = true
      wc.emit('destroyed')
    }),
    getURL: vi.fn(() => currentUrl),
    getTitle: vi.fn(() => 'Preview'),
    getZoomFactor: vi.fn(() => 1),
    setZoomFactor: vi.fn(),
    debugger: dbg,
    destroyNow: () => {
      destroyed = true
      attached = false
      wc.emit('destroyed')
    }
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

const protocolHandlers = new Map<string, (req: { url: string }) => Response>()

vi.mock('electron', () => ({
  app: new EventEmitter(),
  BrowserWindow: class {},
  WebContentsView: vi.fn(function () {
    return makeFakeView()
  }),
  shell: { openExternal: vi.fn() },
  session: {
    fromPartition: vi.fn((partition: string) => ({
      partition,
      protocol: {
        isProtocolHandled: vi.fn(() => false),
        handle: vi.fn((scheme: string, fn: (req: { url: string }) => Response) => {
          protocolHandlers.set(`${partition}:${scheme}`, fn)
        })
      },
      webRequest: {
        onBeforeRequest: vi.fn()
      },
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn()
    }))
  }
}))

vi.mock('../window/windowTheme', () => ({
  currentWindowChrome: () => ({ view: '#000000' })
}))

vi.mock('../services/SettingsService', () => ({
  settingsService: { get: () => [] }
}))

let mockVisibleRoot: string | null = null
let mockLiveRoots: string[] = []

vi.mock('../services/projectState', () => ({
  getPmRoot: () => mockVisibleRoot,
  getLivePmRoots: () => mockLiveRoots
}))

import { PreviewSessionManager } from './PreviewSessionManager'
import { ArtifactViewService } from '../services/artifacts/ArtifactViewService'
import * as managerMod from './PreviewSessionManager'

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

describe('PreviewSessionManager & PreviewViewHost rapid-switch guards (WS53-3)', () => {
  let manager: PreviewSessionManager

  beforeEach(() => {
    createdViews.length = 0
    protocolHandlers.clear()
    nextLoadUrlImpl = null
    nextSendCommandImpl = null
    manager = new PreviewSessionManager()
    manager.attachWindow(fakeParentWindow())
  })

  afterEach(async () => {
    await manager.stopAll()
    vi.restoreAllMocks()
  })

  it('capturePage skips CDP when hidden and coalesces concurrent captures when visible', async () => {
    const session = manager.create({ kind: 'static', staticUrl: 'kleron-artifact://a/v1' })
    await manager.start(session.id)
    const view = createdViews[0]

    // Give it a visible surface and capture once.
    manager.setBounds(session.id, { x: 0, y: 0, width: 800, height: 600 })
    manager.setVisible(session.id, true)

    let resolveShot!: (v: unknown) => void
    let shotCalls = 0
    nextSendCommandImpl = (method) => {
      if (method === 'Page.captureScreenshot') {
        shotCalls++
        return new Promise((r) => (resolveShot = r))
      }
      return Promise.resolve({})
    }

    const p1 = manager.capturePage(session.id)
    const p2 = manager.capturePage(session.id)
    expect(shotCalls).toBe(1)
    resolveShot({ data: 'YWJj' })
    expect(await Promise.all([p1, p2])).toEqual([
      'data:image/png;base64,YWJj',
      'data:image/png;base64,YWJj'
    ])

    // Hiding the view must NOT send Page.captureScreenshot to a hidden surface.
    manager.setVisible(session.id, false)
    shotCalls = 0
    await manager.capturePage(session.id)
    expect(shotCalls).toBe(0)
    expect(view.setVisible).toHaveBeenCalledWith(false)
  })

  it('guards destroyed webContents mid-mount and prevents duplicate CDP re-attach', async () => {
    // Destroy webContents during the about:blank load before debugger.attach.
    nextLoadUrlImpl = async (url, wc) => {
      if (url === 'about:blank') wc.destroyNow()
    }
    const failing = manager.create({ kind: 'static', staticUrl: 'kleron-artifact://b/v1' })
    const failedSession = await manager.start(failing.id)
    expect(failedSession.status).toBe('crashed')
    expect(createdViews[0].webContents.debugger.attach).not.toHaveBeenCalled()

    // Now mount a healthy session and verify concurrent did-finish-load events
    // while debugger is detached only call debugger.attach once.
    nextLoadUrlImpl = null
    const live = manager.create({ kind: 'static', staticUrl: 'kleron-artifact://c/v1' })
    await manager.start(live.id)
    const view = createdViews[1]

    // Claim a domain so armDebugger awaits sendCommand during re-attach.
    await manager.enableDomain(live.id, 'Runtime', 'test')
    view.webContents.debugger.detach()

    let resolveEnable!: () => void
    nextSendCommandImpl = (method) => {
      if (method === 'Runtime.enable') {
        return new Promise((r) => (resolveEnable = () => r({})))
      }
      return Promise.resolve({})
    }

    view.webContents.debugger.attach.mockClear()
    view.webContents.emit('did-finish-load')
    view.webContents.emit('did-finish-load')
    expect(view.webContents.debugger.attach).toHaveBeenCalledTimes(1)
    resolveEnable()
    await new Promise((r) => setTimeout(r, 0))
  })

  it('coalesces concurrent wake calls for a sleeping session', async () => {
    const session = manager.create({ kind: 'static', staticUrl: 'kleron-artifact://w/v1' })
    await manager.start(session.id)
    await manager.sleep(session.id)
    expect(manager.get(session.id)?.status).toBe('sleeping')

    let resolveMount!: () => void
    nextLoadUrlImpl = async (url) => {
      if (url.startsWith('kleron-artifact://')) {
        await new Promise<void>((r) => (resolveMount = r))
      }
    }

    const w1 = manager.wake(session.id)
    const w2 = manager.wake(session.id)
    await new Promise((r) => setTimeout(r, 0))
    resolveMount()

    const [s1, s2] = await Promise.all([w1, w2])
    expect(s1.status).toBe('ready')
    expect(s2.status).toBe('ready')
    // Only 2 views total: initial start + single coalesced wake.
    expect(createdViews).toHaveLength(2)
  })
})

describe('ArtifactViewService multi-space resolution & serialization (WS53-3)', () => {
  let tmpDir: string
  let spaceA: string
  let spaceB: string
  let manager: PreviewSessionManager

  function writeHtmlArtifact(root: string, id: string, html: string): void {
    const dir = path.join(root, '.kleron', 'artifacts', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'v1.html'), html, 'utf8')
    fs.writeFileSync(
      path.join(dir, 'meta.json'),
      JSON.stringify({
        id,
        title: id,
        type: 'html',
        created: '2026-12-07T00:00:00.000Z',
        updated: '2026-12-07T00:00:00.000Z',
        versions: [{ version: 1, file: 'v1.html', created: '2026-12-07T00:00:00.000Z' }]
      }),
      'utf8'
    )
  }

  beforeEach(() => {
    createdViews.length = 0
    protocolHandlers.clear()
    nextLoadUrlImpl = null
    nextSendCommandImpl = null
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-art-ws53-'))
    spaceA = path.join(tmpDir, 'space-a')
    spaceB = path.join(tmpDir, 'space-b')
    writeHtmlArtifact(spaceA, '01aaaaaaaaaaaaaaaaaaaaaaaa-arta', '<h1>Space A</h1>')
    writeHtmlArtifact(spaceB, '01bbbbbbbbbbbbbbbbbbbbbbbb-artb', '<h1>Space B</h1>')
    mockVisibleRoot = spaceA
    mockLiveRoots = [spaceA, spaceB]

    manager = new PreviewSessionManager()
    manager.attachWindow(fakeParentWindow())
    vi.spyOn(managerMod, 'getPreviewSessionManager').mockReturnValue(manager)
  })

  afterEach(async () => {
    await manager.stopAll()
    fs.rmSync(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('serves a warm space artifact from its owning root even while another space is visible', async () => {
    const svc = new ArtifactViewService()
    const artA = '01aaaaaaaaaaaaaaaaaaaaaaaa-arta'
    const artB = '01bbbbbbbbbbbbbbbbbbbbbbbb-artb'

    await svc.open(artA, 1)
    // Switch visible space to B while A stays live in warm spaces.
    mockVisibleRoot = spaceB
    await svc.open(artB, 1)

    // Protocol handler for A must still serve A's HTML even though B is visible!
    const handlerA = protocolHandlers.get(`artifact:${artA}:kleron-artifact`)
    expect(handlerA).toBeDefined()
    const res = handlerA!({ url: `kleron-artifact://${artA}/v1` })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<h1>Space A</h1>')

    // Re-opening/recovering A while B is visible must also find A in live roots.
    await manager.sleep(svc.getSessionId(artA)!)
    const woken = await svc.open(artA, 1)
    expect(woken.status).toBe('ready')
  })

  it('serializes concurrent open and close calls without leaking a second view', async () => {
    const svc = new ArtifactViewService()
    const artA = '01aaaaaaaaaaaaaaaaaaaaaaaa-arta'

    let resolveFirst!: () => void
    let loads = 0
    nextLoadUrlImpl = async (url) => {
      if (url.startsWith('kleron-artifact://')) {
        loads++
        if (loads === 1) await new Promise<void>((r) => (resolveFirst = r))
      }
    }

    const pOpen1 = svc.open(artA, 1)
    const pOpen2 = svc.open(artA, 1)
    const pClose = svc.close(artA)

    await new Promise((r) => setTimeout(r, 0))
    resolveFirst()

    const [s1, s2] = await Promise.all([pOpen1, pOpen2, pClose])
    // Second open reused the first session (no duplicate view), and close tore it down cleanly.
    expect(s1.id).toBe(s2.id)
    expect(svc.getSessionId(artA)).toBeNull()
    expect(manager.get(s1.id)?.status).toBe('stopped')
  })
})
