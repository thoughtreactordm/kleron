import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { DEFER_AFTER_MS, DISCORD_COMMANDS, DiscordConnector, render } from '../connectors/discord'
import { DiscordHttpError, type DiscordMessage, type DiscordRest } from '../connectors/discord/rest'
import type { ConnectorBinding, InboundEvent } from '../connectors/types'
import { setDiagnosticsSink } from '../../diagnostics/record'
import { FakeSocket } from './discordFakes'

const CHANNEL = '100000000000000001'
const THREAD = '100000000000000050'
const OWNER = '200000000000000001'
const BOT = '300000000000000001'
const GUILD = '400000000000000001'

const BINDING: ConnectorBinding = {
  provider: 'discord',
  guildId: GUILD,
  channelId: CHANNEL,
  ownerUserId: OWNER,
  pairedAt: 1
}

const msg = (id: string, channel: string, author = OWNER, content = `m${id}`): DiscordMessage => ({
  id,
  channel_id: channel,
  content,
  author: { id: author, ...(author === BOT && { bot: true }) }
})

type RestMethod =
  | 'gatewayBot'
  | 'createMessage'
  | 'editMessage'
  | 'startThread'
  | 'getChannel'
  | 'listMessages'
  | 'activeThreads'
  | 'putGuildCommands'
  | 'interactionCallback'
  | 'editOriginal'

type FakeRest = { [K in RestMethod]: Mock<DiscordRest[K]> }

function fakeRest(): FakeRest {
  let next = 500
  return {
    gatewayBot: vi.fn<DiscordRest['gatewayBot']>(async () => ({ url: 'wss://gw' })),
    createMessage: vi.fn<DiscordRest['createMessage']>(async (channel) =>
      msg(String(++next), channel, BOT)
    ),
    editMessage: vi.fn<DiscordRest['editMessage']>(async (channel, id) => msg(id, channel, BOT)),
    startThread: vi.fn<DiscordRest['startThread']>(async (_channel, messageId) => ({
      id: messageId,
      type: 11,
      parent_id: CHANNEL
    })),
    getChannel: vi.fn<DiscordRest['getChannel']>(async (id) =>
      id === THREAD ? { id, type: 11, parent_id: CHANNEL } : { id, type: 0 }
    ),
    listMessages: vi.fn<DiscordRest['listMessages']>(async () => []),
    activeThreads: vi.fn<DiscordRest['activeThreads']>(async () => ({
      threads: [{ id: THREAD, type: 11, parent_id: CHANNEL }]
    })),
    putGuildCommands: vi.fn<DiscordRest['putGuildCommands']>(async () => []),
    interactionCallback: vi.fn<DiscordRest['interactionCallback']>(async () => undefined),
    editOriginal: vi.fn<DiscordRest['editOriginal']>(async () => undefined)
  }
}

interface Connected {
  connector: DiscordConnector
  rest: FakeRest
  ws: FakeSocket
  events: InboundEvent[]
  floors: Map<string, string>
  threadMap: Map<string, string>
  caughtUp: ReturnType<typeof vi.fn>
}

