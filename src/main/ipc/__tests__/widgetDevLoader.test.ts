import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const h = vi.hoisted(() => ({
  home: '',
  userData: '',
  devMode: false,
  settingsListeners: new Set<() => void>(),
  watchers: new Map<
    string,
    { close: ReturnType<typeof vi.fn>; handlers: Record<string, () => void> }
  >()
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? h.userData : h.home),
    on: vi.fn()
  },
  nativeTheme: { shouldUseDarkColors: true },
  protocol: {},
  ipcMain: { handle: () => {}, on: () => {} },
  shell: {}
}))

vi.mock('../../window/rendererUrl', () => ({ devRendererUrl: () => null }))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'widgets.devMode' ? h.devMode : undefined),
    on: (event: string, cb: () => void) => {
      if (event === 'changed') h.settingsListeners.add(cb)
    }
  }
}))

vi.mock('chokidar', () => ({
  default: {
    watch: (dir: string) => {
      const handlers: Record<string, () => void> = {}
      const close = vi.fn().mockResolvedValue(undefined)
      const watcher = {
        on: (ev: string, cb: () => void) => {
          handlers[ev] = cb
          return watcher
        },
        close
      }
      h.watchers.set(dir, { close, handlers })
      return watcher
    }
  }
}))

import { linkDevWidget, unlinkDevWidget, listDevLinks, scanWidgets } from '../widgetHandlers'
import { widgetRegistry } from '../../services/widgets/WidgetRegistryService'
import { widgetDevWatchers } from '../../services/widgets/widgetDevWatchers'
import {
  resolveDevServerSdkRedirect,
  serveWidgetRequest,
  shouldCancelRendererSubframe,
  stopDevSdkServer,
  waitForDevSdkServer
} from '../../services/widgets/widgetProtocol'
import { parseLoopbackDevServerUrl } from '../../../shared/widgets'

function writeDevDist(dir: string, id: string, extra: Record<string, unknown> = {}): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><script src="/__kleron.js"></script>'
  )
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log("built")')
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      apiVersion: 3,
      id,
      name: `Dev ${id}`,
      author: 'Author',
      type: 'rich',
      icon: 'i-tabler-box',
      surfaces: ['panel'],
      panel: { title: `Dev ${id}` },
      trigger: {},
      ...extra
    })
  )
}

