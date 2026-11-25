// Each Familiar posts as itself on Discord (spec-familiar-squad U30): through
// its own channel webhook, or from the bot with the Familiar as embed author.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiscordConnector, render } from '../connectors/discord'
import { DiscordHttpError, type DiscordRest } from '../connectors/discord/rest'
import type { ConnectorBinding, ConnectorSpeaker, ConnectorWebhook } from '../connectors/types'

const CHANNEL = '100000000000000001'
const BINDING: ConnectorBinding = {
  provider: 'discord',
  guildId: '400000000000000001',
  channelId: CHANNEL,
  ownerUserId: '200000000000000001',
  pairedAt: 1
}

const VIVI: ConnectorSpeaker = { id: 'vivi', name: 'Vivi', avatar: { key: 'k1', png: 'UE5H' } }

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the fakes' own types
function setup(over: { refuse?: boolean; cantKeep?: boolean } = {}) {
  const hooks = new Map<string, ConnectorWebhook>()
  let made = 0
  const rest = {
    createMessage: vi.fn(async () => ({
      id: '900',
      channel_id: CHANNEL,
      content: '',
      author: { id: 'b' }
    })),
    editMessage: vi.fn(async () => ({
      id: '900',
      channel_id: CHANNEL,
      content: '',
      author: { id: 'b' }
    })),
    createWebhook: vi.fn(async () => {
      if (over.refuse) throw new DiscordHttpError(403, 50013, 'Missing Permissions')
      made++
      return { id: `70000000000000000${made}`, token: `tok${made}`, avatar: 'abc' }
    }),
    modifyWebhook: vi.fn(async (id: string) => ({ id, avatar: 'def' })),
    executeWebhook: vi.fn(async () => ({
      id: '901',
      channel_id: CHANNEL,
      content: '',
      author: { id: 'w' },
      webhook_id: 'x'
    }))
  }
  const connector = new DiscordConnector({
    token: 'bot',
    rest: rest as unknown as DiscordRest,
    ctx: {
      binding: () => BINDING,
      threadFor: () => null,
      lastSeen: () => null,
      markSeen: () => {},
      caughtUp: () => {},
      webhook: (channel, familiar) => hooks.get(`${channel}:${familiar}`) ?? null,
      saveWebhook: (h) => void hooks.set(`${h.channelId}:${h.familiar}`, h),
      dropWebhook: (channel, familiar) => void hooks.delete(`${channel}:${familiar}`),
      canSaveWebhook: () => !over.cantKeep
    }
  })
  return { connector, rest, hooks }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DiscordConnector: Familiar identity', () => {
  it("posts through the Familiar's webhook, made once with its avatar and reused", async () => {
    const { connector, rest, hooks } = setup()
    await connector.send({ title: '', lines: ['hello'], speaker: VIVI })
    await connector.send({ title: '', lines: ['again'], speaker: VIVI })
    expect(rest.createWebhook).toHaveBeenCalledTimes(1)
    expect(rest.createWebhook).toHaveBeenCalledWith(CHANNEL, {
      name: 'Vivi',
      avatar: 'data:image/png;base64,UE5H'
    })
    expect(rest.executeWebhook).toHaveBeenCalledTimes(2)
    const [, token, payload] = rest.executeWebhook.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, unknown>
    ]
    expect(token).toBe('tok1')
    expect(payload).toMatchObject({ content: 'hello', username: 'Vivi' })
    expect(payload.allowed_mentions).toEqual({ parse: [] })
    expect(rest.createMessage).not.toHaveBeenCalled()
    expect(hooks.get(`${CHANNEL}:vivi`)?.avatarUrl).toBe(
      'https://cdn.discordapp.com/avatars/700000000000000001/abc.png'
    )
  })

  it('uploads a changed avatar to the same webhook instead of making another', async () => {
    const { connector, rest } = setup()
    await connector.prepareSpeakers([VIVI])
    await connector.prepareSpeakers([{ ...VIVI, avatar: { key: 'k2', png: 'TkVX' } }])
    expect(rest.createWebhook).toHaveBeenCalledTimes(1)
    expect(rest.modifyWebhook).toHaveBeenCalledWith('700000000000000001', {
      name: 'Vivi',
      avatar: 'data:image/png;base64,TkVX'
    })
  })

  it('makes a new webhook when the old one was deleted in Discord', async () => {
    const { connector, rest } = setup()
    await connector.prepareSpeakers([VIVI])
    rest.executeWebhook.mockRejectedValueOnce(new DiscordHttpError(404, 10015, 'Unknown Webhook'))
    await connector.send({ title: '', lines: ['hi'], speaker: VIVI })
    expect(rest.createWebhook).toHaveBeenCalledTimes(2)
    expect(rest.executeWebhook).toHaveBeenCalledTimes(2)
  })

  it('falls back to the bot with an embed author, and says why once, without Manage Webhooks', async () => {
    const { connector, rest } = setup({ refuse: true })
    await connector.send({ title: '', lines: ['one'], speaker: VIVI })
    await connector.send({ title: '', lines: ['two'], speaker: VIVI })
    const posts = rest.createMessage.mock.calls.map((c) => (c as unknown[])[1]) as Record<
      string,
      unknown
    >[]
    // The notice, then both messages from the bot.
    expect(posts).toHaveLength(3)
    expect(String(posts[0].content)).toContain('Manage Webhooks')
    expect(posts[1].embeds).toEqual([{ author: { name: 'Vivi' }, description: 'one' }])
    // Refused once: not asked again until WEBHOOK_RETRY_MS has passed.
    expect(rest.createWebhook).toHaveBeenCalledTimes(1)
    expect(rest.executeWebhook).not.toHaveBeenCalled()
  })

  it("makes no webhook, and the bot posts, when its token can't be kept (WS38-1)", async () => {
    const { connector, rest, hooks } = setup({ cantKeep: true })
    await connector.send({ title: '', lines: ['hi'], speaker: VIVI })
    expect(rest.createWebhook).not.toHaveBeenCalled()
    expect(rest.executeWebhook).not.toHaveBeenCalled()
    expect(hooks.size).toBe(0)
    const posts = rest.createMessage.mock.calls.map((c) => (c as unknown[])[1]) as Record<
      string,
      unknown
    >[]
    expect(posts).toHaveLength(1)
    expect(posts[0].embeds).toEqual([{ author: { name: 'Vivi' }, description: 'hi' }])
  })

  it('posts a message with buttons from the bot, with the webhook avatar as the author icon', async () => {
    const { connector, rest } = setup()
    await connector.prepareSpeakers([VIVI])
    await connector.send({
      title: 'Wants to post',
      lines: ['Job: x'],
      speaker: VIVI,
      mentionOwner: true,
      actions: [{ id: 'ask:1:do', label: 'Send', style: 'primary' }]
    })
    expect(rest.executeWebhook).not.toHaveBeenCalled()
    const payload = (rest.createMessage.mock.calls[0] as unknown[])[1] as Record<string, unknown>
    expect(payload.content).toBe(`<@${BINDING.ownerUserId}>`)
    expect(payload.embeds).toEqual([
      {
        author: {
          name: 'Vivi',
          icon_url: 'https://cdn.discordapp.com/avatars/700000000000000001/abc.png'
        },
        description: '**Wants to post**\nJob: x'
      }
    ])
    expect(payload.components).toHaveLength(1)
  })

  it('keeps a plain message as content when it has no speaker', () => {
    const out = render({ title: 'T', lines: ['a'] }, BINDING, false)
    expect(out.content).toBe('**T**\na')
    expect(out.embeds).toBeUndefined()
  })
})