async function connected(
  over: {
    binding?: ConnectorBinding | null
    floors?: Record<string, string>
    rest?: FakeRest
  } = {}
): Promise<Connected> {
  const rest = over.rest ?? fakeRest()
  const sockets: FakeSocket[] = []
  const events: InboundEvent[] = []
  const floors = new Map(Object.entries(over.floors ?? {}))
  const threadMap = new Map<string, string>()
  const binding = over.binding === undefined ? BINDING : over.binding
  const caughtUp = vi.fn()
  const connector = new DiscordConnector({
    token: 'tok',
    rest: rest as unknown as DiscordRest,
    socket: (url) => {
      const s = new FakeSocket(url)
      sockets.push(s)
      return s
    },
    random: () => 0.5,
    ctx: {
      binding: () => binding,
      threadFor: (key) => threadMap.get(key) ?? null,
      lastSeen: (c) => floors.get(c) ?? null,
      markSeen: (c, id) => void floors.set(c, id),
      caughtUp
    }
  })
  const started = connector.start((e) => events.push(e))
  await vi.advanceTimersByTimeAsync(0)
  const ws = sockets[0]
  ws.push(10, { heartbeat_interval: 40_000 })
  ws.push(
    0,
    {
      session_id: 's1',
      resume_gateway_url: 'wss://resume',
      user: { id: BOT },
      application: { id: BOT },
      guilds: [{ id: GUILD }]
    },
    { s: 1, t: 'READY' }
  )
  await started
  await vi.advanceTimersByTimeAsync(0)
  return { connector, rest, ws, events, floors, threadMap, caughtUp }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('DiscordConnector: interactions', () => {
  const click = {
    id: '600000000000000001',
    token: 'itok',
    type: 3,
    application_id: BOT,
    channel_id: CHANNEL,
    member: { user: { id: OWNER } },
    message: msg('700000000000000001', CHANNEL, BOT),
    data: { custom_id: 'fa:a1:a:deadbeef' }
  }

  it('sends a deferred ack inside 3 s when the hub is slow, then edits the answer in', async () => {
    const { connector, rest, ws, events } = await connected()
    ws.push(0, click, { s: 2, t: 'INTERACTION_CREATE' })
    await vi.advanceTimersByTimeAsync(0)
    expect(events[0]).toMatchObject({
      kind: 'action',
      actionId: 'fa:a1:a:deadbeef',
      userId: OWNER,
      ref: { provider: 'discord', channelId: CHANNEL, messageId: '700000000000000001' }
    })

    await vi.advanceTimersByTimeAsync(DEFER_AFTER_MS - 1)
    expect(rest.interactionCallback).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(DEFER_AFTER_MS).toBeLessThan(3000)
    expect(rest.interactionCallback).toHaveBeenCalledWith('600000000000000001', 'itok', { type: 6 })

    const ack = (events[0] as Extract<InboundEvent, { kind: 'action' }>).ack
    await ack({ title: 'Approved', lines: ['Pushed.'] })
    expect(rest.editOriginal).toHaveBeenCalledWith(BOT, 'itok', {
      content: '**Approved**\nPushed.',
      allowed_mentions: { parse: [], users: [] },
      embeds: [],
      components: []
    })
    await expect(ack({ title: 'again', lines: [] })).rejects.toThrow(/already answered/)
    await connector.stop()
  })

  it('answers a quick decision with UPDATE_MESSAGE and no deferred ack', async () => {
    const { connector, rest, ws, events } = await connected()
    ws.push(0, click, { s: 2, t: 'INTERACTION_CREATE' })
    await vi.advanceTimersByTimeAsync(0)
    await (events[0] as Extract<InboundEvent, { kind: 'action' }>).ack({
      title: 'Denied',
      lines: []
    })
    await vi.advanceTimersByTimeAsync(5000)
    expect(rest.interactionCallback).toHaveBeenCalledTimes(1)
    expect(rest.interactionCallback).toHaveBeenCalledWith('600000000000000001', 'itok', {
      type: 7,
      data: expect.objectContaining({ content: '**Denied**', components: [] })
    })
    await connector.stop()
  })

  it('turns a slash command into a command event with an ephemeral reply', async () => {
    const { connector, rest, ws, events } = await connected()
    ws.push(
      0,
      {
        id: '600000000000000002',
        token: 'ctok',
        type: 2,
        application_id: BOT,
        channel_id: CHANNEL,
        member: { user: { id: OWNER } },
        data: { name: 'tell', options: [{ name: 'text', value: 'fix CI' }] }
      },
      { s: 2, t: 'INTERACTION_CREATE' }
    )
    await vi.advanceTimersByTimeAsync(0)
    const event = events[0] as Extract<InboundEvent, { kind: 'command' }>
    expect(event).toMatchObject({
      kind: 'command',
      name: 'tell',
      args: { text: 'fix CI' },
      channelId: CHANNEL
    })
    await event.reply({ title: 'On it', lines: [] })
    expect(rest.interactionCallback).toHaveBeenCalledWith('600000000000000002', 'ctok', {
      type: 4,
      data: expect.objectContaining({ content: '**On it**', flags: 64 })
    })
    await connector.stop()
  })

  it("answers /tell's project autocomplete with the hub's choices, capped at 25", async () => {
    const { connector, rest, ws, events } = await connected()
    ws.push(
      0,
      {
        id: '600000000000000003',
        token: 'atok',
        type: 4,
        application_id: BOT,
        channel_id: CHANNEL,
        member: { user: { id: OWNER } },
        data: {
          name: 'tell',
          options: [
            { name: 'text', value: 'fix CI' },
            { name: 'project', value: 'kle', focused: true }
          ]
        }
      },
      { s: 2, t: 'INTERACTION_CREATE' }
    )
    await vi.advanceTimersByTimeAsync(0)
    const event = events[0] as Extract<InboundEvent, { kind: 'suggest' }>
    expect(event).toMatchObject({ kind: 'suggest', option: 'project', query: 'kle' })
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `P${i}`, value: `id${i}` }))
    await event.respond(many)
    expect(rest.interactionCallback).toHaveBeenCalledWith('600000000000000003', 'atok', {
      type: 8,
      data: { choices: many.slice(0, 25) }
    })
    await connector.stop()
  })

  it('registers the commands on the paired guild, and everywhere while unpaired', async () => {
    const paired = await connected()
    expect(paired.rest.putGuildCommands).toHaveBeenCalledWith(BOT, GUILD, DISCORD_COMMANDS)
    await paired.connector.stop()
    expect(DISCORD_COMMANDS.map((c) => c.name)).toEqual([
      'tell',
      'status',
      'pause',
      'resume',
      'pair'
    ])

    const unpaired = await connected({ binding: null })
    expect(unpaired.rest.putGuildCommands).toHaveBeenCalledWith(BOT, GUILD, DISCORD_COMMANDS)
    await expect(unpaired.connector.send({ title: 'x', lines: [] })).rejects.toThrow(/not paired/)
    await unpaired.connector.stop()
  })
})