describe('live dev widget loader (WS55-4)', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-dev-widget-')))
    h.home = path.join(tmpRoot, 'home')
    h.userData = path.join(tmpRoot, 'userData')
    fs.mkdirSync(h.home, { recursive: true })
    fs.mkdirSync(h.userData, { recursive: true })
    h.devMode = false
    h.watchers.clear()
    widgetDevWatchers.disposeAll()
    ;(widgetRegistry as unknown as { approvals: unknown }).approvals = null
    ;(widgetRegistry as unknown as { devLinksStore: unknown }).devLinksStore = null
    widgetRegistry.setManifests([])
  })

  afterEach(() => {
    widgetDevWatchers.disposeAll()
    stopDevSdkServer()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('refuses linkDev, unlinkDev, and listDevLinks when widgets.devMode is off', () => {
    const dist = path.join(tmpRoot, 'my-widget', 'dist')
    writeDevDist(dist, 'my-widget')
    h.devMode = false

    expect(() => linkDevWidget({ mode: 'folder', dir: dist })).toThrow(/dev mode is disabled/i)
    expect(() => unlinkDevWidget('my-widget')).toThrow(/dev mode is disabled/i)
    expect(() => listDevLinks()).toThrow(/dev mode is disabled/i)
    expect(widgetRegistry.has('my-widget')).toBe(false)
    expect(widgetDevWatchers.watchedIds()).toEqual([])
  })

  it('rejects non-loopback, non-http, and credentialed Vite dev server URLs', () => {
    expect(parseLoopbackDevServerUrl('http://localhost:5173')).toEqual({
      ok: true,
      origin: 'http://localhost:5173'
    })
    expect(parseLoopbackDevServerUrl('http://127.0.0.1:4173/sub/path')).toEqual({
      ok: true,
      origin: 'http://127.0.0.1:4173'
    })

    for (const bad of [
      'http://192.168.1.10:5173',
      'http://example.com:5173',
      'http://localhost.evil.com:5173',
      'https://localhost:5173',
      'file:///etc/passwd',
      'http://user:pass@localhost:5173',
      'not-a-url',
      ''
    ]) {
      expect(parseLoopbackDevServerUrl(bad).ok, `expected "${bad}" to fail`).toBe(false)
    }

    h.devMode = true
    const dir = path.join(tmpRoot, 'vite-widget')
    writeDevDist(dir, 'vite-widget')
    expect(() =>
      linkDevWidget({
        mode: 'vite',
        manifestPath: dir,
        devServerUrl: 'http://192.168.1.50:5173'
      })
    ).toThrow(/non-loopback/i)
  })

  it('links a watched dist/ folder, serves confined assets, and rejects symlinks escaping dist/', async () => {
    h.devMode = true
    const dist = path.join(tmpRoot, 'my-widget', 'dist')
    writeDevDist(dist, 'my-widget')
    const outsideDir = path.join(tmpRoot, 'outside-secret')
    fs.mkdirSync(outsideDir, { recursive: true })
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'top-secret')
    fs.symlinkSync(outsideDir, path.join(dist, 'escape'), 'junction')

    const link = linkDevWidget({ mode: 'folder', dir: dist })
    expect(link).toMatchObject({
      id: 'my-widget',
      name: 'Dev my-widget',
      mode: 'folder',
      dir: dist
    })
    expect(widgetRegistry.has('my-widget')).toBe(true)
    expect(widgetDevWatchers.watchedIds()).toEqual(['my-widget'])
    // Persisted in userData, never in ~/.kleron/widgets
    expect(fs.existsSync(path.join(h.userData, 'widget-dev-links.json'))).toBe(true)
    expect(fs.existsSync(path.join(h.home, '.kleron', 'widgets', 'my-widget'))).toBe(false)

    // Served cleanly with standard production CSP
    const okRes = serveWidgetRequest('kleron-widget://my-widget/app.js')
    expect(okRes.status).toBe(200)
    expect(await okRes.text()).toContain('built')
    expect(okRes.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(okRes.headers.get('access-control-allow-origin')).toBeNull()

    // Symlink escaping dist/ is refused by confineRealPath
    const leakRes = serveWidgetRequest('kleron-widget://my-widget/escape/secret.txt')
    expect(leakRes.status).toBe(400)
    expect(await leakRes.text()).not.toContain('top-secret')
  })

  it('links a Vite HMR server, redirects /__kleron.{js,css} only for that origin, and leaves production CSP untouched', () => {
    h.devMode = true
    const dir = path.join(tmpRoot, 'hmr-widget')
    writeDevDist(dir, 'hmr-widget')
    fs.unlinkSync(path.join(dir, 'index.html')) // Vite serves index.html in memory

    const link = linkDevWidget({
      mode: 'vite',
      manifestPath: path.join(dir, 'manifest.json'),
      devServerUrl: 'http://localhost:5173/'
    })
    expect(link).toMatchObject({
      id: 'hmr-widget',
      mode: 'vite',
      devServerUrl: 'http://localhost:5173'
    })

    // SDK redirects work strictly for the linked Vite origin
    expect(resolveDevServerSdkRedirect('http://localhost:5173/__kleron.js', null)).toBe(
      'kleron-widget://hmr-widget/__kleron.js'
    )
    expect(resolveDevServerSdkRedirect('http://localhost:5173/__kleron.css', null)).toBe(
      'kleron-widget://hmr-widget/__kleron.css'
    )
    expect(resolveDevServerSdkRedirect('http://localhost:5173/src/main.ts', null)).toBeNull()
    expect(resolveDevServerSdkRedirect('http://localhost:9999/__kleron.js', null)).toBeNull()

    // Loopback HTTP dev-SDK redirect avoids Chromium cross-scheme ERR_UNSAFE_REDIRECT
    expect(
      resolveDevServerSdkRedirect('http://localhost:5173/__kleron.js', 'http://127.0.0.1:43210')
    ).toBe('http://127.0.0.1:43210/hmr-widget/__kleron.js')

    // Renderer subframe gate: only linked Vite origin is allowed when devMode is on
    expect(
      shouldCancelRendererSubframe('http://localhost:5173/', 'subFrame', undefined, 'file:///app')
    ).toBe(false)
    expect(
      shouldCancelRendererSubframe('http://localhost:9999/', 'subFrame', undefined, 'file:///app')
    ).toBe(true)
    // Preview WebContentsView subframes have a non-renderer top frame and are never cancelled
    expect(
      shouldCancelRendererSubframe(
        'http://localhost:9999/',
        'subFrame',
        'http://localhost:3000',
        'http://localhost:3000/'
      )
    ).toBe(false)

    // SDK response includes CORS header scoped strictly to this Vite origin; CSP unchanged
    const sdkRes = serveWidgetRequest('kleron-widget://hmr-widget/__kleron.js')
    expect(sdkRes.status).toBe(200)
    expect(sdkRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(sdkRes.headers.get('content-security-policy')).toContain("script-src 'self'")

    // Turning devMode off deactivates redirect and registry entry
    h.devMode = false
    scanWidgets()
    expect(widgetRegistry.has('hmr-widget')).toBe(false)
    expect(resolveDevServerSdkRedirect('http://localhost:5173/__kleron.js')).toBeNull()
  })

  it('cleanly unlinks a watched folder and disposes its chokidar watcher', () => {
    h.devMode = true
    const dist = path.join(tmpRoot, 'watched', 'dist')
    writeDevDist(dist, 'watched')

    linkDevWidget({ mode: 'folder', dir: dist })
    expect(widgetDevWatchers.watchedIds()).toEqual(['watched'])
    const watcherSpy = h.watchers.get(dist)
    expect(watcherSpy).toBeDefined()

    const removed = unlinkDevWidget('watched')
    expect(removed).toBe(true)
    expect(watcherSpy!.close).toHaveBeenCalledTimes(1)
    expect(widgetDevWatchers.watchedIds()).toEqual([])
    expect(widgetRegistry.has('watched')).toBe(false)
    expect(listDevLinks()).toEqual([])
  })

  it('auto-deactivates dev links and disposes watchers when widgets.devMode turns off', () => {
    h.devMode = true
    const dist = path.join(tmpRoot, 'auto-off', 'dist')
    writeDevDist(dist, 'auto-off')

    linkDevWidget({ mode: 'folder', dir: dist })
    const watcherSpy = h.watchers.get(dist)
    expect(widgetRegistry.has('auto-off')).toBe(true)

    h.devMode = false
    scanWidgets()

    expect(watcherSpy!.close).toHaveBeenCalledTimes(1)
    expect(widgetDevWatchers.watchedIds()).toEqual([])
    expect(widgetRegistry.has('auto-off')).toBe(false)
  })

  it('keeps watching a dist/ folder across transient rebuilds when manifest.json briefly disappears', () => {
    h.devMode = true
    const dist = path.join(tmpRoot, 'rebuilding', 'dist')
    writeDevDist(dist, 'rebuilding')

    linkDevWidget({ mode: 'folder', dir: dist })
    expect(widgetDevWatchers.watchedIds()).toEqual(['rebuilding'])

    // Simulate `vite build --watch` briefly clearing dist/ before copying manifest.json back
    fs.unlinkSync(path.join(dist, 'manifest.json'))
    scanWidgets()
    expect(widgetDevWatchers.watchedIds()).toEqual(['rebuilding'])
    expect(widgetRegistry.has('rebuilding')).toBe(false)

    // Once manifest.json returns, scanning recovers the widget seamlessly
    writeDevDist(dist, 'rebuilding')
    scanWidgets()
    expect(widgetRegistry.has('rebuilding')).toBe(true)
    expect(widgetDevWatchers.watchedIds()).toEqual(['rebuilding'])
  })

  it('serves /__kleron.js over loopback HTTP for active Vite links and shuts down on unlink', async () => {
    h.devMode = true
    const dir = path.join(tmpRoot, 'http-sdk')
    writeDevDist(dir, 'http-sdk')
    linkDevWidget({
      mode: 'vite',
      manifestPath: dir,
      devServerUrl: 'http://localhost:5179'
    })
    const origin = await waitForDevSdkServer()
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)

    const redirect = resolveDevServerSdkRedirect('http://localhost:5179/__kleron.js')
    expect(redirect).toBe(`${origin}/http-sdk/__kleron.js`)

    const res = await fetch(redirect!)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5179')
    expect(await res.text()).toContain('window.kleron')

    unlinkDevWidget('http-sdk')
    expect(await waitForDevSdkServer()).toBeNull()
  })
})
