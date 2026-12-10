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
    get: vi.fn()
  },
  spaces: [] as (string | undefined)[],
  secretsReady: vi.fn(async () => undefined),
  usage: {
    get: vi.fn(),
    getAll: vi.fn()
  }
}))
vi.mock('../../projectModel/registry', () => ({
  projectModelFor: (spaceId?: string) => {
    m.spaces.push(spaceId)
    return { service: m.service, spaceId: spaceId ?? 's1', root: '/project' }
  }
}))
vi.mock('../../secretsHost', () => ({
  secretsReady: () => m.secretsReady()
}))
vi.mock('../../usage/providerUsageHost', () => ({
  getProviderUsageService: () => m.usage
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
import { hashWidgetFolder } from '../widgetHash'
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

const CARD = 'kleron.card'
const DOC = 'kleron.doc'

function v2(id: string, permissions: Record<string, unknown>): WidgetManifest {
  return { ...manifest(id), apiVersion: 2, permissions } as WidgetManifest
}

describe('v2 model calls', () => {
  beforeAll(() => {
    widgetRegistry.setManifests([
      v2('board', { 'model.read': [CARD] }),
      v2('viewer', { 'model.read': [CARD, DOC], contextCards: false }),
      v2('plain', {}),
      manifest('legacy')
    ])
  })
  afterAll(() => widgetRegistry.setManifests([]))

  beforeEach(() => {
    vi.clearAllMocks()
    m.spaces.length = 0
    m.service.state.mockResolvedValue({
      types: [
        { id: CARD, label: 'Kanban cards' },
        { id: DOC, label: 'Wiki docs' }
      ]
    })
    m.service.query.mockResolvedValue({ records: [], nextCursor: null, total: 0 })
    m.service.get.mockImplementation(async (ref: { typeId: string; recordId: string }) => ({
      ref,
      title: 'Ship it',
      data: { title: 'Ship it' }
    }))
  })

  const call = (
    widgetId: string,
    name: string,
    args?: Record<string, unknown>,
    spaceId?: string
  ): Promise<WidgetCallResult> => handleWidgetCall({ widgetId, name, args, spaceId })

  it('lists only the granted types', async () => {
    const r = await call('board', 'model.types')
    expect(r.ok && (r.data as { types: { id: string }[] }).types.map((t) => t.id)).toEqual([CARD])
  })

  it('queries a granted type, scoped to the space the renderer named', async () => {
    const r = await call('board', 'model.query', { query: { typeId: CARD, limit: 5 } }, 's2')
    expect(r.ok).toBe(true)
    expect(m.service.query).toHaveBeenCalledWith({ typeId: CARD, limit: 5 }, 's2')
  })

  it('denies a query, get or subscribe on a type the manifest does not list', async () => {
    const denied = { ok: false, error: 'denied' }
    expect(await call('board', 'model.query', { query: { typeId: DOC } })).toEqual(denied)
    expect(await call('board', 'model.get', { ref: { typeId: DOC, recordId: 'a' } })).toEqual(
      denied
    )
    expect(await call('board', 'model.subscribe', { typeId: DOC })).toEqual(denied)
    expect(m.service.query).not.toHaveBeenCalled()
    expect(m.service.get).not.toHaveBeenCalled()
  })

  it('gets a record with the space stamped by main, not the widget', async () => {
    await call('board', 'model.get', { ref: { typeId: CARD, recordId: 'c1', spaceId: 'x' } })
    expect(m.service.get).toHaveBeenCalledWith({ typeId: CARD, recordId: 'c1', spaceId: 's1' })
  })

  it('has no write call', async () => {
    expect(
      await call('board', 'model.write', { ref: { typeId: CARD, recordId: 'c1' }, patch: {} })
    ).toEqual({ ok: false, error: 'denied' })
  })

  it('accepts a subscribe or unsubscribe on a granted type', async () => {
    expect(await call('board', 'model.subscribe', { typeId: CARD })).toEqual({ ok: true })
    expect(await call('board', 'model.unsubscribe', { typeId: CARD })).toEqual({ ok: true })
  })

  it('selects a granted record and returns it with its type label', async () => {
    const r = await call('board', 'select', { ref: { typeId: CARD, recordId: 'c1' } })
    expect(r).toEqual({
      ok: true,
      data: {
        record: {
          ref: { typeId: CARD, recordId: 'c1', spaceId: 's1' },
          title: 'Ship it',
          data: { title: 'Ship it' }
        },
        type: { id: CARD, label: 'Kanban cards' }
      }
    })
  })

  it('denies select without contextCards or without read on the type', async () => {
    const denied = { ok: false, error: 'denied' }
    expect(await call('viewer', 'select', { ref: { typeId: CARD, recordId: 'a' } })).toEqual(denied)
    expect(await call('board', 'select', { ref: { typeId: DOC, recordId: 'a' } })).toEqual(denied)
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
      expect(await call('legacy', name, { query: { typeId: CARD } })).toEqual({
        ok: false,
        error: 'denied'
      })
    }
    expect(m.service.state).not.toHaveBeenCalled()
  })
})

// ── apiVersion 3: usage.read & chat.draft (WS55-2) ───────────────────────────

function v3(id: string, permissions: Record<string, unknown>): WidgetManifest {
  return { ...manifest(id), apiVersion: 3, permissions } as WidgetManifest
}

describe('v3 usage.read & chat.draft capabilities (WS55-2)', () => {
  const claudeSnapshot = {
    brand: 'claude' as const,
    available: true,
    limitsAvailable: true,
    planName: 'Pro',
    windows: [],
    credits: [],
    source: 'oauth-api' as const,
    error: null,
    updatedAt: 1_700_000_000_000,
    statusUrl: null
  }

  beforeAll(() => {
    widgetRegistry.setManifests([
      v3('usage-ok', { 'usage.read': true }),
      v3('draft-ok', { 'chat.draft': true }),
      v3('both-ok', { 'usage.read': true, 'chat.draft': true }),
      v3('no-perms', {}),
      v2('v2-claims-v3', { 'usage.read': true, 'chat.draft': true })
    ])
  })

  afterAll(() => widgetRegistry.setManifests([]))

  beforeEach(() => {
    vi.clearAllMocks()
    m.usage.get.mockResolvedValue(claudeSnapshot)
    m.usage.getAll.mockReturnValue([claudeSnapshot])
  })

  const call = (
    widgetId: string,
    name: string,
    args?: Record<string, unknown>,
    spaceId?: string
  ): Promise<WidgetCallResult> => handleWidgetCall({ widgetId, name, args, spaceId })

  it('usage.get returns the brand snapshot after secretsReady when granted', async () => {
    const r = await call('usage-ok', 'usage.get', { brand: 'claude' })
    expect(m.secretsReady).toHaveBeenCalledTimes(1)
    expect(m.usage.get).toHaveBeenCalledWith('claude')
    expect(r).toEqual({ ok: true, data: claudeSnapshot })
  })

  it('usage.getAll returns snapshots keyed by brand when granted', async () => {
    const r = await call('usage-ok', 'usage.getAll')
    expect(m.secretsReady).toHaveBeenCalledTimes(1)
    expect(m.usage.getAll).toHaveBeenCalledTimes(1)
    expect(r).toEqual({ ok: true, data: { claude: claudeSnapshot } })
  })

  it('usage.get rejects an invalid brand without calling the service', async () => {
    expect(await call('usage-ok', 'usage.get', { brand: 'not-a-brand' })).toEqual({
      ok: false,
      error: 'invalid brand'
    })
    expect(await call('usage-ok', 'usage.get', {})).toEqual({
      ok: false,
      error: 'invalid brand'
    })
    expect(m.usage.get).not.toHaveBeenCalled()
  })

  it('denies usage calls without usage.read or below apiVersion 3', async () => {
    const denied = { ok: false, error: 'denied' }
    expect(await call('no-perms', 'usage.get', { brand: 'claude' })).toEqual(denied)
    expect(await call('no-perms', 'usage.getAll')).toEqual(denied)
    expect(await call('v2-claims-v3', 'usage.get', { brand: 'claude' })).toEqual(denied)
    expect(await call('v2-claims-v3', 'usage.getAll')).toEqual(denied)
    expect(m.usage.get).not.toHaveBeenCalled()
    expect(m.usage.getAll).not.toHaveBeenCalled()
  })

  it('chat.draft validates prompt + contextCards and returns normalized payload', async () => {
    const r = await call(
      'draft-ok',
      'chat.draft',
      {
        prompt: 'Review this usage spike',
        contextCards: [
          {
            title: 'Usage',
            summary: '90% used',
            content: 'Session window at 90%',
            metadata: { source: 'meter' }
          }
        ]
      },
      's2'
    )
    expect(r).toEqual({
      ok: true,
      data: {
        prompt: 'Review this usage spike',
        contextCards: [
          {
            title: 'Usage',
            summary: '90% used',
            content: 'Session window at 90%',
            metadata: { source: 'meter' }
          }
        ],
        spaceId: 's2'
      }
    })
  })

  it('chat.draft accepts prompt without contextCards', async () => {
    const r = await call('draft-ok', 'chat.draft', { prompt: 'Hello' })
    expect(r).toEqual({
      ok: true,
      data: { prompt: 'Hello', contextCards: [], spaceId: 's1' }
    })
  })

  it('chat.draft rejects invalid prompt or malformed contextCards', async () => {
    expect(await call('draft-ok', 'chat.draft', { prompt: 42 })).toEqual({
      ok: false,
      error: 'invalid payload'
    })
    expect(await call('draft-ok', 'chat.draft', { prompt: 'ok', contextCards: 'bad' })).toEqual({
      ok: false,
      error: 'invalid contextCards'
    })
    expect(
      await call('draft-ok', 'chat.draft', {
        prompt: 'ok',
        contextCards: [{ title: 't', summary: 's' }]
      })
    ).toEqual({ ok: false, error: 'invalid contextCards' })
    expect(
      await call('draft-ok', 'chat.draft', {
        prompt: 'ok',
        contextCards: [{ title: 't', summary: 's', content: 'c', metadata: 'not-obj' }]
      })
    ).toEqual({ ok: false, error: 'invalid contextCards' })
  })

  it('denies chat.draft without chat.draft permission or below apiVersion 3', async () => {
    const denied = { ok: false, error: 'denied' }
    expect(await call('no-perms', 'chat.draft', { prompt: 'hi' })).toEqual(denied)
    expect(await call('usage-ok', 'chat.draft', { prompt: 'hi' })).toEqual(denied)
    expect(await call('v2-claims-v3', 'chat.draft', { prompt: 'hi' })).toEqual(denied)
  })

  it('revokes a tampered project-local v3 widget and denies usage & chat.draft', async () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-v3-proj-')))
    try {
      fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>ok</h1>')
      const hashed = hashWidgetFolder(tmp)
      expect(hashed.ok).toBe(true)
      const trustedHash = hashed.ok ? hashed.hash : ''
      const projManifest = v3('proj-v3--deadbeef', { 'usage.read': true, 'chat.draft': true })
      widgetRegistry.setManifests(
        [],
        [{ manifest: projManifest, spaceId: 's-proj', dir: tmp, trustedHash }]
      )

      // While unmodified, project widget uses its own spaceId for chat.draft.
      const okDraft = await call('proj-v3--deadbeef', 'chat.draft', { prompt: 'hi' }, 'other')
      expect(okDraft).toEqual({
        ok: true,
        data: { prompt: 'hi', contextCards: [], spaceId: 's-proj' }
      })

      // Tamper with the folder and advance past TrustedFolder's 1s check TTL.
      fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>tampered</h1>')
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        expect(await call('proj-v3--deadbeef', 'usage.get', { brand: 'claude' })).toEqual({
          ok: false,
          error: 'denied'
        })
        expect(await call('proj-v3--deadbeef', 'usage.getAll')).toEqual({
          ok: false,
          error: 'denied'
        })
        expect(await call('proj-v3--deadbeef', 'chat.draft', { prompt: 'hi' })).toEqual({
          ok: false,
          error: 'denied'
        })
        expect(m.usage.get).not.toHaveBeenCalled()
        expect(m.usage.getAll).not.toHaveBeenCalled()
      } finally {
        nowSpy.mockRestore()
        warn.mockRestore()
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
