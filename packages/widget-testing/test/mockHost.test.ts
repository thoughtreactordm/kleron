import { describe, expect, it, vi } from 'vitest'
import { AGENT_BRANDS } from '../../../src/shared/adapters/types'
import { createMockHost, type MockHost } from '../src/index'

const CARD = 'kleron.card'
const CARDS = [
  { taskId: 'c1', title: 'Fix the parser', status: 'todo', labels: ['bug'] },
  { taskId: 'c2', title: 'Ship the board', status: 'done', labels: ['ui'] },
  { taskId: 'c3', title: 'Write the docs', status: 'in-progress', labels: ['docs', 'bug'] }
]

function cardHost(permissions = { 'model.read': [CARD] }): MockHost {
  return createMockHost({
    permissions,
    model: {
      types: [{ id: CARD, label: 'Kanban cards', idField: 'taskId' }],
      records: { [CARD]: CARDS }
    }
  })
}

describe('createMockHost', () => {
  it('records setData, context cards and logs', () => {
    const host = createMockHost()
    host.kleron.setData({ count: 1 })
    host.kleron.setData({ status: 'ok' })
    host.kleron.createContextCard({ title: 't', summary: 's', content: 'c' })
    host.kleron.log('hello', { a: 1 })
    expect(host.data).toEqual({ count: 1, status: 'ok' })
    expect(host.contextCards).toHaveLength(1)
    expect(host.logs).toEqual([['hello', { a: 1 }]])
  })

  it('drops context cards when the manifest opts out', () => {
    const host = createMockHost({ permissions: { contextCards: false } })
    host.kleron.createContextCard({ title: 't', summary: 's', content: 'c' })
    expect(host.contextCards).toHaveLength(0)
  })

  it('denies calls the manifest does not grant, with the host error', async () => {
    const host = createMockHost()
    await expect(host.kleron.fs.read('a.txt')).rejects.toThrow('denied')
    await expect(host.kleron.settings.get('theme.name')).rejects.toThrow('denied')
    await expect(host.kleron.openExternal('https://x.dev')).rejects.toThrow('denied')
    await expect(host.kleron.model.query({ typeId: 'product' })).rejects.toThrow('denied')
    expect(host.calls.map((c) => c.ok)).toEqual([false, false, false, false])
  })

  it('reads and writes data files inside the widget folder', async () => {
    const host = createMockHost({
      permissions: { 'fs.widget': true },
      files: { 'notes/a.txt': 'A' }
    })
    await host.kleron.fs.write('b.txt', 'B')
    expect(await host.kleron.fs.read('b.txt')).toBe('B')
    expect(await host.kleron.fs.list()).toEqual([
      { name: 'notes', dir: true },
      { name: 'b.txt', dir: false }
    ])
    await expect(host.kleron.fs.read('missing')).rejects.toThrow('not found')
    await expect(host.kleron.fs.read('../escape')).rejects.toThrow('denied')
  })

  it('reads only the allowlisted settings', async () => {
    const host = createMockHost({
      permissions: { 'settings.read': true },
      settings: { 'theme.name': 'oscine' }
    })
    expect(await host.kleron.settings.get('theme.name')).toBe('oscine')
    await expect(
      host.kleron.request('settings.get', { key: 'agents.mcp.enabled' })
    ).rejects.toThrow('denied')
  })

  it('pushes the host side: refresh, commands, theme, space, params', () => {
    const host = createMockHost({ panel: { id: 'widget:x:2', params: { view: 'a' } } })
    const seen: unknown[] = []
    host.kleron.onRefresh(() => seen.push('refresh'))
    host.kleron.onCommand('clear', (c) => seen.push(c))
    host.kleron.onTheme((t) => seen.push(t.colorMode))
    host.kleron.onSpace((s) => seen.push(s?.name ?? null))
    host.kleron.panel.onParams((p) => seen.push(p.view))
    host.refresh()
    host.command('clear')
    host.command('other')
    host.setTheme({ colorMode: 'light', vars: { '--ui-bg': 'white' } })
    host.setSpace(null)
    host.setParams({ view: 'b' })
    expect(seen).toEqual(['dark', 'Test Space', 'a', 'refresh', 'clear', 'light', null, 'b'])
    expect(host.kleron.panel.id).toBe('widget:x:2')
  })

  it('leaves the v2 and v3 members off a v1 widget, and v3 members off a v2 widget', () => {
    const v1 = createMockHost({ apiVersion: 1 })
    expect('model' in v1.kleron).toBe(false)
    expect('select' in v1.kleron).toBe(false)
    expect('apiVersion' in v1.kleron).toBe(false)
    expect('usage' in v1.kleron).toBe(false)
    expect('chat' in v1.kleron).toBe(false)
    expect('delegate' in v1.kleron).toBe(false)
    expect('backend' in v1.kleron).toBe(false)

    const v2 = createMockHost({ apiVersion: 2 })
    expect(v2.kleron.apiVersion).toBe(2)
    expect('model' in v2.kleron).toBe(true)
    expect('usage' in v2.kleron).toBe(false)
    expect('chat' in v2.kleron).toBe(false)
    expect('delegate' in v2.kleron).toBe(false)
    expect('backend' in v2.kleron).toBe(false)
  })

  it('queries the model with filter, search, sort and paging', async () => {
    const host = cardHost()
    const bugs = await host.kleron.model.query({ typeId: CARD, filter: { labels: 'bug' } })
    expect(bugs.records.map((r) => r.ref.recordId)).toEqual(['c1', 'c3'])
    const sorted = await host.kleron.model.query({
      typeId: CARD,
      sort: [{ field: 'title', dir: 'desc' }],
      limit: 2
    })
    expect(sorted.records.map((r) => r.title)).toEqual(['Write the docs', 'Ship the board'])
    expect(sorted.nextCursor).toBe('2')
    const rest = await host.kleron.model.query({ typeId: CARD, cursor: '2' })
    expect(rest.records).toHaveLength(1)
    const search = await host.kleron.model.query({ typeId: CARD, search: 'PARSER' })
    expect(search.records[0].ref).toEqual({ typeId: CARD, recordId: 'c1', spaceId: 'space-1' })
    expect(await host.kleron.model.get({ typeId: CARD, recordId: 'nope' })).toBeNull()
  })

  it('has no write call', () => {
    const host = cardHost()
    expect('write' in host.kleron.model).toBe(false)
  })

  it('keeps one host subscription per type and drops it with the last callback', async () => {
    const host = cardHost()
    const offA = host.kleron.model.subscribe(CARD, () => {})
    const offB = host.kleron.model.subscribe(CARD, () => {})
    await host.flush()
    expect(host.calls.filter((c) => c.name === 'model.subscribe')).toHaveLength(1)
    offA()
    offB()
    await host.flush()
    expect(host.subscriptions.size).toBe(0)
  })

  it('tells subscribers about outside changes', () => {
    const host = cardHost()
    const changes = vi.fn()
    host.kleron.model.subscribe(CARD, changes)
    host.putRecord(CARD, { taskId: 'c2', title: 'Ship it', status: 'done', labels: [] })
    host.deleteRecord(CARD, 'c3')
    expect(changes.mock.calls.map(([c]) => c[0].kind)).toEqual(['upsert', 'delete'])
  })

  it('selects records and records the selection', async () => {
    const host = cardHost()
    const sel = await host.kleron.select({ typeId: CARD, recordId: 'c2' })
    expect(sel.type).toEqual({ id: CARD, label: 'Kanban cards' })
    expect(host.selections).toEqual([{ typeId: CARD, recordId: 'c2' }])
    await expect(host.kleron.select({ typeId: CARD, recordId: 'x' })).rejects.toThrow('not found')
  })

  it('installs onto globalThis and undoes it', () => {
    const host = createMockHost()
    const undo = host.install()
    expect((globalThis as Record<string, unknown>).kleron).toBe(host.kleron)
    undo()
    expect((globalThis as Record<string, unknown>).kleron).toBeUndefined()
  })
})

