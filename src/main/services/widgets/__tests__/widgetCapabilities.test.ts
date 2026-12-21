import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// The dispatcher imports electron and the settings service; stub what it
// touches. `home` is the fake home the widgets root resolves under.
const h = vi.hoisted(() => ({
  home: '',
  settings: {} as Record<string, unknown>,
  settingsListeners: new Set<(next: Record<string, unknown>) => void>()
}))
vi.mock('electron', () => ({
  app: { getPath: () => h.home },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('../../SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    onChange: (cb: (next: Record<string, unknown>) => void) => {
      h.settingsListeners.add(cb)
      return () => h.settingsListeners.delete(cb)
    }
  }
}))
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
  },
  broadcast: vi.fn(),
  resolveDelegateModel: vi.fn(),
  delegateRunner: vi.fn(),
  backendCall: vi.fn(),
  backendStatus: vi.fn()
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
vi.mock('../../windowBroadcast', () => ({
  broadcast: (...args: unknown[]) => m.broadcast(...args)
}))
vi.mock('../../projectState', () => ({
  getVisibleSpaceId: () => 's1',
  getPmRoot: () => '/spaces/s1',
  getSpacePmRoot: (id: string) => (id ? `/spaces/${id}` : null),
  getSpaceWorkspace: (id: string) =>
    id === 's1' || id === 's2' ? { name: 'Untitled Workspace', folders: [] } : null
}))
vi.mock('../../../kleron-tools/spaces', () => ({
  listSpaceEntries: () => [{ id: 's1', name: 'Shop', location: { type: 'local', path: '/p' } }]
}))
vi.mock('../../delegate', async () => {
  const { DelegateJobService } = await import('../../delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService((opts) => m.delegateRunner(opts)),
    resolveDelegateModel: (opts: unknown) => m.resolveDelegateModel(opts)
  }
})
vi.mock('../WidgetBackendManager', () => ({
  widgetBackendManager: {
    call: (...args: unknown[]) => m.backendCall(...args),
    status: (...args: unknown[]) => m.backendStatus(...args),
    install: vi.fn(),
    stop: vi.fn(),
    stopAll: vi.fn(),
    stopForSpace: vi.fn(),
    sync: vi.fn()
  }
}))

import {
  cancelWidgetDelegateJobs,
  handleWidgetCall,
  MAX_LIST_ENTRIES,
  MAX_WIDGET_DELEGATE_TIMEOUT_SECONDS,
  registerWidgetCapabilityHandlers,
  resetWidgetDelegateQuotas,
  WIDGET_DELEGATE_MAX_CONCURRENT,
  WIDGET_DELEGATE_RATE_LIMIT,
  WIDGET_DELEGATE_RATE_WINDOW_MS
} from '../widgetCapabilities'
import { delegateJobService } from '../../delegate'
import { widgetRegistry } from '../WidgetRegistryService'
import { hashWidgetFolder } from '../widgetHash'
import type {
  WidgetCallResult,
  WidgetDelegateResult,
  WidgetDelegateStatus,
  WidgetManifest
} from '../../../../shared/widgets'