describe('DiscordConnector: messages', () => {
  it('reports a message in a thread with its channel and thread, and ignores bots', async () => {
    const { connector, ws, events } = await connected()
    ws.push(0, msg('800000000000000001', THREAD), { s: 2, t: 'MESSAGE_CREATE' })
    ws.push(0, msg('800000000000000002', CHANNEL, BOT), { s: 3, t: 'MESSAGE_CREATE' })
    ws.push(0, msg('800000000000000003', CHANNEL), { s: 4, t: 'MESSAGE_CREATE' })
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual([
      {
        kind: 'text',
        text: 'm800000000000000001',
        userId: OWNER,
        channelId: CHANNEL,
        threadId: THREAD
      },
      { kind: 'text', text: 'm800000000000000003', userId: OWNER, channelId: CHANNEL }
    ])
    await connector.stop()
  })

  it('records a channel lookup that failed, so a reply lost to it can be explained', async () => {
    const sink = vi.fn(() => true)
    setDiagnosticsSink(sink)
    const { connector, rest, ws } = await connected()
    rest.getChannel.mockRejectedValueOnce(new Error('503'))
    ws.push(0, msg('800000000000000001', '100000000000000099'), { s: 2, t: 'MESSAGE_CREATE' })
    await vi.advanceTimersByTimeAsync(0)
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warn',
        data: expect.objectContaining({ channelId: '100000000000000099' })
      })
    )
    setDiagnosticsSink(null)
    await connector.stop()
  })

  it('catches up on the channel and its threads after the floor, oldest first, and only once', async () => {
    const rest = fakeRest()
    rest.listMessages.mockImplementation(async (channel) =>
      channel === CHANNEL
        ? [msg('900000000000000003', CHANNEL), msg('900000000000000002', CHANNEL, BOT)]
        : [msg('900000000000000009', THREAD)]
    )
    const { connector, ws, events, floors, caughtUp } = await connected({
      rest,
      floors: {
        [CHANNEL]: '900000000000000001',
        [THREAD]: '900000000000000001'
      }
    })
    expect(rest.listMessages).toHaveBeenCalledWith(CHANNEL, {
      after: '900000000000000001',
      limit: 100
    })
    expect(rest.listMessages).toHaveBeenCalledWith(THREAD, {
      after: '900000000000000001',
      limit: 100
    })
    expect(events.map((e) => e.kind === 'text' && e.text)).toEqual([
      'm900000000000000003',
      'm900000000000000009'
    ])
    expect(floors.get(CHANNEL)).toBe('900000000000000003')
    // The hub hears once catch-up is through, so its re-post follows what was typed (§3.4).
    expect(caughtUp).toHaveBeenCalledTimes(1)

    // The same message arriving live after catch-up isn't delivered twice.
    ws.push(0, msg('900000000000000003', CHANNEL), { s: 5, t: 'MESSAGE_CREATE' })
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toHaveLength(2)
    await connector.stop()
  })

  it('sets a floor without replaying history on its first session', async () => {
    const rest = fakeRest()
    rest.listMessages.mockImplementation(async () => [msg('910000000000000007', CHANNEL)])
    const { connector, events, floors } = await connected({ rest, floors: {} })
    expect(rest.listMessages).toHaveBeenCalledWith(CHANNEL, { limit: 1 })
    expect(events).toEqual([])
    expect(floors.get(CHANNEL)).toBe('910000000000000007')
    await connector.stop()
  })

  it('has nothing to catch up on, and says nothing, before pairing', async () => {
    const { connector, caughtUp } = await connected({ binding: null })
    expect(caughtUp).not.toHaveBeenCalled()
    await connector.stop()
  })
})

