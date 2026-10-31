import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FamiliarNotice } from '../../../shared/familiar/types'
import {
  deliverPush,
  pushMessage,
  pushServer,
  sendPush,
  sendTestPush,
  waitingLine,
  type PushConfig,
  type PushFetch
} from '../push'

const config = (over: Partial<PushConfig> = {}): PushConfig => ({
  enabled: true,
  server: '',
  topic: 'kleron-test',
  token: '',
  events: { approval: true, parked: true, finished: true, brief: true },
  ...over
})

const approval: FamiliarNotice = {
  kind: 'approval',
  title: 'Pip needs your approval',
  body: 'Push wt/fix to origin: src/secret/path.ts changed',
  itemId: 'approval:a1',
  push: 'approval',
  accessId: 'mA',
  waiting: { approvals: 1, parked: 0 }
}

function fakeFetch(...statuses: (number | Error)[]): PushFetch & ReturnType<typeof vi.fn> {
  return vi.fn(async () => {
    const next = statuses.shift() ?? 200
    if (next instanceof Error) throw next
    return { ok: next >= 200 && next < 300, status: next }
  })
}

afterEach(() => vi.restoreAllMocks())

describe('push relay (spec-familiar-p3 P9)', () => {
  it('sends the title and a count line, never the body, at high priority for an approval', () => {
    expect(pushMessage(approval, config())).toEqual({
      topic: 'kleron-test',
      title: 'Pip needs your approval',
      message: '1 approval waits on you.',
      priority: 4,
      tags: ['raised_hand']
    })
    const finished = pushMessage(
      { ...approval, kind: 'report', push: 'finished', waiting: { approvals: 2, parked: 1 } },
      config()
    )
    expect(finished).toMatchObject({
      message: '2 approvals and 1 parked run wait on you.',
      priority: 3
    })
    expect(JSON.stringify(finished)).not.toContain('secret')
  })

  it('sends nothing while push, its event or its topic is off, or for a notice with no push', () => {
    expect(pushMessage(approval, config({ enabled: false }))).toBeNull()
    expect(
      pushMessage(
        approval,
        config({ events: { approval: false, parked: true, finished: true, brief: true } })
      )
    ).toBeNull()
    expect(pushMessage(approval, config({ topic: '  ' }))).toBeNull()
    const { push: _push, ...plain } = approval
    void _push
    expect(pushMessage(plain, config())).toBeNull()
  })

  it('says when nothing waits', () => {
    expect(waitingLine(undefined)).toBe('Nothing waits on you.')
    expect(waitingLine({ approvals: 0, parked: 2 })).toBe('2 parked runs wait on you.')
  })

  it('posts ntfy JSON to the server root with a bearer token, ntfy.sh by default', async () => {
    const fetch = fakeFetch(200)
    await sendPush(config({ token: ' tk ' }), pushMessage(approval, config())!, fetch)
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://ntfy.sh/')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tk' })
    expect(JSON.parse(init.body as string)).toMatchObject({ topic: 'kleron-test' })
    expect(pushServer('https://push.example.com/')).toBe('https://push.example.com')
    expect(() => pushServer('ftp://x')).toThrow(/http or https/)
  })

  it('retries once, then throws why', async () => {
    const ok = fakeFetch(new Error('ECONNRESET'), 200)
    await sendPush(config(), pushMessage(approval, config())!, ok)
    expect(ok).toHaveBeenCalledTimes(2)
    const refused = fakeFetch(403, 403, 200)
    await expect(sendPush(config(), pushMessage(approval, config())!, refused)).rejects.toThrow(
      /refused the token/
    )
    expect(refused).toHaveBeenCalledTimes(2)
  })

  it('delivers in the background: a failure logs and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(deliverPush(approval, config(), fakeFetch(500, 500))).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(
      '[familiar] push "approval" failed:',
      'The relay answered HTTP 500.'
    )
  })

  it('sends a test push with push off, and asks for a topic first', async () => {
    const fetch = fakeFetch(200)
    await sendTestPush(config({ enabled: false }), 'Pip', fetch)
    expect(
      JSON.parse((fetch.mock.calls[0] as [string, RequestInit])[1].body as string)
    ).toMatchObject({ title: 'Pip: test push' })
    await expect(sendTestPush(config({ topic: '' }), 'Pip', fetch)).rejects.toThrow(/push topic/)
  })
})
