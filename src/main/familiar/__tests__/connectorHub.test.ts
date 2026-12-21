import { afterEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({
  records: [] as Array<{
    level: string
    tag: string
    msg: string
    data?: Record<string, unknown>
  }>
}))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: (typeof diag.records)[number]) => {
    diag.records.push(r)
    return true
  }
}))

import { ConnectorHub, acceptsInbound } from '../connectors/hub'
import type { ConnectorTables } from '../connectors/connectorTables'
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
import { openSquadStore } from './squadDbHarness'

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

function freshStore(): ConnectorTables {
  const { db, store } = openSquadStore()
  closers.push(() => db.close())
  return store.connector
}

function setup(over: Partial<ConnectorConfig> = {}): {
  hub: ConnectorHub
  store: ConnectorTables
  config: ConnectorConfig
  adapters: FakeConnector[]
  inbound: ReturnType<typeof vi.fn>
} {
  const store = freshStore()
  const config: ConnectorConfig = { enabled: true, provider: 'discord', ...over }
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
    inbound
  })
  return { hub, store, config, adapters, inbound }
}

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
      settings: () => ({ enabled: true, provider: 'discord' }),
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
      settings: () => ({ enabled: true, provider: 'telegram' }),
      createAdapter: () => null
    })
    await hub.sync()
    expect(hub.status()).toEqual({
      state: 'error',
      message: 'Kleron has no telegram connector yet.'
    })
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
    const config: ConnectorConfig = { enabled: true, provider: 'discord' }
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
    diag.records.length = 0
    await hub.sync()
    const emit = adapters[0].onInbound!
    expect(() => emit(text('u1', 'c1'))).not.toThrow()
    expect(diag.records).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        tag: 'familiar',
        msg: 'a connector step failed',
        data: expect.objectContaining({
          kind: 'text',
          error: expect.objectContaining({ message: 'boom' })
        })
      })
    )
    config.enabled = false
    await hub.sync()
    emit(text('u1', 'c1'))
    expect(inbound).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })
})

describe('connector tables: binding and thread map', () => {
  it('pairs, re-pairs and unpairs a provider', () => {
    const store = freshStore()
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
    const store = freshStore()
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