function manifest(id: string): WidgetManifest {
  return {
    apiVersion: 1,
    id,
    name: id,
    author: 'you',
    type: 'rich',
    icon: 'i-tabler-box',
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

// ── apiVersion 3: bounded read-only delegate.run (WS55-3) ────────────────────

interface DeferredRun {
  opts: Record<string, unknown>
  resolve: (text?: string) => void
  reject: (error: string) => void
}

function makeDeferredRunner(): {
  pending: DeferredRun[]
  fn: (opts: Record<string, unknown>) => Promise<{
    success: boolean
    text: string
    model: string
    durationMs: number
    error?: string
  }>
} {
  const pending: DeferredRun[] = []
  return {
    pending,
    fn: (opts) =>
      new Promise((resolve) => {
        const signal = opts.signal as AbortSignal | undefined
        const finish = (res: {
          success: boolean
          text: string
          model: string
          durationMs: number
          error?: string
        }): void => resolve(res)
        signal?.addEventListener('abort', () =>
          finish({
            success: false,
            text: '',
            model: String(opts.id),
            durationMs: 5,
            error: 'Delegate was cancelled.'
          })
        )
        pending.push({
          opts,
          resolve: (text = 'summary') =>
            finish({ success: true, text, model: String(opts.id), durationMs: 12 }),
          reject: (error) =>
            finish({ success: false, text: '', model: String(opts.id), durationMs: 12, error })
        })
      })
  }
}

describe('v3 delegate.run capability (WS55-3)', () => {
  const call = (
    widgetId: string,
    name: string,
    args?: Record<string, unknown>,
    spaceId?: string
  ): Promise<WidgetCallResult> => handleWidgetCall({ widgetId, name, args, spaceId })

  beforeAll(() => {
    registerWidgetCapabilityHandlers()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    resetWidgetDelegateQuotas()
    h.settings = { 'widgets.delegateMaxTier': 'standard', 'widgets.enabled': {} }
    for (const listener of h.settingsListeners) listener(h.settings)
    widgetRegistry.setManifests([
      v3('del-std', { 'delegate.run': { maxTier: 'standard', readOnly: true } }),
      v3('del-cheap', { 'delegate.run': { maxTier: 'cheap' } }),
      v3('del-default', { 'delegate.run': {} }),
      v3('del-other', { 'delegate.run': { maxTier: 'cheap' } }),
      v3('no-del', {}),
      v2('v2-del', { 'delegate.run': { maxTier: 'cheap' } })
    ])
    m.resolveDelegateModel.mockResolvedValue({
      id: 'openrouter:cheap/model',
      source: 'router'
    })
    m.delegateRunner.mockResolvedValue({
      success: true,
      text: 'ok',
      model: 'openrouter:cheap/model',
      durationMs: 10,
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.001
    })
  })

  afterAll(() => {
    widgetRegistry.setManifests([])
    resetWidgetDelegateQuotas()
  })

  it('denies delegate calls without delegate.run permission or below apiVersion 3', async () => {
    const denied = { ok: false, error: 'denied' }
    for (const widgetId of ['no-del', 'v2-del']) {
      expect(await call(widgetId, 'delegate.run', { prompt: 'hi' })).toEqual(denied)
      expect(await call(widgetId, 'delegate.await', { jobId: 'dlg-1' })).toEqual(denied)
      expect(await call(widgetId, 'delegate.status')).toEqual(denied)
      expect(await call(widgetId, 'delegate.cancel', { jobId: 'dlg-1' })).toEqual(denied)
    }
    expect(m.resolveDelegateModel).not.toHaveBeenCalled()
  })

  it('clamps maxTier against both manifest grant and widgets.delegateMaxTier, never allowing strong', async () => {
    // Manifest cap (cheap) beats request (standard) & global (standard).
    const r1 = await call('del-cheap', 'delegate.run', { prompt: 'p1', maxTier: 'standard' })
    expect(r1.ok).toBe(true)
    expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hints: { maxTier: 'cheap' } })
    )

    // Omitted manifest maxTier defaults to cheap.
    const r2 = await call('del-default', 'delegate.run', { prompt: 'p2', maxTier: 'standard' })
    expect(r2.ok).toBe(true)
    expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hints: { maxTier: 'cheap' } })
    )

    // Global widgets.delegateMaxTier (local) beats manifest (standard) & request (standard).
    h.settings['widgets.delegateMaxTier'] = 'local'
    const r3 = await call('del-std', 'delegate.run', { prompt: 'p3', maxTier: 'standard' })
    expect(r3.ok).toBe(true)
    expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hints: { maxTier: 'local' } })
    )

    // 'strong' is clamped down to the ceiling, never reaching resolveDelegateModel.
    h.settings['widgets.delegateMaxTier'] = 'standard'
    const r4 = await call('del-std', 'delegate.run', { prompt: 'p4', maxTier: 'strong' })
    expect(r4.ok).toBe(true)
    expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hints: { maxTier: 'standard' } })
    )

    // Escalation above clamped tier is dropped.
    m.resolveDelegateModel.mockResolvedValueOnce({
      id: 'ollama:small',
      source: 'router',
      route: { tier: 'cheap', model: 'ollama:small', source: 'router', reasons: [] },
      escalation: { model: 'claude:opus', tier: 'strong' }
    })
    const r5 = await call('del-std', 'delegate.run', { prompt: 'p5', maxTier: 'cheap' })
    expect(r5.ok).toBe(true)
    expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hints: { maxTier: 'cheap' } })
    )
  })

  it('enforces strictly read-only execution: strips write/shell and clamps timeoutSeconds', async () => {
    // codegen is not in the read-only taskClass allowlist.
    expect(
      await call('del-std', 'delegate.run', { prompt: 'write file', taskClass: 'codegen' })
    ).toEqual({ ok: false, error: 'invalid taskClass' })

    const r = await call(
      'del-std',
      'delegate.run',
      {
        prompt: 'summarize',
        taskClass: 'read-digest',
        needs: ['write'],
        writable: true,
        timeoutSeconds: 9999
      },
      's2'
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { jobId } = r.data as { jobId: string }

    const awaited = await call('del-std', 'delegate.await', { jobId })
    expect(awaited.ok).toBe(true)
    expect((awaited as { ok: true; data: WidgetDelegateResult }).data).toMatchObject({
      jobId,
      success: true,
      result: 'ok',
      model: 'openrouter:cheap/model',
      costUsd: 0.001
    })

    // Runner received disallowBash: true, no writable flag, clamped timeout, and s2 roots.
    expect(m.delegateRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        disallowBash: true,
        timeoutSeconds: MAX_WIDGET_DELEGATE_TIMEOUT_SECONDS,
        cwd: '/spaces/s2',
        projectRoot: '/spaces/s2',
        taskClass: 'read-digest'
      })
    )
    const runnerOpts = m.delegateRunner.mock.calls[0][0] as Record<string, unknown>
    expect(runnerOpts.writable).toBeUndefined()

    // Broadcasted task events carry owner `widget:del-std`.
    const taskEvents = m.broadcast.mock.calls
      .filter(([ch]) => ch === 'parser:event')
      .flatMap(([, evts]) => evts as { agentId: string }[])
    expect(taskEvents.length).toBeGreaterThan(0)
    expect(taskEvents.every((e) => e.agentId === 'widget:del-std')).toBe(true)
  })

  it('isolates jobs strictly to widget:<id> (cannot inspect or cancel other widgets or chats)', async () => {
    const deferred = makeDeferredRunner()
    m.delegateRunner.mockImplementation(deferred.fn)

    const started = await call('del-cheap', 'delegate.run', { prompt: 'widget A job' })
    expect(started.ok).toBe(true)
    const { jobId: widgetAJob } = (started as { ok: true; data: { jobId: string } }).data

    // Also start a chat conversation's job directly on delegateJobService.
    const chatJob = delegateJobService.start({
      conversationId: 'conv-123',
      emit: () => {},
      model: 'ollama:m',
      prompt: 'chat job'
    })

    // Widget A sees its own job.
    const ownStatus = await call('del-cheap', 'delegate.status', { jobId: widgetAJob })
    expect(ownStatus.ok).toBe(true)
    expect((ownStatus as { ok: true; data: WidgetDelegateStatus[] }).data[0]?.jobId).toBe(
      widgetAJob
    )

    // Widget B cannot status, await, or cancel Widget A's job or the chat job.
    expect(await call('del-other', 'delegate.status', { jobId: widgetAJob })).toEqual({
      ok: true,
      data: []
    })
    expect(await call('del-other', 'delegate.status', { jobId: chatJob })).toEqual({
      ok: true,
      data: []
    })
    expect(await call('del-other', 'delegate.await', { jobId: widgetAJob })).toEqual({
      ok: false,
      error: 'not found'
    })
    expect(await call('del-other', 'delegate.await', { jobId: chatJob })).toEqual({
      ok: false,
      error: 'not found'
    })
    expect(await call('del-other', 'delegate.cancel', { jobId: widgetAJob })).toEqual({
      ok: false,
      error: 'not found'
    })
    expect(await call('del-other', 'delegate.cancel', { jobId: chatJob })).toEqual({
      ok: false,
      error: 'not found'
    })

    // Widget A can cancel its own job; chat job remains untouched.
    expect(await call('del-cheap', 'delegate.cancel', { jobId: widgetAJob })).toEqual({ ok: true })
    expect(delegateJobService.status('conv-123', chatJob)).toMatchObject({ status: 'running' })
    delegateJobService.clearConversation('conv-123')
  })

  it('enforces per-widget concurrency cap and sliding-window rate cap', async () => {
    const deferred = makeDeferredRunner()
    m.delegateRunner.mockImplementation(deferred.fn)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // Fill concurrency limit (max 2 active jobs).
      const jobs: string[] = []
      for (let i = 0; i < WIDGET_DELEGATE_MAX_CONCURRENT; i++) {
        const r = await call('del-std', 'delegate.run', { prompt: `job ${i}` })
        expect(r.ok).toBe(true)
        jobs.push((r as { ok: true; data: { jobId: string } }).data.jobId)
      }

      // 3rd concurrent job is rejected with concurrency_limit.
      const overflow = await call('del-std', 'delegate.run', { prompt: 'overflow' })
      expect(overflow).toEqual({ ok: false, error: 'concurrency_limit' })
      expect(warn).toHaveBeenCalledWith(
        '[widgets] delegate job denied by quota',
        expect.objectContaining({ widgetId: 'del-std', reason: 'concurrency_limit' })
      )

      // Finish both jobs so concurrency drops to 0.
      for (const p of deferred.pending) p.resolve('done')
      for (const jobId of jobs) await call('del-std', 'delegate.await', { jobId })

      // Exhaust the sliding-window rate cap with fast-completing jobs.
      m.delegateRunner.mockResolvedValue({
        success: true,
        text: 'fast',
        model: 'openrouter:cheap/model',
        durationMs: 1
      })
      const remaining = WIDGET_DELEGATE_RATE_LIMIT - WIDGET_DELEGATE_MAX_CONCURRENT
      for (let i = 0; i < remaining; i++) {
        const r = await call('del-std', 'delegate.run', { prompt: `rate ${i}` })
        expect(r.ok).toBe(true)
        await call('del-std', 'delegate.await', {
          jobId: (r as { ok: true; data: { jobId: string } }).data.jobId
        })
      }

      // Next job within the window hits rate_limited.
      const rateLimited = await call('del-std', 'delegate.run', { prompt: 'too fast' })
      expect(rateLimited).toEqual({ ok: false, error: 'rate_limited' })
      expect(warn).toHaveBeenCalledWith(
        '[widgets] delegate job denied by quota',
        expect.objectContaining({ widgetId: 'del-std', reason: 'rate_limited' })
      )

      // Advancing past the window admits a new job.
      const nowSpy = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Date.now() + WIDGET_DELEGATE_RATE_WINDOW_MS + 1000)
      try {
        const afterWindow = await call('del-std', 'delegate.run', { prompt: 'fresh window' })
        expect(afterWindow.ok).toBe(true)
      } finally {
        nowSpy.mockRestore()
      }
    } finally {
      warn.mockRestore()
    }
  })

  it('cancels active jobs immediately when a widget is disabled or unloaded', async () => {
    const deferred = makeDeferredRunner()
    m.delegateRunner.mockImplementation(deferred.fn)

    const started = await call('del-cheap', 'delegate.run', { prompt: 'long job' })
    expect(started.ok).toBe(true)
    const { jobId } = (started as { ok: true; data: { jobId: string } }).data

    // Disabling the widget via settings triggers immediate cancellation and denies new calls.
    h.settings['widgets.enabled'] = { 'del-cheap': false }
    for (const listener of h.settingsListeners) listener(h.settings)

    const res = await delegateJobService.await('widget:del-cheap', jobId, 5)
    expect(res).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
    expect(await call('del-cheap', 'delegate.run', { prompt: 'blocked' })).toEqual({
      ok: false,
      error: 'denied'
    })

    // Unloading a widget via setManifests cancels its active jobs too.
    const started2 = await call('del-other', 'delegate.run', { prompt: 'unload job' })
    expect(started2.ok).toBe(true)
    const { jobId: jobId2 } = (started2 as { ok: true; data: { jobId: string } }).data
    widgetRegistry.setManifests([])
    const res2 = await delegateJobService.await('widget:del-other', jobId2, 5)
    expect(res2).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
  })

  it('scopes project-local widget delegates to its space and cancels active jobs on revocation', async () => {
    const deferred = makeDeferredRunner()
    m.delegateRunner.mockImplementation(deferred.fn)
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-v3-del-proj-')))
    try {
      fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>ok</h1>')
      const hashed = hashWidgetFolder(tmp)
      expect(hashed.ok).toBe(true)
      const trustedHash = hashed.ok ? hashed.hash : ''
      const projId = 'proj-del--deadbeef'
      const projManifest = v3(projId, { 'delegate.run': { maxTier: 'cheap' } })
      widgetRegistry.setManifests(
        [],
        [{ manifest: projManifest, spaceId: 's-proj', dir: tmp, trustedHash }]
      )

      // Even if req.spaceId says 'other', the project widget scopes to 's-proj'.
      const started = await call(projId, 'delegate.run', { prompt: 'inspect project' }, 'other')
      expect(started.ok).toBe(true)
      const { jobId } = (started as { ok: true; data: { jobId: string } }).data
      expect(m.resolveDelegateModel).toHaveBeenLastCalledWith(
        expect.objectContaining({ cwd: '/spaces/s-proj', projectRoot: '/spaces/s-proj' })
      )

      // Tamper with the folder and advance past TrustedFolder's 1s check TTL.
      fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>tampered</h1>')
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        expect(await call(projId, 'delegate.status')).toEqual({ ok: false, error: 'denied' })
        // Revocation via verify() cancelled the in-flight delegate job immediately.
        const res = await delegateJobService.await(`widget:${projId}`, jobId, 5)
        expect(res).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
      } finally {
        nowSpy.mockRestore()
        warn.mockRestore()
      }
    } finally {
      cancelWidgetDelegateJobs('proj-del--deadbeef', 'revoked')
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('v3 companion backend capabilities (WS55-6)', () => {
  beforeEach(() => {
    m.backendCall.mockReset()
    m.backendStatus.mockReset()
    widgetRegistry.setManifests([
      {
        apiVersion: 3,
        id: 'with-backend',
        name: 'With Backend',
        author: 'you',
        type: 'rich',
        icon: 'i-tabler-terminal-2',
        trigger: {},
        backend: { entry: 'server.js' },
        permissions: { 'backend.process': true }
      } as WidgetManifest,
      {
        apiVersion: 3,
        id: 'no-backend',
        name: 'No Backend',
        author: 'you',
        type: 'rich',
        icon: 'i-tabler-box',
        trigger: {},
        permissions: {}
      } as WidgetManifest
    ])
  })

  afterAll(() => {
    widgetRegistry.setManifests([])
  })

  it('denies backend.call and backend.status without permissions["backend.process"]', async () => {
    expect(
      await handleWidgetCall({
        widgetId: 'no-backend',
        name: 'backend.call',
        args: { method: 'ping' }
      })
    ).toEqual({ ok: false, error: 'denied' })
    expect(await handleWidgetCall({ widgetId: 'no-backend', name: 'backend.status' })).toEqual({
      ok: false,
      error: 'denied'
    })
  })

  it('validates method/args/timeoutMs and routes backend.call & backend.status to WidgetBackendManager', async () => {
    expect(
      await handleWidgetCall({ widgetId: 'with-backend', name: 'backend.call', args: {} })
    ).toEqual({ ok: false, error: 'invalid method' })
    expect(
      await handleWidgetCall({
        widgetId: 'with-backend',
        name: 'backend.call',
        args: { method: 'ping', args: 'not-an-object' }
      })
    ).toEqual({ ok: false, error: 'invalid args' })
    expect(
      await handleWidgetCall({
        widgetId: 'with-backend',
        name: 'backend.call',
        args: { method: 'ping', timeoutMs: -5 }
      })
    ).toEqual({ ok: false, error: 'invalid timeoutMs' })

    m.backendCall.mockResolvedValueOnce({ answer: 42 })
    expect(
      await handleWidgetCall({
        widgetId: 'with-backend',
        name: 'backend.call',
        args: { method: 'compute', args: { x: 6 }, timeoutMs: 5000 }
      })
    ).toEqual({ ok: true, data: { answer: 42 } })
    expect(m.backendCall).toHaveBeenCalledWith('with-backend', 'compute', { x: 6 }, 5000)

    m.backendCall.mockRejectedValueOnce(new Error('backend crashed'))
    expect(
      await handleWidgetCall({
        widgetId: 'with-backend',
        name: 'backend.call',
        args: { method: 'compute' }
      })
    ).toEqual({ ok: false, error: 'backend crashed' })

    m.backendStatus.mockReturnValueOnce({ state: 'running' })
    expect(await handleWidgetCall({ widgetId: 'with-backend', name: 'backend.status' })).toEqual({
      ok: true,
      data: { state: 'running' }
    })
    expect(m.backendStatus).toHaveBeenCalledWith('with-backend')
  })
})
