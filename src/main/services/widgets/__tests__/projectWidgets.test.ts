import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// Project-local widgets (WS3-20, spec W4): discovery in a live space's
// `.kleron/widgets/`, trust pinned to a content hash, symlink confinement.
// `home` doubles as userData (trust and approvals land there) and holds the
// fake project.
const h = vi.hoisted(() => ({
  home: '',
  spaces: [] as { id: string; kind: string; pmRoot: string | null; visible: boolean }[]
}))
vi.mock('electron', () => ({
  app: { getPath: () => h.home },
  shell: { openExternal: vi.fn(), openPath: vi.fn(), showItemInFolder: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
  protocol: {}
}))
vi.mock('../../../window/rendererUrl', () => ({ devRendererUrl: () => null }))
vi.mock('../../../ipc/typedIpc', () => ({ handleIpc: vi.fn() }))
vi.mock('../../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../../windowBroadcast', () => ({ broadcast: vi.fn(), onBroadcast: vi.fn() }))
const m = vi.hoisted(() => ({ spaces: [] as (string | undefined)[] }))
vi.mock('../../projectModel/registry', () => ({
  projectModelFor: (spaceId?: string) => {
    m.spaces.push(spaceId)
    return {
      service: { state: vi.fn(async () => ({ declared: true, types: [] })) },
      spaceId: spaceId ?? 'visible',
      root: '/x'
    }
  }
}))
vi.mock('../../projectState', () => ({
  listLiveSpaces: () => h.spaces,
  getPmRoot: () => null,
  getVisibleSpaceId: () => 'visible',
  getSpaceWorkspace: () => ({ name: 'Untitled Workspace', folders: [] })
}))
vi.mock('../../../kleron-tools/spaces', () => ({
  listSpaceEntries: () => [{ id: 'shop', name: 'Shop' }]
}))

import { approveWidget, scanWidgets, spaceWidgetKey } from '../../../ipc/widgetHandlers'
import { widgetRegistry } from '../WidgetRegistryService'
import { serveWidgetRequest } from '../widgetProtocol'
import { handleWidgetCall } from '../widgetCapabilities'
import { hashWidgetFolder } from '../widgetHash'
import { widgetPermissionList } from '../../../../shared/widgetPolicy'
import type { WidgetDiscoveryResult } from '../../../../shared/widgets'

const ID = `board--${spaceWidgetKey('shop')}`

function writeWidget(dir: string, id: string, permissions: Record<string, unknown> = {}): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      apiVersion: 2,
      id,
      name: 'Board',
      version: '1.0.0',
      author: 'repo',
      type: 'rich',
      icon: 'i-tabler-box',
      trigger: {},
      permissions
    })
  )
  fs.writeFileSync(path.join(dir, 'index.js'), 'kleron.ready()')
}

// What the trust prompt shows and sends back: the grants and the folder hash.
function trust(
  result: WidgetDiscoveryResult,
  hash = result.project?.hash
): WidgetDiscoveryResult[] {
  return approveWidget(ID, widgetPermissionList(result.manifest?.permissions), hash)
}

function find(results: WidgetDiscoveryResult[], id: string): WidgetDiscoveryResult {
  const r = results.find((x) => x.id === id)
  if (!r) throw new Error(`no result for ${id}`)
  return r
}

