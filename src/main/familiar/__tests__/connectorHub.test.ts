import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FamiliarNotice } from '../../../shared/familiar/types'
import { ConnectorHub, acceptsInbound, deliverConnector } from '../connectors/hub'
import type {
  ChatConnector,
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
  async edit(): Promise<void> {
    this.edits++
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

function setup(over: Partial<ConnectorConfig> = {}): {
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
    createAdapter: (provider) => {
      const a = new FakeConnector(provider)
      adapters.push(a)
      return a
    },
    inbound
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
    // Never the body: what reaches the chat app at this stage is push's title and counts.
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
