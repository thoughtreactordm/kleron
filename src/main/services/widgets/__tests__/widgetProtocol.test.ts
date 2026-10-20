import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// The protocol module imports electron; stub just what serving touches. `home`
// is the fake home directory the widgets root resolves under.
const h = vi.hoisted(() => ({ home: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => h.home },
  nativeTheme: { shouldUseDarkColors: true },
  protocol: {}
}))
vi.mock('../../../window/rendererUrl', () => ({ devRendererUrl: () => null }))

import { serveWidgetRequest } from '../widgetProtocol'
import { widgetRegistry } from '../WidgetRegistryService'
import type { WidgetManifest } from '../../../../shared/widgets'

describe('serveWidgetRequest', () => {
  let widget: string

  beforeAll(() => {
    h.home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-protocol-')))
    widget = path.join(h.home, '.kleron', 'widgets', 'demo')
    fs.mkdirSync(path.join(widget, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(widget, 'index.js'), 'console.log(1)')
    fs.writeFileSync(path.join(widget, 'assets', 'app.js'), '')
    fs.writeFileSync(path.join(h.home, 'secret'), 'secret')
    fs.symlinkSync(path.join(h.home, 'secret'), path.join(widget, 'assets', 'leak'))
    widgetRegistry.setManifests([
      {
        apiVersion: 1,
        id: 'demo',
        name: 'Demo',
        author: 'you',
        type: 'rich',
        icon: 'i-lucide-box',
        trigger: {}
      } as WidgetManifest
    ])
  })

  afterAll(() => fs.rmSync(h.home, { recursive: true, force: true }))

  it('serves assets with a CSP and nosniff', () => {
    const res = serveWidgetRequest('kleron-widget://demo/assets/app.js')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('injects the served colour mode into the SDK', async () => {
    const res = serveWidgetRequest('kleron-widget://demo/__kleron.js')
    expect(await res.text()).toContain('setColorMode("dark")')
  })

  it('answers a malformed percent escape with 400 instead of throwing', () => {
    const res = serveWidgetRequest('kleron-widget://demo/%E0%A4%A')
    expect(res.status).toBe(400)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('refuses an asset that is a symlink out of the widget folder', async () => {
    const res = serveWidgetRequest('kleron-widget://demo/assets/leak')
    expect(res.status).toBe(400)
    expect(await res.text()).not.toContain('secret')
  })

  it('404s an unknown widget', () => {
    expect(serveWidgetRequest('kleron-widget://nope/').status).toBe(404)
  })
})