describe('project-local widgets', () => {
  let project: string
  let widget: string

  beforeEach(() => {
    h.home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-projwidgets-')))
    project = path.join(h.home, 'shop')
    widget = path.join(project, '.kleron', 'widgets', 'board')
    writeWidget(widget, 'board', { 'settings.read': true })
    h.spaces = [{ id: 'shop', kind: 'project', pmRoot: project, visible: true }]
    m.spaces = []
  })

  afterEach(() => {
    vi.useRealTimers()
    widgetRegistry.setManifests([])
    fs.rmSync(h.home, { recursive: true, force: true })
  })

  it('never loads an untrusted widget', async () => {
    const result = find(scanWidgets(), ID)
    expect(result.ok).toBe(true)
    expect(result.approval?.state).toBe('new')
    expect(result.project).toMatchObject({ spaceId: 'shop', spaceName: 'Shop', folder: 'board' })
    expect(widgetRegistry.has(ID)).toBe(false)
    expect(serveWidgetRequest(`kleron-widget://${ID}/`).status).toBe(404)
    expect(
      await handleWidgetCall({ widgetId: ID, name: 'settings.get', args: { key: 'x' } })
    ).toEqual({ ok: false, error: 'denied' })
  })

  it('loads once trusted with the hash the prompt showed, and refuses a stale hash', () => {
    const first = find(scanWidgets(), ID)
    fs.writeFileSync(path.join(widget, 'index.js'), 'evil()')
    expect(() => trust(find(scanWidgets(), ID), first.project?.hash)).toThrow(/changed/)
    expect(widgetRegistry.has(ID)).toBe(false)

    const fresh = find(scanWidgets(), ID)
    const results = trust(fresh)
    expect(find(results, ID).approval?.state).toBe('approved')
    expect(widgetRegistry.has(ID)).toBe(true)
    expect(serveWidgetRequest(`kleron-widget://${ID}/index.js`).status).toBe(200)
  })

  it('revokes trust when a file in the widget changes, and asks again with the diff', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const fresh = find(scanWidgets(), ID)
    trust(fresh)
    expect(serveWidgetRequest(`kleron-widget://${ID}/`).status).toBe(200)

    writeWidget(widget, 'board', { 'settings.read': true, 'fs.widget': true })
    vi.setSystemTime(Date.now() + 5_000)
    const revoked = vi.fn()
    widgetRegistry.onRevoked(revoked)

    expect(serveWidgetRequest(`kleron-widget://${ID}/`).status).toBe(403)
    expect(revoked).toHaveBeenCalledWith(ID)
    expect(widgetRegistry.has(ID)).toBe(false)
    expect(
      await handleWidgetCall({ widgetId: ID, name: 'settings.get', args: { key: 'x' } })
    ).toEqual({ ok: false, error: 'denied' })

    const again = find(scanWidgets(), ID)
    expect(again.approval).toEqual({
      state: 'changed',
      diff: {
        added: ['fs.widget'],
        removed: [],
        unchanged: widgetPermissionList({ 'settings.read': true })
      }
    })
    widgetRegistry.onRevoked(null)
  })

  it('refuses a widget folder symlinked out of .kleron/widgets', () => {
    const outside = path.join(h.home, 'elsewhere')
    writeWidget(outside, 'evil')
    fs.symlinkSync(outside, path.join(project, '.kleron', 'widgets', 'evil'), 'junction')
    const result = find(scanWidgets(), `evil--${spaceWidgetKey('shop')}`)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/symlink/)
  })

  it('refuses a widget with a file symlinked out of its folder', (ctx) => {
    fs.writeFileSync(path.join(h.home, 'secret'), 'secret')
    try {
      fs.symlinkSync(path.join(h.home, 'secret'), path.join(widget, 'leak.txt'), 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    const result = find(scanWidgets(), ID)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/outside the widget folder/)
    expect(hashWidgetFolder(widget).ok).toBe(false)
  })

  it('namespaces a project widget that shares a global widget id', () => {
    writeWidget(path.join(h.home, '.kleron', 'widgets', 'board'), 'board')
    const results = scanWidgets()
    expect(find(results, 'board').project).toBeUndefined()
    expect(find(results, ID).project?.folder).toBe('board')
  })

  it('keeps a global widget from taking a project widget id', () => {
    writeWidget(path.join(h.home, '.kleron', 'widgets', ID), ID)
    const result = scanWidgets().find((r) => !r.project && r.id === ID)
    expect(result?.ok).toBe(false)
    expect(result?.error).toMatch(/reserved for project widgets/)
  })

  it("scopes a trusted widget's calls to its own space", async () => {
    writeWidget(widget, 'board', { 'model.read': ['kleron.card'] })
    const fresh = find(scanWidgets(), ID)
    trust(fresh)
    await handleWidgetCall({ widgetId: ID, name: 'model.types', spaceId: 'other' })
    expect(m.spaces).toEqual(['shop'])
  })

  it('drops the widgets of a space that closed', () => {
    const fresh = find(scanWidgets(), ID)
    trust(fresh)
    h.spaces = []
    expect(scanWidgets().some((r) => r.id === ID)).toBe(false)
    expect(widgetRegistry.has(ID)).toBe(false)
  })

  it('hashes companion backend scripts and revokes trust when a backend file changes', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const backendDir = path.join(widget, 'backend')
    fs.mkdirSync(backendDir, { recursive: true })
    fs.writeFileSync(path.join(backendDir, 'server.js'), 'console.log("v1")')
    fs.writeFileSync(
      path.join(widget, 'manifest.json'),
      JSON.stringify({
        apiVersion: 3,
        id: 'board',
        name: 'Board',
        author: 'repo',
        type: 'rich',
        icon: 'i-tabler-box',
        trigger: {},
        backend: { entry: 'backend/server.js', runtime: 'node' },
        permissions: { 'backend.process': true }
      })
    )

    const fresh = find(scanWidgets(), ID)
    expect(fresh.ok).toBe(true)
    const grants = widgetPermissionList(fresh.manifest?.permissions, fresh.manifest?.backend)
    approveWidget(ID, grants, fresh.project?.hash)
    expect(widgetRegistry.has(ID)).toBe(true)
    expect(widgetRegistry.verify(ID)).toBe(true)

    // Modify the backend script on disk — folder hash must mismatch and revoke trust
    fs.writeFileSync(path.join(backendDir, 'server.js'), 'console.log("pwned")')
    vi.setSystemTime(Date.now() + 5_000)
    const revoked = vi.fn()
    widgetRegistry.onRevoked(revoked)

    expect(widgetRegistry.verify(ID)).toBe(false)
    expect(revoked).toHaveBeenCalledWith(ID)
    expect(widgetRegistry.has(ID)).toBe(false)
    expect(find(scanWidgets(), ID).approval?.state).toBe('changed')
    widgetRegistry.onRevoked(null)
  })
})
