import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// The dispatcher imports electron and the settings service; stub what it
// touches. `home` is the fake home the widgets root resolves under.
const h = vi.hoisted(() => ({ home: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => h.home },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('../../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../../../ipc/typedIpc', () => ({ handleIpc: vi.fn() }))

// The project model a v2 widget reaches: one fake service in space `s1`.
const m = vi.hoisted(() => ({
  service: {
    state: vi.fn(),
    query: vi.fn(),
    get: vi.fn(),
    write: vi.fn(),
    subscribe: vi.fn(async () => undefined),
    unsubscribe: vi.fn()
  },
  spaces: [] as (string | undefined)[]
}))
vi.mock('../../projectModel/registry', () => ({
  projectModelFor: (spaceId?: string) => {
    m.spaces.push(spaceId)
    return { service: m.service, spaceId: spaceId ?? 's1', root: '/project' }
  }
}))
vi.mock('../../projectState', () => ({
  getVisibleSpaceId: () => 's1',
  getSpaceWorkspace: (id: string) =>
    id === 's1' || id === 's2' ? { name: 'Untitled Workspace', folders: [] } : null
}))
vi.mock('../../../kleron-tools/spaces', () => ({
  listSpaceEntries: () => [{ id: 's1', name: 'Shop', location: { type: 'local', path: '/p' } }]
}))

import { handleWidgetCall, MAX_LIST_ENTRIES } from '../widgetCapabilities'
import { widgetRegistry } from '../WidgetRegistryService'
import type { WidgetCallResult, WidgetManifest } from '../../../../shared/widgets'

function manifest(id: string): WidgetManifest {
  return {
    apiVersion: 1,
    id,
    name: id,
    author: 'you',
    type: 'rich',
    icon: 'i-lucide-box',
    trigger: {},
    permissions: { 'fs.widget': true }
  } as WidgetManifest
}

describe('fs.list', () => {
  beforeAll(() => {
    h.home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-caps-')))
    const root = path.join(h.home, '.kleron', 'widgets')
    const many = path.join(root, 'many', 'data')
    fs.mkdirSync(many, { recursive: true })
    for (let i = 0; i < MAX_LIST_ENTRIES + 5; i++) fs.writeFileSync(path.join(many, `f${i}`), '')
    const few = path.join(root, 'few', 'data')
    fs.mkdirSync(path.join(few, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(few, 'a.json'), '{}')
    fs.mkdirSync(path.join(root, 'empty'), { recursive: true })
    widgetRegistry.setManifests([manifest('many'), manifest('few'), manifest('empty')])
  })

  afterAll(() => {
    widgetRegistry.setManifests([])
    fs.rmSync(h.home, { recursive: true, force: true })
  })

  it('caps a large directory and flags the result truncated', async () => {
    const r = await handleWidgetCall({ widgetId: 'many', name: 'fs.list', args: {} })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect((r.data as unknown[]).length).toBe(MAX_LIST_ENTRIES)
    expect(r.truncated).toBe(true)
  })

  it('returns a small directory whole, without the flag', async () => {
    const r = await handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: '.' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const entries = (r.data as { name: string; dir: boolean }[]).sort((a, b) =>
      a.name.localeCompare(b.name)
    )
    expect(entries).toEqual([
      { name: 'a.json', dir: false },
      { name: 'sub', dir: true }
    ])
    expect(r.truncated).toBeUndefined()
  })

  it('lists nothing when the widget has no data folder yet', async () => {
    expect(await handleWidgetCall({ widgetId: 'empty', name: 'fs.list' })).toEqual({
      ok: true,
      data: []
    })
  })

  it('reports a missing subfolder as not found', async () => {
    const r = await handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: 'nope' } })
    expect(r).toEqual({ ok: false, error: 'not found' })
  })

  it('denies a path that leaves the data jail', async () => {
    const r = await handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: '../..' } })
    expect(r).toEqual({ ok: false, error: 'denied' })
  })
})

// ── apiVersion 2: model access (W2) ──────────────────────────────────────────

const type = (id: string): { id: string; label: string } => ({
  id,
  label: id[0].toUpperCase() + id.slice(1)
})

function v2(id: string, permissions: Record<string, unknown>): WidgetManifest {
  return { ...manifest(id), apiVersion: 2, permissions } as WidgetManifest
}