const CLAUDE_USAGE: KleronWidget.ProviderUsageSnapshot = {
  brand: 'claude',
  available: true,
  limitsAvailable: true,
  planName: 'Max',
  windows: [
    {
      id: 'five_hour',
      label: 'Session',
      percentUsed: 42,
      resetsAt: 1_800_000_000_000,
      windowMinutes: 300
    }
  ],
  credits: [],
  source: 'oauth-api',
  error: null,
  updatedAt: 1_799_999_000_000,
  statusUrl: 'https://status.anthropic.com'
}

describe('createMockHost v3 capabilities', () => {
  it('denies v3 calls when permissions are missing or apiVersion < 3', async () => {
    const ungranted = createMockHost()
    await expect(ungranted.kleron.usage.get('claude')).rejects.toThrow('denied')
    await expect(ungranted.kleron.usage.getAll()).rejects.toThrow('denied')
    await expect(ungranted.kleron.chat.draft({ prompt: 'hi' })).rejects.toThrow('denied')
    await expect(ungranted.kleron.delegate.run({ prompt: 'hi' })).rejects.toThrow('denied')
    await expect(ungranted.kleron.backend.call('ping')).rejects.toThrow('denied')
    await expect(ungranted.kleron.backend.status()).rejects.toThrow('denied')

    const v2 = createMockHost({
      apiVersion: 2,
      permissions: { 'usage.read': true, 'chat.draft': true, 'backend.process': true }
    })
    await expect(v2.kleron.request('usage.get', { brand: 'claude' })).rejects.toThrow('denied')
    await expect(v2.kleron.request('chat.draft', { prompt: 'hi' })).rejects.toThrow('denied')
    await expect(v2.kleron.request('backend.status', {})).rejects.toThrow('denied')
  })

  it('takes every brand the app does', async () => {
    const { kleron } = createMockHost({ permissions: { 'usage.read': true } })
    for (const brand of AGENT_BRANDS) expect(await kleron.usage.get(brand)).toBeNull()
  })

  it('serves provider usage snapshots and supports live updates via setUsage', async () => {
    const host = createMockHost({
      permissions: { 'usage.read': true },
      usage: { claude: CLAUDE_USAGE }
    })
    expect(await host.kleron.usage.get('claude')).toEqual(CLAUDE_USAGE)
    expect(await host.kleron.usage.get('openai')).toBeNull()
    expect(await host.kleron.usage.getAll()).toEqual({ claude: CLAUDE_USAGE })

    const updated = { ...CLAUDE_USAGE, planName: 'Pro' }
    host.setUsage('claude', updated)
    expect((await host.kleron.usage.get('claude'))?.planName).toBe('Pro')
    host.setUsage('claude', null)
    expect(await host.kleron.usage.get('claude')).toBeNull()

    await expect(host.kleron.request('usage.get', { brand: 'not-a-brand' })).rejects.toThrow(
      'invalid brand'
    )
  })

  it('validates and records chat.draft requests', async () => {
    const host = createMockHost({ permissions: { 'chat.draft': true } })
    await host.kleron.chat.draft({
      prompt: 'Summarize open bugs',
      contextCards: [{ title: 'Bug count', summary: '3 open', content: '- c1\n- c3' }]
    })
    expect(host.chatDrafts).toEqual([
      {
        prompt: 'Summarize open bugs',
        contextCards: [{ title: 'Bug count', summary: '3 open', content: '- c1\n- c3' }]
      }
    ])

    await expect(
      host.kleron.request('chat.draft', { prompt: 123 as unknown as string })
    ).rejects.toThrow('invalid payload')
    await expect(
      host.kleron.request('chat.draft', {
        prompt: 'ok',
        contextCards: [{ title: 'bad' }]
      })
    ).rejects.toThrow('invalid contextCards')
  })

  it('runs, awaits, inspects, clamps tiers on, and cancels bounded delegate jobs', async () => {
    const host = createMockHost({
      permissions: { 'delegate.run': { maxTier: 'standard', readOnly: true } },
      delegate: {
        globalMaxTier: 'cheap',
        handler: async (ctx) => ({
          result: `Summary (${ctx.maxTier}): ${ctx.prompt}`,
          model: `mock:${ctx.maxTier}`,
          inputTokens: 120,
          outputTokens: 45
        })
      }
    })

    // Requested 'standard' clamps to global cap 'cheap'
    const { jobId } = await host.kleron.delegate.run({
      prompt: 'Digest open cards',
      taskClass: 'read-digest',
      maxTier: 'standard',
      timeoutSeconds: 300
    })
    expect(host.delegateRuns).toHaveLength(1)
    expect(host.delegateRuns[0]).toMatchObject({
      jobId,
      maxTier: 'cheap',
      taskClass: 'read-digest',
      timeoutSeconds: 120
    })

    const res = await host.kleron.delegate.await(jobId)
    expect(res).toMatchObject({
      jobId,
      success: true,
      result: 'Summary (cheap): Digest open cards',
      model: 'mock:cheap',
      inputTokens: 120,
      outputTokens: 45
    })

    const statuses = await host.kleron.delegate.status(jobId)
    expect(statuses).toHaveLength(1)
    expect(statuses[0].status).toBe('done')

    // Validation errors match main dispatcher
    await expect(host.kleron.delegate.run({ prompt: '   ' })).rejects.toThrow('invalid prompt')
    await expect(
      host.kleron.request('delegate.run', { prompt: 'x', taskClass: 'codegen' })
    ).rejects.toThrow('invalid taskClass')
    await expect(host.kleron.delegate.await('missing')).rejects.toThrow('not found')

    // Cancelling an in-flight job
    let release!: () => void
    const slowHost = createMockHost({
      permissions: { 'delegate.run': { maxTier: 'local' } },
      delegate: {
        handler: () =>
          new Promise<string>((resolve) => {
            release = () => resolve('too late')
          })
      }
    })
    const slow = await slowHost.kleron.delegate.run({ prompt: 'Long task' })
    const awaiting = slowHost.kleron.delegate.await(slow.jobId)
    await slowHost.kleron.delegate.cancel(slow.jobId)
    release()
    const cancelledRes = await awaiting
    expect(cancelledRes.success).toBe(false)
    expect(cancelledRes.error).toBe('cancelled')
    expect(slowHost.delegateCancelled).toEqual([slow.jobId])
  })

  it('stubs companion backend RPC calls, notifications, and lifecycle status transitions', async () => {
    const host = createMockHost({
      permissions: { 'backend.process': true },
      backend: {
        handlers: {
          'pulse.ping': (args) => ({ pong: true, echo: args.msg ?? null })
        }
      }
    })

    expect(await host.kleron.backend.status()).toEqual({ state: 'running' })
    const reply = await host.kleron.backend.call<{ pong: boolean; echo: string }>('pulse.ping', {
      msg: 'hello'
    })
    expect(reply).toEqual({ pong: true, echo: 'hello' })
    expect(host.backendCalls).toEqual([{ method: 'pulse.ping', args: { msg: 'hello' } }])

    // Unknown method rejects with backend error
    await expect(host.kleron.backend.call('nope')).rejects.toThrow('Unknown method: nope')

    // Server-initiated notification + unsubscribe
    const events: unknown[] = []
    const offEvent = host.kleron.backend.onEvent('pulse:heartbeat', (p) => events.push(p))
    host.emitBackendEvent('pulse:heartbeat', { seq: 1 })
    offEvent()
    host.emitBackendEvent('pulse:heartbeat', { seq: 2 })
    expect(events).toEqual([{ seq: 1 }])

    // onStatus replays last known status and receives updates; backend:status also fires on onEvent
    const statuses: KleronWidget.BackendStatus[] = []
    const statusEvents: unknown[] = []
    const offStatus = host.kleron.backend.onStatus((s) => statuses.push(s))
    const offStatusEvent = host.kleron.backend.onEvent('backend:status', (s) =>
      statusEvents.push(s)
    )
    host.setBackendStatus({ state: 'crashed', error: 'exit 1' })
    offStatus()
    offStatusEvent()
    expect(statuses).toEqual([{ state: 'running' }, { state: 'crashed', error: 'exit 1' }])
    expect(statusEvents).toEqual([{ state: 'crashed', error: 'exit 1' }])

    // RPC fails when companion is not running
    await expect(host.kleron.backend.call('pulse.ping')).rejects.toThrow('exit 1')
  })

  it('dispatches manifest palette commands via triggerCommand(id)', () => {
    const host = createMockHost()
    const seen: string[] = []
    const off = host.kleron.onCommand('refresh-pulse', (id) => seen.push(id))
    host.triggerCommand('refresh-pulse')
    host.triggerCommand('other-command')
    off()
    host.triggerCommand('refresh-pulse')
    expect(seen).toEqual(['refresh-pulse'])
  })
})
