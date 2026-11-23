import { describe, expect, it } from 'vitest'
import {
  DISCORD_API,
  DiscordHttpError,
  DiscordRest,
  redactPath,
  routeKey,
  type DiscordFetch
} from '../connectors/discord/rest'

interface Reply {
  status?: number
  body?: unknown
  headers?: Record<string, string>
}

/** A fetch that answers from a script, on a clock the test owns. */
interface Harness {
  rest: DiscordRest
  calls: { url: string; init: RequestInit; at: number }[]
  slept: number[]
}

function harness(replies: Reply[]): Harness {
  let clock = 1_000_000
  const calls: { url: string; init: RequestInit; at: number }[] = []
  const slept: number[] = []
  const fetchImpl: DiscordFetch = async (url, init) => {
    calls.push({ url, init, at: clock })
    const r = replies.shift() ?? {}
    const status = r.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(r.headers ?? {}),
      text: async () => (r.body === undefined ? '' : JSON.stringify(r.body))
    }
  }
  const rest = new DiscordRest({
    token: 'secret-bot-token',
    fetch: fetchImpl,
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms)
      clock += ms
    }
  })
  return { rest, calls, slept }
}

describe('DiscordRest', () => {
  it('waits out a 429 for its retry_after, then sends again', async () => {
    const { rest, calls, slept } = harness([
      {
        status: 429,
        body: { message: 'You are being rate limited.', retry_after: 1.5, global: false }
      },
      { body: { id: 'm1' } }
    ])
    const sent = await rest.createMessage('111111111111111111', { content: 'hi' })
    expect(sent).toEqual({ id: 'm1' })
    expect(slept).toEqual([1500])
    expect(calls).toHaveLength(2)
    expect(calls[1].at - calls[0].at).toBe(1500)
    expect(calls[0].url).toBe(`${DISCORD_API}/channels/111111111111111111/messages`)
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bot secret-bot-token' })
  })

  it("sends a webhook's own token in the path, and not the bot's", async () => {
    const { rest, calls } = harness([{ body: { id: 'm2' } }])
    await rest.executeWebhook('700000000000000001', 'hook-token', { content: 'hi' })
    expect(calls[0].url).toBe(`${DISCORD_API}/webhooks/700000000000000001/hook-token?wait=true`)
    expect(calls[0].init.headers).not.toHaveProperty('Authorization')
  })

  it('holds a global 429 across routes', async () => {
    const { rest, slept } = harness([
      { status: 429, body: { retry_after: 2, global: true } },
      { body: {} },
      { body: {} }
    ])
    await rest.createMessage('111111111111111111', {})
    await rest.getChannel('222222222222222222')
    expect(slept).toEqual([2000])
  })

  it('gives up after four 429s', async () => {
    const { rest } = harness(
      Array.from({ length: 4 }, () => ({ status: 429, body: { retry_after: 0.1 } }))
    )
    await expect(rest.gatewayBot()).rejects.toThrow(/still rate limited after 4 tries/)
  })

  it('waits for a spent bucket to reset, per channel', async () => {
    const spent = {
      'x-ratelimit-bucket': 'abc',
      'x-ratelimit-limit': '5',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset-after': '0.8'
    }
    const { rest, slept } = harness([{ body: {}, headers: spent }, { body: {} }, { body: {} }])
    await rest.createMessage('111111111111111111', {})
    // Another channel has its own bucket: no wait.
    await rest.createMessage('222222222222222222', {})
    expect(slept).toEqual([])
    await rest.createMessage('111111111111111111', {})
    expect(slept).toEqual([800])
  })

  it('runs one request at a time per route, so the count holds', async () => {
    const spent = {
      'x-ratelimit-bucket': 'abc',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset-after': '1'
    }
    const { rest, slept } = harness([{ body: {}, headers: spent }, { body: {} }])
    await Promise.all([
      rest.createMessage('111111111111111111', {}),
      rest.createMessage('111111111111111111', {})
    ])
    expect(slept).toEqual([1000])
  })

  it("throws Discord's code and message, with interaction tokens redacted", async () => {
    const { rest } = harness([
      { status: 403, body: { code: 50001, message: 'Missing Access' } },
      { status: 404, body: { code: 10062, message: 'Unknown interaction' } }
    ])
    const denied = await rest.createMessage('111111111111111111', {}).catch((e) => e)
    expect(denied).toBeInstanceOf(DiscordHttpError)
    expect(denied).toMatchObject({ status: 403, code: 50001 })
    expect(denied.message).toBe('POST /channels/111111111111111111/messages → 403: Missing Access')

    const late = (await rest
      .interactionCallback('333333333333333333', 'aW50ZXJhY3Rpb246c2VjcmV0', { type: 6 })
      .catch((e: unknown) => e)) as Error
    expect(late.message).toBe(
      'POST /interactions/333333333333333333/<token>/callback → 404: Unknown interaction'
    )
    expect(late.message).not.toContain('aW50ZXJhY3Rpb246c2VjcmV0')
  })

  it('keys routes by method, template and major parameter', () => {
    expect(routeKey('POST', '/channels/111111111111111111/messages')).toBe(
      'POST /channels/:id/messages#111111111111111111'
    )
    expect(routeKey('PATCH', '/channels/111111111111111111/messages/222222222222222222')).toBe(
      'PATCH /channels/:id/messages/:id#111111111111111111'
    )
    expect(
      routeKey('GET', '/channels/111111111111111111/messages?after=222222222222222222&limit=100')
    ).toBe('GET /channels/:id/messages#111111111111111111')
    expect(routeKey('POST', '/interactions/333333333333333333/tok.en-x/callback')).toBe(
      'POST /interactions/:id/<token>/callback'
    )
    expect(redactPath('/webhooks/444444444444444444/tok/messages/@original')).toBe(
      '/webhooks/444444444444444444/<token>/messages/@original'
    )
  })
})
