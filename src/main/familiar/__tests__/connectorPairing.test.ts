import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConnectorHub } from '../connectors/hub'
import {
  DISCORD_INVITE_PERMISSIONS,
  PAIR_ATTEMPTS,
  PAIR_CODE_TTL_MS,
  discordInviteUrl,
  discordPairing,
  type BotIdentity,
  type PairingPlatform
} from '../connectors/pairing'
import { DISCORD_COMMANDS } from '../connectors/discord'
import { DiscordHttpError, type DiscordRest } from '../connectors/discord/rest'
import type {
  ChatConnector,
  ConnectorConfig,
  ConnectorStatus,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from '../connectors/types'
import type { FamiliarStore } from '../store'
import { openStore } from './storeHarness'

class FakeConnector implements ChatConnector {
  readonly provider = 'discord' as const
  sent: OutboundMessage[] = []
  state: ConnectorStatus['state'] = 'off'
  onInbound: ((e: InboundEvent) => void) | null = null
  async start(onInbound: (e: InboundEvent) => void): Promise<void> {
    this.onInbound = onInbound
    this.state = 'connected'
  }
  async stop(): Promise<void> {
    this.state = 'off'
  }
  async send(msg: OutboundMessage): Promise<MessageRef> {
    this.sent.push(msg)
    return { provider: 'discord', channelId: 'c1', messageId: `m${this.sent.length}` }
  }
  async edit(): Promise<void> {
    // Edits aren't under test here.
  }
  status(): ConnectorStatus {
    return { state: this.state }
  }
}

class FakePlatform implements PairingPlatform {
  guildIds = ['g1', 'g2']
  registered = new Map<string, boolean>()
  visible = true
  identifies = 0
  identifyError: Error | null = null
  async identify(): Promise<BotIdentity> {
    this.identifies++
    if (this.identifyError) throw this.identifyError
    return { id: 'bot', name: 'Pipbot', inviteUrl: discordInviteUrl('app1') }
  }
  async guilds(): Promise<string[]> {
    return this.guildIds
  }
  async commands(guildId: string, on: boolean): Promise<void> {
    this.registered.set(guildId, on)
  }
  async canSee(): Promise<boolean> {
    return this.visible
  }
}

const closers: (() => void)[] = []
afterEach(() => {
  while (closers.length) closers.pop()!()
})

interface Setup {
  hub: ConnectorHub
  store: FamiliarStore
  adapter: FakeConnector
  platform: () => FakePlatform
  dropToken: () => void
  inbound: ReturnType<typeof vi.fn>
  changed: ReturnType<typeof vi.fn>
}

function setup(over: Partial<ConnectorConfig> = {}): Setup {
  const { db, store } = openStore()
  closers.push(() => db.close())
  const config: ConnectorConfig = {
    enabled: true,
    provider: 'discord',
    detail: 'summaries',
    allowApprove: true,
    events: { approval: true, parked: true, finished: true, brief: true },
    ...over
  }
  const adapter = new FakeConnector()
  let platform: FakePlatform | null = new FakePlatform()
  const inbound = vi.fn()
  const changed = vi.fn()
  const hub = new ConnectorHub({
    store,
    settings: () => config,
    createAdapter: () => adapter,
    platform: () => platform,
    name: () => 'Pip',
    host: () => 'desk',
    changed,
    inbound
  })
  return {
    hub,
    store: store as FamiliarStore,
    adapter,
    platform: () => platform!,
    dropToken: () => {
      platform = null
    },
    inbound,
    changed
  }
}

/** A `/pair` as the adapter emits it, with its ephemeral reply captured. */
function pairCommand(
  code: string,
  over: Partial<{ userId: string; channelId: string }> = {}
): { event: InboundEvent; replies: OutboundMessage[] } {
  const replies: OutboundMessage[] = []
  const event: InboundEvent = {
    kind: 'command',
    name: 'pair',
    args: { code },
    userId: over.userId ?? 'owner',
    channelId: over.channelId ?? 'familiar',
    guildId: 'g1',
    reply: async (msg) => {
      replies.push(msg)
    }
  }
  return { event, replies }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('Discord invite link', () => {
  it('asks for exactly the seven permissions, as a server install with both scopes', () => {
    // Embed Links (14) and Manage Webhooks (29) are the squad's identity (WS37-21).
    const bits = [10, 11, 14, 16, 29, 35, 38].reduce((sum, b) => sum + 2 ** b, 0)
    expect(DISCORD_INVITE_PERMISSIONS).toBe(String(bits))
    const url = new URL(discordInviteUrl('123'))
    expect(url.searchParams.get('client_id')).toBe('123')
    expect(url.searchParams.get('scope')).toBe('bot applications.commands')
    expect(url.searchParams.get('permissions')).toBe('309774601216')
    expect(url.searchParams.get('integration_type')).toBe('0')
  })

  it('checks the token and builds the invite from the application id', async () => {
    const rest = {
      me: vi.fn(async () => ({ id: 'u9', username: 'Pipbot' })),
      application: vi.fn(async () => ({ id: 'app7' })),
      guilds: vi.fn(async () => [{ id: 'g1' }]),
      putGuildCommands: vi.fn(async () => ({})),
      getChannel: vi.fn(async () => {
        throw new DiscordHttpError(403, 50001, 'Missing Access')
      })
    }
    const platform = discordPairing('tok', rest as unknown as DiscordRest)!
    expect(await platform.identify()).toEqual({
      id: 'u9',
      name: 'Pipbot',
      inviteUrl: discordInviteUrl('app7')
    })
    await platform.commands('g1', true)
    await platform.commands('g1', false)
    expect(rest.putGuildCommands).toHaveBeenNthCalledWith(1, 'app7', 'g1', DISCORD_COMMANDS)
    expect(rest.putGuildCommands).toHaveBeenNthCalledWith(2, 'app7', 'g1', [])
    expect(rest.application).toHaveBeenCalledTimes(1)
    expect(await platform.canSee('c1')).toBe(false)
  })

  it('says a refused token plainly, and has no platform without one', async () => {
    const rest = {
      me: async () => {
        throw new DiscordHttpError(401, 0, 'GET /users/@me → 401: 401: Unauthorized')
      },
      application: async () => ({ id: 'a' })
    }
    await expect(discordPairing('bad', rest as unknown as DiscordRest)!.identify()).rejects.toThrow(
      /refused the bot token/
    )
    expect(discordPairing('  ')).toBeNull()
  })
})

describe('ConnectorHub pairing', () => {
  it('registers /pair on every server, then binds the owner on a matching code', async () => {
    const t = setup()
    await t.hub.sync()
    const { code, expiresAt } = await t.hub.pair()
    expect(code).toMatch(/^\d{6}$/)
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(PAIR_CODE_TTL_MS)
    expect([...t.platform().registered]).toEqual([
      ['g1', true],
      ['g2', true]
    ])

    const { event, replies } = pairCommand(code)
    t.adapter.onInbound!(event)
    await flush()
    expect(t.store.getConnectorBinding('discord')).toMatchObject({
      guildId: 'g1',
      channelId: 'familiar',
      ownerUserId: 'owner'
    })
    expect(replies[0].title).toBe('Paired with Kleron on desk')
    // Commands stay only on the paired server.
    await flush()
    expect(t.platform().registered.get('g2')).toBe(false)
    expect(t.inbound).not.toHaveBeenCalled()
    expect(t.changed).toHaveBeenCalled()

    const overview = await t.hub.overview()
    expect(overview).toMatchObject({
      state: 'connected',
      bot: { name: 'Pipbot' },
      paired: { channelId: 'familiar' },
      pending: null
    })
  })

  it('ignores a wrong code, burns the code after too many, and never replies', async () => {
    const t = setup()
    await t.hub.sync()
    const { code } = await t.hub.pair()
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < PAIR_ATTEMPTS - 1; i++) {
      const { event, replies } = pairCommand(wrong)
      t.adapter.onInbound!(event)
      await flush()
      expect(replies).toEqual([])
    }
    expect((await t.hub.overview()).pending?.code).toBe(code)
    t.adapter.onInbound!(pairCommand(wrong).event)
    await flush()
    expect((await t.hub.overview()).pending).toBeNull()
    // The right code is no good once burned.
    t.adapter.onInbound!(pairCommand(code).event)
    await flush()
    expect(t.store.getConnectorBinding('discord')).toBeNull()
  })

  it('ignores an expired code', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const t = setup()
      await t.hub.sync()
      const { code } = await t.hub.pair()
      vi.setSystemTime(Date.now() + PAIR_CODE_TTL_MS)
      const { event, replies } = pairCommand(code)
      t.adapter.onInbound!(event)
      await flush()
      expect(replies).toEqual([])
      expect(t.store.getConnectorBinding('discord')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a /pair from anyone else once paired (C8)', async () => {
    const t = setup()
    await t.hub.sync()
    const { code } = await t.hub.pair()
    t.adapter.onInbound!(pairCommand(code).event)
    await flush()
    const { event, replies } = pairCommand(code, { userId: 'stranger' })
    t.adapter.onInbound!(event)
    await flush()
    expect(replies).toEqual([])
    expect(t.store.getConnectorBinding('discord')?.ownerUserId).toBe('owner')
    await expect(t.hub.pair()).rejects.toThrow(/Already paired/)
  })

  it('warns in the reply when the bot cannot see the channel', async () => {
    const t = setup()
    await t.hub.sync()
    t.platform().visible = false
    const { code } = await t.hub.pair()
    const { event, replies } = pairCommand(code)
    t.adapter.onInbound!(event)
    await flush()
    expect(replies[0].lines.join(' ')).toMatch(/can't see this channel/)
  })

  it("won't pair while off, disconnected, or with the bot in no server", async () => {
    const off = setup({ enabled: false })
    await expect(off.hub.pair()).rejects.toThrow(/Turn on Chat app/)

    const t = setup()
    await expect(t.hub.pair()).rejects.toThrow(/isn't connected/)
    await t.hub.sync()
    t.platform().guildIds = []
    await expect(t.hub.pair()).rejects.toThrow(/isn't in a server yet/)
  })

  it('unpair clears the binding, its floors and the paired server commands', async () => {
    const t = setup()
    await t.hub.sync()
    const { code } = await t.hub.pair()
    t.adapter.onInbound!(pairCommand(code).event)
    await flush()
    t.store.setConnectorCursor('discord', 'familiar', '42')
    await t.hub.unpair()
    expect(t.store.getConnectorBinding('discord')).toBeNull()
    expect(t.store.getConnectorCursor('discord', 'familiar')).toBeNull()
    expect(t.platform().registered.get('g1')).toBe(false)
  })

  it('a new token unpairs, forgets the old bot and reconnects', async () => {
    const t = setup()
    await t.hub.sync()
    const { code } = await t.hub.pair()
    t.adapter.onInbound!(pairCommand(code).event)
    await flush()
    await t.hub.overview()
    expect(t.platform().identifies).toBe(1)
    await t.hub.tokenChanged('discord')
    expect(t.store.getConnectorBinding('discord')).toBeNull()
    expect(t.adapter.state).toBe('connected')
    await t.hub.overview()
    expect(t.platform().identifies).toBe(2)

    t.dropToken()
    await t.hub.tokenChanged('discord')
    expect((await t.hub.overview()).bot).toBeNull()
  })

  it('reports a refused token on the overview', async () => {
    const t = setup()
    t.platform().identifyError = new Error('Discord refused the bot token.')
    const overview = await t.hub.overview()
    expect(overview.bot).toBeNull()
    expect(overview.tokenError).toMatch(/refused/)
  })
})

describe('ConnectorHub test message', () => {
  it("posts Name: test message with buttons whose click edits it, without reaching Familiar's inbound", async () => {
    const t = setup()
    await t.hub.sync()
    await expect(t.hub.sendTest()).rejects.toThrow(/Pair a channel first/)
    const { code } = await t.hub.pair()
    t.adapter.onInbound!(pairCommand(code).event)
    await flush()

    await t.hub.sendTest()
    const msg = t.adapter.sent[0]
    expect(msg.title).toBe('Pip: test message')
    expect(msg.actions?.map((a) => a.label)).toEqual(['Approve', 'Deny'])

    const acks: OutboundMessage[] = []
    t.adapter.onInbound!({
      kind: 'action',
      actionId: msg.actions![1].id,
      userId: 'owner',
      ref: { provider: 'discord', channelId: 'familiar', messageId: 'm1' },
      ack: async (outcome) => {
        acks.push(outcome)
      }
    })
    await flush()
    expect(acks[0]).toMatchObject({ title: 'Pip: test message' })
    expect(acks[0].actions).toBeUndefined()
    expect(acks[0].lines[0]).toMatch(/Deny reached Kleron/)
    expect(t.inbound).not.toHaveBeenCalled()

    // A stranger's click is dropped.
    t.adapter.onInbound!({
      kind: 'action',
      actionId: msg.actions![0].id,
      userId: 'stranger',
      ref: { provider: 'discord', channelId: 'familiar', messageId: 'm1' },
      ack: async (outcome) => {
        acks.push(outcome)
      }
    })
    await flush()
    expect(acks).toHaveLength(1)
  })
})
