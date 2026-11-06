import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  pushServer,
  sendPush,
  sendTestPush,
  type NtfyConfig,
  type PushFetch,
  type PushMessage
} from '../ntfy'

const config = (over: Partial<NtfyConfig> = {}): NtfyConfig => ({
  server: '',
  topic: 'kleron-test',
  token: '',
  ...over
})

const message: PushMessage = {
  topic: 'kleron-test',
  title: 'Needs your input',
  message: 'Claude · kleron',
  priority: 4,
  tags: ['bell']
}

function fakeFetch(...statuses: (number | Error)[]): PushFetch & ReturnType<typeof vi.fn> {
  return vi.fn(async () => {
    const next = statuses.shift() ?? 200
    if (next instanceof Error) throw next
    return { ok: next >= 200 && next < 300, status: next }
  })
}

afterEach(() => vi.restoreAllMocks())

describe('ntfy relay (spec-notifications N3)', () => {
  it('posts ntfy JSON to the server root with a bearer token, ntfy.sh by default', async () => {
    const fetch = fakeFetch(200)
    await sendPush(config({ token: ' tk ' }), message, fetch)
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://ntfy.sh/')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tk' })
    expect(JSON.parse(init.body as string)).toEqual(message)
    expect(pushServer('https://push.example.com/')).toBe('https://push.example.com')
    expect(() => pushServer('ftp://x')).toThrow(/http or https/)
  })

  it('retries once, then throws why', async () => {
    const ok = fakeFetch(new Error('ECONNRESET'), 200)
    await sendPush(config(), message, ok)
    expect(ok).toHaveBeenCalledTimes(2)
    const refused = fakeFetch(403, 403, 200)
    await expect(sendPush(config(), message, refused)).rejects.toThrow(/refused the token/)
    expect(refused).toHaveBeenCalledTimes(2)
  })

  it('sends a test push, and asks for a topic first', async () => {
    const fetch = fakeFetch(200)
    await sendTestPush(config(), fetch)
    expect(
      JSON.parse((fetch.mock.calls[0] as [string, RequestInit])[1].body as string)
    ).toMatchObject({ title: 'Kleron: test push', topic: 'kleron-test' })
    await expect(sendTestPush(config({ topic: '' }), fetch)).rejects.toThrow(/ntfy topic/)
  })
})