describe('v2 model calls', () => {
  // A sender stand-in: subscriptions are tied to it and released on 'destroyed'.
  const sender = { id: 7, once: vi.fn() } as unknown as Electron.WebContents

  beforeAll(() => {
    widgetRegistry.setManifests([
      v2('shop', { 'model.read': ['product', 'category'], 'model.write': ['product'] }),
      v2('viewer', { 'model.read': ['product'], contextCards: false }),
      v2('plain', {}),
      manifest('legacy')
    ])
  })
  afterAll(() => widgetRegistry.setManifests([]))

  beforeEach(() => {
    vi.clearAllMocks()
    m.spaces.length = 0
    m.service.state.mockResolvedValue({
      declared: true,
      types: [type('product'), type('category'), type('order')],
      diagnostics: []
    })
    m.service.query.mockResolvedValue({ records: [], nextCursor: null })
    m.service.get.mockImplementation(async (ref: { typeId: string; recordId: string }) => ({
      ref,
      title: 'Lamp',
      data: { name: 'Lamp' }
    }))
    m.service.write.mockResolvedValue({ ok: true, written: true, record: {} })
  })

  const call = (
    widgetId: string,
    name: string,
    args?: Record<string, unknown>,
    spaceId?: string
  ): Promise<WidgetCallResult> => handleWidgetCall({ widgetId, name, args, spaceId }, sender)

  it('lists only the granted types', async () => {
    const r = await call('shop', 'model.types')
    expect(r.ok && (r.data as { types: { id: string }[] }).types.map((t) => t.id)).toEqual([
      'product',
      'category'
    ])
  })

  it('queries a granted type, scoped to the space the renderer named', async () => {
    const r = await call('shop', 'model.query', { query: { typeId: 'product', limit: 5 } }, 's2')
    expect(r.ok).toBe(true)
    expect(m.service.query).toHaveBeenCalledWith({ typeId: 'product', limit: 5 }, 's2')
  })

  it('denies a query, get or subscribe on a type the manifest does not list', async () => {
    expect(await call('shop', 'model.query', { query: { typeId: 'order' } })).toEqual({
      ok: false,
      error: 'denied'
    })
    expect(await call('shop', 'model.get', { ref: { typeId: 'order', recordId: '1' } })).toEqual({
      ok: false,
      error: 'denied'
    })
    expect(await call('shop', 'model.subscribe', { typeId: 'order' })).toEqual({
      ok: false,
      error: 'denied'
    })
    expect(m.service.query).not.toHaveBeenCalled()
    expect(m.service.get).not.toHaveBeenCalled()
    expect(m.service.subscribe).not.toHaveBeenCalled()
  })

  it('gets a record with the space stamped by main, not the widget', async () => {
    await call('shop', 'model.get', { ref: { typeId: 'product', recordId: 'lamp', spaceId: 'x' } })
    expect(m.service.get).toHaveBeenCalledWith({
      typeId: 'product',
      recordId: 'lamp',
      spaceId: 's1'
    })
  })

  it('writes only a type listed in model.write', async () => {
    const ok = await call('shop', 'model.write', {
      ref: { typeId: 'product', recordId: 'lamp' },
      patch: { price: 3 },
      unset: ['note', 4],
      create: true
    })
    expect(ok).toEqual({ ok: true, data: { ok: true, written: true, record: {} } })
    expect(m.service.write).toHaveBeenCalledWith({
      ref: { typeId: 'product', recordId: 'lamp', spaceId: 's1' },
      patch: { price: 3 },
      unset: ['note'],
      create: true
    })
    // Readable is not writable.
    expect(
      await call('shop', 'model.write', { ref: { typeId: 'category', recordId: 'a' }, patch: {} })
    ).toEqual({ ok: false, error: 'denied' })
    expect(
      await call('viewer', 'model.write', { ref: { typeId: 'product', recordId: 'a' }, patch: {} })
    ).toEqual({ ok: false, error: 'denied' })
    expect(m.service.write).toHaveBeenCalledTimes(1)
  })

  it('passes a rejected write back with its schema issues', async () => {
    const rejected = { ok: false, error: 'invalid', issues: [{ path: 'price', message: 'bad' }] }
    m.service.write.mockResolvedValue(rejected)
    const r = await call('shop', 'model.write', {
      ref: { typeId: 'product', recordId: 'lamp' },
      patch: { price: -1 }
    })
    expect(r).toEqual({ ok: true, data: rejected })
  })

  it('subscribes and unsubscribes a granted type on behalf of the window', async () => {
    expect(await call('shop', 'model.subscribe', { typeId: 'product' })).toEqual({ ok: true })
    expect(m.service.subscribe).toHaveBeenCalledWith('product')
    expect(await call('shop', 'model.unsubscribe', { typeId: 'product' })).toEqual({ ok: true })
    expect(m.service.unsubscribe).toHaveBeenCalledWith('product')
    // A second unsubscribe has nothing left to release.
    await call('shop', 'model.unsubscribe', { typeId: 'product' })
    expect(m.service.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('selects a granted record and returns it with its type label', async () => {
    const r = await call('shop', 'select', { ref: { typeId: 'product', recordId: 'lamp' } })
    expect(r).toEqual({
      ok: true,
      data: {
        record: {
          ref: { typeId: 'product', recordId: 'lamp', spaceId: 's1' },
          title: 'Lamp',
          data: { name: 'Lamp' }
        },
        type: { id: 'product', label: 'Product' }
      }
    })
  })

  it('denies select without contextCards or without read on the type', async () => {
    expect(await call('viewer', 'select', { ref: { typeId: 'product', recordId: 'a' } })).toEqual({
      ok: false,
      error: 'denied'
    })
    expect(await call('shop', 'select', { ref: { typeId: 'order', recordId: 'a' } })).toEqual({
      ok: false,
      error: 'denied'
    })
  })

  it('gives a v2 widget its space as { id, name } and nothing more', async () => {
    expect(await call('plain', 'space')).toEqual({ ok: true, data: { id: 's1', name: 'Shop' } })
    // Not in the registry: the workspace's own name, still no path.
    expect(await call('plain', 'space', {}, 's2')).toEqual({
      ok: true,
      data: { id: 's2', name: 'Untitled Workspace' }
    })
  })

  it('grants a v2 widget with no model permissions no model call', async () => {
    expect(await call('plain', 'model.types')).toEqual({ ok: false, error: 'denied' })
  })

  it('grants a v1 widget none of the v2 calls', async () => {
    for (const name of ['model.types', 'model.query', 'model.get', 'select', 'space']) {
      expect(await call('legacy', name, { query: { typeId: 'product' } })).toEqual({
        ok: false,
        error: 'denied'
      })
    }
    expect(m.service.state).not.toHaveBeenCalled()
  })
})
