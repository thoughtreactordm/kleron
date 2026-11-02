import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Approval, FamiliarCard, FamiliarNotice, Run } from '../../../shared/familiar/types'
import { ConnectorHub, acceptsInbound, deliverConnector } from '../connectors/hub'
import type {
  ChatConnector,
  ConnectorAdapterContext,
  ConnectorBinding,
  ConnectorConfig,
  ConnectorProvider,
  ConnectorStatus,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from '../connectors/types'
import type { FamiliarStore } from '../store'
import { openStore } from './storeHarness'

class FakeConnector implements ChatConnector {
  sent: OutboundMessage[] = []
  started = 0
  stopped = 0
  failStart: Error | null = null
  state: ConnectorStatus['state'] = 'off'
  onInbound: ((e: InboundEvent) => void) | null = null

  constructor(readonly provider: ConnectorProvider) {}

  async start(onInbound: (e: InboundEvent) => void): Promise<void> {
    this.started++
    if (this.failStart) throw this.failStart
    this.onInbound = onInbound
    this.state = 'connected'
  }
  async stop(): Promise<void> {
    this.stopped++
    this.state = 'off'
  }
  async send(msg: OutboundMessage): Promise<MessageRef> {
    this.sent.push(msg)
    return { provider: this.provider, channelId: 'c1', messageId: `m${this.sent.length}` }
  }
  edits = 0
  edited: [MessageRef, OutboundMessage][] = []
  ctx: ConnectorAdapterContext | null = null
  async edit(ref: MessageRef, msg: OutboundMessage): Promise<void> {
    this.edits++
    this.edited.push([ref, msg])
  }
  status(): ConnectorStatus {
    return { state: this.state }
  }
}

const BINDING: ConnectorBinding = {
  provider: 'discord',
  guildId: 'g1',
  channelId: 'c1',
  ownerUserId: 'u1',
  pairedAt: 1
}

const closers: (() => void)[] = []
afterEach(() => {
  while (closers.length) closers.pop()!()
})

function freshStore(): FamiliarStore {
  const { db, store } = openStore()
  closers.push(() => db.close())
  return store
}

function setup(
  over: Partial<ConnectorConfig> = {},
  coalesceMs = 0
): {
  hub: ConnectorHub
  store: FamiliarStore
  config: ConnectorConfig
  adapters: FakeConnector[]
  inbound: ReturnType<typeof vi.fn>
} {
  const store = freshStore()
  const config: ConnectorConfig = {
    enabled: true,
    provider: 'discord',
    detail: 'summaries',
    allowApprove: true,
    events: { approval: true, parked: true, finished: true, brief: true },
    ...over
  }
  const adapters: FakeConnector[] = []
  const inbound = vi.fn()
  const hub = new ConnectorHub({
    store,
    settings: () => config,
    createAdapter: (provider, ctx) => {
      const a = new FakeConnector(provider)
      a.ctx = ctx
      adapters.push(a)
      return a
    },
    inbound,
    coalesceMs
  })
  return { hub, store, config, adapters, inbound }
}

const notice = (over: Partial<FamiliarNotice> = {}): FamiliarNotice => ({
  kind: 'approval',
  title: 'Pip needs your approval',
  body: 'Push wt/fix to origin',
  itemId: 'approval:a1',
  push: 'approval',
  connector: 'approval',
  waiting: { approvals: 1, parked: 0 },
  ...over
})

describe('ConnectorHub: lifecycle (C4)', () => {
  it('starts no adapter while the chat app is off, and follows the switch', async () => {
    const { hub, config, adapters } = setup({ enabled: false })
    await hub.sync()
    expect(adapters).toEqual([])
    expect(hub.status()).toEqual({ state: 'off' })

    config.enabled = true
    await hub.sync()
    await hub.sync()
    expect(adapters).toHaveLength(1)
    expect(adapters[0].started).toBe(1)
    expect(hub.status()).toEqual({ state: 'connected' })

    config.enabled = false
    await hub.sync()
    expect(adapters[0].stopped).toBe(1)
    expect(hub.status()).toEqual({ state: 'off' })
  })

  it('swaps the adapter when the provider changes, and stops it on dispose', async () => {
    const { hub, config, adapters } = setup()
    await hub.sync()
    config.provider = 'telegram'
    await hub.sync()
    expect(adapters.map((a) => [a.provider, a.started, a.stopped])).toEqual([
      ['discord', 1, 1],
      ['telegram', 1, 0]
    ])
    await hub.dispose()
    expect(adapters[1].stopped).toBe(1)
    await hub.sync()
    expect(adapters).toHaveLength(2)
  })

  it('reports a failed start and waits for a restart rather than retrying on every change', async () => {
    const failing = new FakeConnector('discord')
    failing.failStart = new Error('Discord refused the token (4004).')
    const store = freshStore()
    const create = vi.fn(() => failing)
    const hub = new ConnectorHub({
      store,
      settings: () => ({
        enabled: true,
        provider: 'discord',
        detail: 'counts',
        allowApprove: true,
        events: { approval: true, parked: true, finished: true, brief: true }
      }),
      createAdapter: create
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await hub.sync()
    await hub.sync()
    expect(create).toHaveBeenCalledTimes(1)
    expect(hub.status()).toEqual({ state: 'error', message: 'Discord refused the token (4004).' })

    failing.failStart = null
    await hub.restart()
    expect(create).toHaveBeenCalledTimes(2)
    expect(hub.status()).toEqual({ state: 'connected' })
    vi.restoreAllMocks()
  })

  it('says so when Kleron has no adapter for the provider', async () => {
    const store = freshStore()
    const hub = new ConnectorHub({
      store,
      settings: () => ({
        enabled: true,
        provider: 'telegram',
        detail: 'counts',
        allowApprove: true,
        events: { approval: true, parked: true, finished: true, brief: true }
      }),
      createAdapter: () => null
    })
    await hub.sync()
    expect(hub.status()).toEqual({
      state: 'error',
      message: 'Kleron has no telegram connector yet.'
    })
  })
})

describe('ConnectorHub: outbound', () => {
  it('sends a connector notice when on, switched on for its event, connected and paired', async () => {
    const { hub, store, adapters } = setup()
    store.saveConnectorBinding(BINDING)
    await hub.sync()
    const ref = await hub.deliver(notice())
    expect(ref).toMatchObject({ provider: 'discord', messageId: 'm1' })
    expect(adapters[0].sent).toEqual([
      {
        title: 'Pip needs your approval',
        lines: ['1 approval waits on you.'],
        mentionOwner: true
      }
    ])
    // No approval row to read: the counts message, never the body.
    expect(JSON.stringify(adapters[0].sent)).not.toContain('wt/fix')
  })

  it('holds a notice back when off, its event is off, unpaired, or the host left it off the chat app', async () => {
    const { hub, store, config, adapters } = setup()
    await hub.sync()
    expect(await hub.deliver(notice())).toBeNull() // unpaired
    store.saveConnectorBinding(BINDING)

    expect(await hub.deliver(notice({ connector: undefined }))).toBeNull() // access said no
    config.events.approval = false
    expect(await hub.deliver(notice())).toBeNull()
    config.events.approval = true
    expect(
      await hub.deliver(notice({ kind: 'report', push: 'brief', connector: 'brief' }))
    ).not.toBeNull()

    adapters[0].state = 'connecting'
    expect(await hub.deliver(notice())).toBeNull()
    adapters[0].state = 'connected'

    config.enabled = false
    expect(await hub.deliver(notice())).toBeNull()
    expect(adapters[0].sent.map((m) => m.mentionOwner)).toEqual([undefined])
  })

  it('deliverConnector never throws into the caller, and skips a notice with no connector event', async () => {
    const { hub, store, adapters } = setup()
    store.saveConnectorBinding(BINDING)
    await hub.sync()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    adapters[0].send = () => Promise.reject(new Error('HTTP 503'))
    expect(() => deliverConnector(notice(), hub)).not.toThrow()
    expect(() => deliverConnector(notice({ connector: undefined }), null)).not.toThrow()
    await new Promise((r) => setTimeout(r, 0))
    expect(warn).toHaveBeenCalledWith('[familiar] connector "approval" failed:', 'HTTP 503')
    vi.restoreAllMocks()
  })
})

describe('ConnectorHub: threads, deliveries and coalescing (§3.2, §3.3)', () => {
  const approval = {
    id: 'a1',
    runId: 'run1',
    action: 'push',
    brand: 'claude',
    tool: 'Bash',
    summary: 'git push origin familiar/x',
    why: 'Checks pass.',
    grant: { kind: 'git', action: 'push', target: 'familiar/x', remote: 'origin' },
    payload: {},
    payloadHash: '0123456789abcdef',
    status: 'pending',
    createdAt: 1,
    decidedAt: null,
    deliveries: []
  } as Approval
  const card = {
    id: 'request:r1',
    kind: 'request',
    runId: null,
    accessId: null,
    updates: [
      { at: 1, author: 'owner', headline: 'Fix login' },
      { at: 2, author: 'supervisor', headline: 'Fixed it' }
    ],
    readAt: null,
    createdAt: 1,
    updatedAt: 2
  } as FamiliarCard

  /** A hub over a real store whose approval, run and card rows are stubbed in. */
  async function seeded(
    coalesceMs = 0
  ): Promise<ReturnType<typeof setup> & { deliveries: unknown[] }> {
    const s = setup({}, coalesceMs)
    s.store.saveConnectorBinding(BINDING)
    vi.spyOn(s.store, 'getApproval').mockImplementation((id) => (id === 'a1' ? approval : null))
    vi.spyOn(s.store, 'getRun').mockImplementation((id) =>
      id === 'run1'
        ? ({ id, requestId: 'request:r1', state: 'parked', recovery: null } as Run)
        : null
    )
    vi.spyOn(s.store, 'getCard').mockImplementation((id) => (id === card.id ? card : null))
    const deliveries: unknown[] = []
    vi.spyOn(s.store, 'addDelivery').mockImplementation((id, d) => void deliveries.push([id, d]))
    await s.hub.sync()
    // A thread opens on the first message for a key, as the Discord adapter does.
    const fake = s.adapters[0]
    const threads = new Map<string, string>()
    fake.send = async (msg) => {
      fake.sent.push(msg)
      const messageId = `m${fake.sent.length}`
      if (!msg.threadKey) return { provider: 'discord', channelId: 'c1', messageId }
      const threadId = threads.get(msg.threadKey) ?? `t-${messageId}`
      threads.set(msg.threadKey, threadId)
      return { provider: 'discord', channelId: 'c1', messageId, threadId }
    }
    return { ...s, deliveries }
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const parked = notice({
    kind: 'blocked',
    title: 'Pip is blocked',
    body: 'Typecheck failed',
    itemId: 'run:run1',
    push: 'parked',
    connector: 'parked',
    waiting: { approvals: 0, parked: 1 }
  })
  const finished = notice({
    kind: 'report',
    title: 'Pip finished a request',
    itemId: 'request:r1',
    push: 'finished',
    connector: 'finished',
    waiting: { approvals: 0, parked: 0 }
  })

  it("posts a request's messages in one thread, recorded in the thread map, with the approval's delivery", async () => {
    const { hub, store, adapters, deliveries } = await seeded()
    const first = await hub.deliver(parked)
    expect(first).toMatchObject({ messageId: 'm1', threadId: 't-m1' })
    expect(adapters[0].sent[0]).toMatchObject({ threadKey: 'request:r1', threadName: 'Fix login' })
    expect(store.latestConnectorRef('discord', 'request', 'request:r1')?.threadId).toBe('t-m1')

    const ref = await hub.deliver(notice({ itemId: 'approval:a1' }))
    expect(ref).toMatchObject({ messageId: 'm2', threadId: 't-m1' })
    expect(adapters[0].sent[1]).toMatchObject({
      title: 'Familiar wants to push',
      mentionOwner: true,
      actions: [{ id: 'fa:a1:a:01234567' }, { id: 'fa:a1:d:01234567' }]
    })
    expect(store.findConnectorRef('discord', { messageId: 'm2' })).toMatchObject({
      kind: 'approval',
      itemId: 'a1',
      threadId: 't-m1'
    })
    // A reply in the thread still finds the request, not the approval posted in it.
    expect(store.findConnectorRef('discord', { threadId: 't-m1' })?.itemId).toBe('request:r1')
    expect(deliveries).toEqual([['a1', { channel: 'connector', at: expect.any(Number), ok: true }]])
  })

  it("records a failed approval send in the approval's deliveries", async () => {
    const { hub, adapters, deliveries } = await seeded()
    adapters[0].send = () => Promise.reject(new Error('HTTP 503'))
    await expect(hub.deliver(notice({ itemId: 'approval:a1' }))).rejects.toThrow('HTTP 503')
    expect(deliveries).toEqual([
      ['a1', { channel: 'connector', at: expect.any(Number), ok: false, error: 'HTTP 503' }]
    ])
  })

  it('joins notices for one target within the window, and sends an approval alone', async () => {
    vi.useFakeTimers()
    const { hub, adapters } = await seeded(3000)
    const a = hub.deliver(parked)
    const b = hub.deliver(finished)
    const brief = hub.deliver(
      notice({
        kind: 'report',
        title: 'Pip: brief ready',
        itemId: 'brief:x',
        push: 'brief',
        connector: 'brief'
      })
    )
    expect(adapters[0].sent).toEqual([])
    await vi.advanceTimersByTimeAsync(3000)
    expect(await a).toEqual(await b)
    expect(await brief).not.toEqual(await a)
    expect(adapters[0].sent).toHaveLength(2)
    expect(adapters[0].sent[0]).toMatchObject({
      title: 'Run parked: Fix login',
      lines: ['Typecheck failed', '**Done: Fix login**', 'Fixed it', 'Nothing waits on you.'],
      mentionOwner: true
    })

    // An approval flushes what waits for its thread first, then goes on its own.
    const c = hub.deliver(parked)
    const approvalRef = await hub.deliver(notice({ itemId: 'approval:a1' }))
    expect((await c)?.messageId).toBe('m3')
    expect(approvalRef?.messageId).toBe('m4')
    expect(adapters[0].sent[3].actions).toHaveLength(2)
  })

  it('edits every message sent for an approval decided in Kleron, buttons removed (C12)', async () => {
    const { hub, adapters } = await seeded()
    await hub.deliver(notice({ itemId: 'approval:a1' }))
    await hub.deliver(notice({ itemId: 'approval:a1' }))
    const decidedAt = new Date(2026, 10, 1, 14, 2).getTime()
    await hub.approvalDecided({ ...approval, status: 'approved', decidedAt })
    expect(adapters[0].edited.map(([ref]) => ref.messageId)).toEqual(['m1', 'm2'])
    const [ref, msg] = adapters[0].edited[0]
    expect(ref).toEqual({ provider: 'discord', channelId: 'c1', messageId: 'm1', threadId: 't-m1' })
    expect(msg.actions).toBeUndefined()
    expect(msg.lines.at(-1)).toBe('Approved in Kleron, 14:02.')

    await hub.approvalDecided({ ...approval, status: 'denied', decidedAt }, 'connector')
    expect(adapters[0].edited[2][1].lines.at(-1)).toBe('Denied from Discord, 14:02.')
    await hub.approvalDecided({ ...approval, status: 'expired', decidedAt })
    expect(adapters[0].edited[4][1].lines.at(-1)).toBe('Expired, 14:02.')
  })

  it('edits nothing for a pending approval, one never sent, or while disconnected', async () => {
    const { hub, adapters } = await seeded()
    await hub.approvalDecided({ ...approval, status: 'approved', decidedAt: 5 })
    await hub.deliver(notice({ itemId: 'approval:a1' }))
    await hub.approvalDecided(approval)
    adapters[0].state = 'connecting'
    await hub.approvalDecided({ ...approval, status: 'approved', decidedAt: 5 })
    expect(adapters[0].edited).toEqual([])
  })

  it('logs, and never rejects, when an edit fails (a deleted message)', async () => {
    const { hub, adapters } = await seeded()
    await hub.deliver(notice({ itemId: 'approval:a1' }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    adapters[0].edit = () => Promise.reject(new Error('Unknown Message'))
    await expect(
      hub.approvalDecided({ ...approval, status: 'approved', decidedAt: 5 })
    ).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith('[familiar] connector edit of m1 failed:', 'Unknown Message')
  })

  it('re-posts an approval still pending after catch-up, and points the old message at it (§3.4, §7)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const { hub, store, adapters } = await seeded()
    await hub.deliver(notice({ itemId: 'approval:a1' }))
    vi.spyOn(store, 'listApprovals').mockReturnValue([approval])
    vi.spyOn(store, 'countRuns').mockReturnValue(0)

    // Kleron restarts: a fresh session catches up later.
    vi.setSystemTime(60_000)
    adapters[0].ctx!.caughtUp()
    await vi.advanceTimersByTimeAsync(0)
    expect(adapters[0].sent).toHaveLength(2)
    expect(adapters[0].sent[1]).toMatchObject({
      threadKey: 'request:r1',
      mentionOwner: true,
      actions: [{ id: 'fa:a1:a:01234567' }, { id: 'fa:a1:d:01234567' }]
    })
    expect(store.latestConnectorRef('discord', 'approval', 'a1')?.messageId).toBe('m2')
    expect(adapters[0].edited).toHaveLength(1)
    const [old, moved] = adapters[0].edited[0]
    expect(old.messageId).toBe('m1')
    expect(moved.actions).toBeUndefined()
    expect(moved.lines.at(-1)).toBe('Sent again below with fresh buttons.')

    // The fresh message is newer than this catch-up: a second one leaves it alone.
    adapters[0].ctx!.caughtUp()
    await vi.advanceTimersByTimeAsync(0)
    expect(adapters[0].sent).toHaveLength(2)
  })

  it('re-posts nothing that never reached the chat app, or with approval messages off', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const { hub, store, config, adapters } = await seeded()
    vi.spyOn(store, 'listApprovals').mockReturnValue([approval])
    vi.spyOn(store, 'countRuns').mockReturnValue(0)
    adapters[0].ctx!.caughtUp()
    await vi.advanceTimersByTimeAsync(0)
    expect(adapters[0].sent).toEqual([])

    await hub.deliver(notice({ itemId: 'approval:a1' }))
    config.events.approval = false
    vi.setSystemTime(60_000)
    adapters[0].ctx!.caughtUp()
    await vi.advanceTimersByTimeAsync(0)
    expect(adapters[0].sent).toHaveLength(1)
    expect(adapters[0].edited).toEqual([])
  })

  it("notes a reply or withdrawal made in Kleron in the request's thread, never opening one", async () => {
    const { hub, config, adapters } = await seeded()
    expect(await hub.noteRequest('request:r1', { kind: 'replied', text: 'try again' })).toBeNull()
    await hub.deliver(parked)
    await hub.noteRequest('request:r1', { kind: 'replied', text: 'try **again**' })
    expect(adapters[0].sent[1]).toEqual({
      threadKey: 'request:r1',
      title: 'You replied in Kleron: try \\*\\*again\\*\\*',
      lines: []
    })
    config.detail = 'counts'
    await hub.noteRequest('request:r1', { kind: 'withdrawn', headline: 'Fix login' })
    expect(adapters[0].sent[2]).toMatchObject({ title: 'Withdrawn in Kleron.' })
  })

  it('drops waiting notices on dispose', async () => {
    vi.useFakeTimers()
    const { hub, adapters } = await seeded(3000)
    const a = hub.deliver(parked)
    await hub.dispose()
    expect(await a).toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(adapters[0].sent).toEqual([])
  })
})

describe('ConnectorHub: inbound owner allowlist (C8)', () => {
  const text = (userId: string, channelId: string): InboundEvent => ({
    kind: 'text',
    text: 'ship it',
    userId,
    channelId
  })
  const action = (userId: string, channelId: string): InboundEvent => ({
    kind: 'action',
    actionId: 'approve:a1',
    ref: { provider: 'discord', channelId, messageId: 'm1', threadId: 't1' },
    userId,
    ack: async () => {}
  })
  const pair = (userId: string, channelId: string): InboundEvent => ({
    kind: 'command',
    name: 'pair',
    args: { code: '123456' },
    userId,
    channelId,
    reply: async () => {}
  })

  it('passes the owner in the paired channel and drops everyone and everywhere else', async () => {
    const { hub, store, adapters, inbound } = setup()
    store.saveConnectorBinding(BINDING)
    await hub.sync()
    const emit = adapters[0].onInbound!
    const owner = text('u1', 'c1')
    const ownerAction = action('u1', 'c1')
    emit(owner)
    emit(ownerAction)
    emit(text('u2', 'c1'))
    emit(text('u1', 'c2'))
    emit(action('u2', 'c1'))
    emit(action('u1', 'c2'))
    emit(pair('u2', 'c1'))
    expect(inbound.mock.calls).toEqual([
      [owner, BINDING],
      [ownerAction, BINDING]
    ])
  })

  it('lets only a pair command through while unpaired', () => {
    expect(acceptsInbound(null, pair('anyone', 'any'))).toBe(true)
    expect(acceptsInbound(null, text('anyone', 'any'))).toBe(false)
    expect(acceptsInbound(null, action('anyone', 'any'))).toBe(false)
  })

  it('drops events from a stopped adapter, and a throwing handler never reaches it', async () => {
    const store = freshStore()
    store.saveConnectorBinding(BINDING)
    const adapters: FakeConnector[] = []
    const config: ConnectorConfig = {
      enabled: true,
      provider: 'discord',
      detail: 'counts',
      allowApprove: true,
      events: { approval: true, parked: true, finished: true, brief: true }
    }
    const inbound = vi.fn(() => {
      throw new Error('boom')
    })
    const hub = new ConnectorHub({
      store,
      settings: () => config,
      createAdapter: (p) => {
        const a = new FakeConnector(p)
        adapters.push(a)
        return a
      },
      inbound
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await hub.sync()
    const emit = adapters[0].onInbound!
    expect(() => emit(text('u1', 'c1'))).not.toThrow()
    expect(warn).toHaveBeenCalledWith('[familiar] connector text failed:', 'boom')
    config.enabled = false
    await hub.sync()
    emit(text('u1', 'c1'))
    expect(inbound).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })
})

describe('FamiliarStore: connector binding and thread map', () => {
  it('pairs, re-pairs and unpairs a provider', () => {
    const { db, store } = openStore()
    closers.push(() => db.close())
    expect(store.getConnectorBinding('discord')).toBeNull()
    store.saveConnectorBinding(BINDING)
    expect(store.getConnectorBinding('discord')).toEqual(BINDING)
    const telegram = {
      provider: 'telegram' as const,
      channelId: '-100',
      ownerUserId: '7',
      pairedAt: 2
    }
    store.saveConnectorBinding(telegram)
    store.saveConnectorBinding({ ...BINDING, channelId: 'c9', pairedAt: 3 })
    expect(store.getConnectorBinding('discord')).toMatchObject({ channelId: 'c9', pairedAt: 3 })
    expect(store.getConnectorBinding('telegram')).toEqual(telegram)
    store.deleteConnectorBinding('discord')
    expect(store.getConnectorBinding('discord')).toBeNull()
    expect(store.getConnectorBinding('telegram')).toEqual(telegram)
  })

  it('keeps a catch-up floor per provider and channel', () => {
    const store = freshStore()
    expect(store.getConnectorCursor('discord', 'c1')).toBeNull()
    store.setConnectorCursor('discord', 'c1', '900', 1)
    store.setConnectorCursor('discord', 'c1', '901', 2)
    store.setConnectorCursor('telegram', 'c1', '5', 2)
    expect(store.getConnectorCursor('discord', 'c1')).toBe('901')
    expect(store.getConnectorCursor('telegram', 'c1')).toBe('5')
    expect(store.getConnectorCursor('discord', 'c2')).toBeNull()
  })

  it('finds an item by its newest message, and a thread or message by its item', () => {
    const { db, store } = openStore()
    closers.push(() => db.close())
    const base = { provider: 'discord' as const, channelId: 'c1' }
    store.addConnectorRef({
      ...base,
      kind: 'request',
      itemId: 'request:r1',
      messageId: 'm1',
      threadId: 't1',
      createdAt: 1
    })
    store.addConnectorRef({
      ...base,
      kind: 'request',
      itemId: 'request:r1',
      messageId: 'm2',
      threadId: 't1',
      createdAt: 2
    })
    store.addConnectorRef({
      ...base,
      kind: 'approval',
      itemId: 'a1',
      messageId: 'm3',
      threadId: null,
      createdAt: 3
    })
    expect(store.latestConnectorRef('discord', 'request', 'request:r1')?.messageId).toBe('m2')
    expect(store.latestConnectorRef('telegram', 'request', 'request:r1')).toBeNull()
    expect(store.findConnectorRef('discord', { threadId: 't1' })?.itemId).toBe('request:r1')
    expect(store.findConnectorRef('discord', { messageId: 'm3' })).toEqual({
      ...base,
      kind: 'approval',
      itemId: 'a1',
      messageId: 'm3',
      threadId: null,
      createdAt: 3
    })
    expect(store.findConnectorRef('discord', { threadId: 'nope' })).toBeNull()
  })
})