describe('DiscordConnector: sending', () => {
  it('opens one thread per threadKey and posts the rest of the request in it', async () => {
    const { connector, rest } = await connected()
    const first = await connector.send({
      threadKey: 'request:r1',
      title: 'Fix CI',
      lines: ['Queued.']
    })
    expect(first).toEqual({
      provider: 'discord',
      channelId: CHANNEL,
      messageId: '501',
      threadId: '501'
    })
    expect(rest.startThread).toHaveBeenCalledWith(CHANNEL, '501', 'Fix CI')
    const second = await connector.send({ threadKey: 'request:r1', title: 'Done', lines: [] })
    expect(rest.createMessage).toHaveBeenLastCalledWith('501', expect.anything())
    expect(second).toMatchObject({ messageId: '502', threadId: '501' })
    await connector.stop()
  })

  it("reuses the hub's thread for a key, and starts a new one when that thread is gone", async () => {
    const { connector, rest, threadMap } = await connected()
    threadMap.set('request:r2', THREAD)
    rest.createMessage.mockRejectedValueOnce(new DiscordHttpError(404, 10003, 'Unknown Channel'))
    const ref = await connector.send({ threadKey: 'request:r2', title: 'Back', lines: [] })
    expect(rest.createMessage.mock.calls.map(([c]) => c)).toEqual([THREAD, CHANNEL])
    expect(ref.threadId).toBe(ref.messageId)
    await connector.stop()
  })

  it('edits a thread starter in the channel and a reply in its thread', async () => {
    const { connector, rest } = await connected()
    await connector.edit(
      { provider: 'discord', channelId: CHANNEL, messageId: THREAD, threadId: THREAD },
      { title: 'a', lines: [] }
    )
    await connector.edit(
      {
        provider: 'discord',
        channelId: CHANNEL,
        messageId: '950000000000000001',
        threadId: THREAD
      },
      { title: 'b', lines: [] }
    )
    expect(rest.editMessage.mock.calls.map(([c, m]) => [c, m])).toEqual([
      [CHANNEL, THREAD],
      [THREAD, '950000000000000001']
    ])
    await connector.stop()
  })

  it('shows lost access in status until a send works again', async () => {
    const { connector, rest } = await connected()
    rest.createMessage.mockRejectedValueOnce(new DiscordHttpError(403, 50001, 'Missing Access'))
    await expect(connector.send({ title: 'x', lines: [] })).rejects.toThrow()
    expect(connector.status()).toEqual({
      state: 'error',
      message: expect.stringMatching(/can't post in the paired channel/)
    })
    await connector.send({ title: 'y', lines: [] })
    expect(connector.status()).toEqual({ state: 'connected' })
    await connector.stop()
    expect(connector.status()).toEqual({ state: 'off' })
  })

  it('mentions only the owner, only when asked, and clips to 2000 characters', () => {
    const out = render(
      {
        title: 'Pip needs your approval',
        lines: ['@everyone ' + 'x'.repeat(3000)],
        mentionOwner: true,
        actions: [{ id: 'fa:a1:a:12345678', label: 'Approve', style: 'primary' }]
      },
      BINDING,
      false
    )
    expect(out.allowed_mentions).toEqual({ parse: [], users: [OWNER] })
    expect(String(out.content)).toMatch(
      new RegExp(`^<@${OWNER}> \\*\\*Pip needs your approval\\*\\*`)
    )
    expect(String(out.content)).toHaveLength(2000)
    expect(out.components).toEqual([
      {
        type: 1,
        components: [{ type: 2, style: 1, label: 'Approve', custom_id: 'fa:a1:a:12345678' }]
      }
    ])
    expect(render({ title: 't', lines: [] }, BINDING, false)).not.toHaveProperty('components')
  })

  it('refuses to start without a token', async () => {
    const connector = new DiscordConnector({
      token: ' ',
      ctx: {
        binding: () => null,
        threadFor: () => null,
        lastSeen: () => null,
        markSeen: () => {},
        caughtUp: () => {}
      }
    })
    await expect(connector.start(() => {})).rejects.toThrow(/Add the Discord bot token/)
  })
})
