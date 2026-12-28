// @vitest-environment node
//
// The shim (spec-kleron-remote §3.3, §10).
//
// The claim this file has to hold up is finding 1: supply one object with five
// methods and the renderer runs unchanged. So these test the five methods
// against a fake gateway, including the parts a renderer relies on without
// saying so — that `removeListener` actually unsubscribes, that a listener
// throwing doesn't take the others down, and that `sendSync` answers before
// anything can be awaited.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIpcClient } from '@shared/ipc/contract'
import { createRemoteIpc, RemoteRefused } from '../shim/ipc'
import { REMOTE_SYNC_ANSWERS } from '../shim/sync'
import { pairDevice } from '../shim/credentials'
import type { RemoteConnectionStatus } from '../shim/types'

const BASE = 'https://desktop.example.ts.net'
const SPACE = 'space-a'
const TOKEN = 'test-token'

/** Requests the fake gateway was sent, newest last. */
let sent: { url: string; init: RequestInit }[]
let statuses: RemoteConnectionStatus[]
/** Pushes a frame onto the open `/events` stream, as the gateway would. */
let push: (chunk: string) => void
let closeStream: () => void

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** A `fetch` that answers `/rpc` from `rpcReply` and holds `/events` open. */
function fakeGateway(rpcReply: (channel: string, args: unknown[]) => Response): typeof fetch {
  return ((url: string, init: RequestInit = {}) => {
    sent.push({ url, init })
    if (url.endsWith('/events')) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder()
          controller.enqueue(encoder.encode(': connected\n\n'))
          push = (chunk) => controller.enqueue(encoder.encode(chunk))
          closeStream = () => controller.close()
        }
      })
      return Promise.resolve(new Response(stream, { status: 200 }))
    }
    const { channel, args } = JSON.parse(String(init.body)) as {
      channel: string
      args: unknown[]
    }
    return Promise.resolve(rpcReply(channel, args))
  }) as unknown as typeof fetch
}

function makeIpc(
  rpcReply: (channel: string, args: unknown[]) => Response = () =>
    jsonResponse(200, { ok: true, result: null })
): ReturnType<typeof createRemoteIpc> {
  return createRemoteIpc({
    baseUrl: BASE,
    token: TOKEN,
    space: SPACE,
    onStatus: (status) => statuses.push({ ...status }),
    fetch: fakeGateway(rpcReply)
  })
}

beforeEach(() => {
  sent = []
  statuses = []
  push = () => {}
  closeStream = () => {}
})

afterEach(() => {
  vi.useRealTimers()
})

// ── invoke ─────────────────────────────────────────────────────────────────

describe('invoke', () => {
  it('posts the channel and args, and resolves with the result', async () => {
    const ipc = makeIpc((channel) =>
      jsonResponse(200, { ok: true, result: channel === 'chat:listConversations' ? ['c1'] : null })
    )
    await expect(ipc.invoke('chat:listConversations')).resolves.toEqual(['c1'])
    const [call] = sent
    expect(call.url).toBe(`${BASE}/rpc`)
    expect(JSON.parse(String(call.init.body))).toEqual({
      kind: 'invoke',
      channel: 'chat:listConversations',
      args: []
    })
    expect((call.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('names the space it is addressing, which the desktop refuses a call without', async () => {
    // §3.8: the desktop resolves the request against this space rather than
    // whichever one happens to be visible, so a call that forgot the header is
    // a 403 on the desktop — not a call served from the wrong workspace.
    const ipc = makeIpc()
    await ipc.invoke('chat:listConversations')
    expect((sent[0].init.headers as Record<string, string>)['X-Kleron-Space']).toBe(SPACE)
  })

  it('rejects a refusal as RemoteRefused, carrying the channel', async () => {
    const ipc = makeIpc(() =>
      jsonResponse(403, {
        ok: false,
        error: 'fs:writeFile is not available remotely',
        code: 'forbidden'
      })
    )
    const err = await ipc.invoke('fs:writeFile').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RemoteRefused)
    expect((err as RemoteRefused).channel).toBe('fs:writeFile')
  })

  it('rejects a handler failure as a plain Error, so a retry is a retry', async () => {
    const ipc = makeIpc(() =>
      jsonResponse(200, { ok: false, error: 'disk is full', code: 'failed' })
    )
    const err = await ipc.invoke('chat:listConversations').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(RemoteRefused)
    expect((err as Error).message).toBe('disk is full')
  })

  it('reports an unpaired device as a refusal, not a transient failure', async () => {
    const ipc = makeIpc(() => jsonResponse(401, { error: 'Not paired' }))
    await expect(ipc.invoke('chat:listConversations')).rejects.toBeInstanceOf(RemoteRefused)
  })

  it('does not swallow a response that is not JSON at all', async () => {
    const ipc = makeIpc(() => new Response('<html>502</html>', { status: 502 }))
    await expect(ipc.invoke('chat:listConversations')).rejects.toThrow(/HTTP 502/)
  })
})

// ── send ───────────────────────────────────────────────────────────────────

describe('the rows the desktop owns', () => {
  const addMessage = (role: string): [string, unknown] => [
    'chat:addMessage',
    {
      conversationId: 'c1',
      input: {
        id: 'reply-stream:c1-42',
        role,
        content: 'an answer',
        parts: [],
        onConflict: 'replace'
      }
    }
  ]

  it('answers an agent row locally, because main wrote it and the gateway refuses it', async () => {
    // `argGuards['chat:addMessage']` takes `role: 'user'` and nothing else, and
    // since R1-10 main writes the streamed reply itself. The phone runs the
    // desk's own store, so it asks anyway at every turn end; letting that
    // refusal through was a "Failed to save chat" toast per reply.
    const ipc = makeIpc()
    const [channel, payload] = addMessage('agent')

    await expect(ipc.invoke(channel, payload)).resolves.toMatchObject({
      id: 'reply-stream:c1-42',
      conversationId: 'c1',
      role: 'agent',
      content: 'an answer'
    })
    expect(sent).toEqual([])
  })

  it('answers a system row the same way — a compaction divider is the desk\u2019s', async () => {
    const ipc = makeIpc()
    const [channel, payload] = addMessage('system')

    await expect(ipc.invoke(channel, payload)).resolves.toBeTruthy()
    expect(sent).toEqual([])
  })

  it("sends the person's own message, which is the one row a device may write", async () => {
    const ipc = makeIpc()
    const [channel, payload] = addMessage('user')

    await ipc.invoke(channel, payload)

    expect(sent).toHaveLength(1)
    expect(JSON.parse(String(sent[0].init.body)).channel).toBe('chat:addMessage')
  })

  it('answers a late part update locally — `chat:updateMessage` is not allowed at all', async () => {
    const ipc = makeIpc()

    await expect(
      ipc.invoke('chat:updateMessage', { conversationId: 'c1', id: 'm1', content: 'late' })
    ).resolves.toBe(true)
    expect(sent).toEqual([])
  })

  it("answers the divider's own count with null, which is how a device says it did not count", async () => {
    // `appendCompactionDivider` writes the `system` row and returns if that
    // fails, so before the row above was answered locally it never reached
    // this; now it does. `chat:recordCompaction` is denied — it is
    // `compaction_count + 1`, so a phone would double the badge — and a
    // refusal here is a toast per compaction.
    const ipc = makeIpc()

    await expect(ipc.invoke('chat:recordCompaction', 'c1')).resolves.toBeNull()
    expect(sent).toEqual([])
  })

  it('never answers a transcript row locally with null, which reads as a dropped write', async () => {
    const ipc = makeIpc()
    const [channel, payload] = addMessage('agent')

    // `runConvWrite` turns a null into "that space is gone" and marks the
    // thread read-only, which would be worse than the toast this replaced.
    await expect(ipc.invoke(channel, payload)).resolves.not.toBeNull()
  })
})

describe('send', () => {
  it('posts without returning anything, as Electron does', async () => {
    const ipc = makeIpc()
    // No channel is on REMOTE_SEND in R0, so this one is refused by the
    // gateway. What `send` has to get right here is its shape: Electron's
    // returns nothing and the failure goes to the console, not to a caller.
    expect(ipc.send('diag:report', { level: 'warn' })).toBeUndefined()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(JSON.parse(String(sent[0].init.body)).kind).toBe('send')
  })

  it('logs a refused send rather than dropping it silently', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ipc = makeIpc(() => jsonResponse(403, { ok: false, error: 'nope', code: 'forbidden' }))
    ipc.send('terminal:write', 'rm -rf /')
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    warn.mockRestore()
  })
})

// ── sendSync ───────────────────────────────────────────────────────────────

describe('sendSync', () => {
  it('answers the two init channels without touching the network', () => {
    const ipc = makeIpc()
    // Both are read at preload init, before anything can be awaited.
    expect(ipc.sendSync('platform:windowsBuild')).toBe(0)
    expect(ipc.sendSync('diagnostics:enabled')).toBe(false)
    expect(sent).toEqual([])
  })

  it('answers store:setSync as refused, locally', () => {
    const ipc = makeIpc()
    expect(ipc.sendSync('store:setSync', { key: 'k', value: 1 })).toEqual({
      ok: false,
      error: 'Not available remotely'
    })
    expect(sent).toEqual([])
  })

  it('answers diag:reportSync true without writing anything anywhere', async () => {
    const ipc = makeIpc()
    // `true` is advisory and its callers only log on `false`. It is not
    // forwarded: the desktop's handler stamps a report with the sending
    // window, and the gateway dispatches without one (see REMOTE_SEND).
    expect(ipc.sendSync('diag:reportSync', { level: 'warn' })).toBe(true)
    await new Promise((done) => setTimeout(done, 20))
    expect(sent).toEqual([])
  })

  it('fails loudly on an unanswered sendSync channel', () => {
    const ipc = makeIpc()
    // A channel added to IpcSendSyncMap without an answer here would otherwise
    // reach the renderer as undefined and break somewhere far away.
    expect(() => ipc.sendSync('future:thing' as never)).toThrow(/shim\/sync\.ts/)
  })

  it('has an answer for every sendSync channel in the contract', () => {
    // The mapped type makes this a compile error too; the test says why out
    // loud, and catches a `satisfies` loosened later.
    expect(Object.keys(REMOTE_SYNC_ANSWERS).sort()).toEqual(
      [
        'diag:reportSync',
        'diagnostics:enabled',
        'platform:windowsBuild',
        'preview:setVisibleSync',
        'store:setSync',
        'window:glassBacking'
      ].sort()
    )
  })
})

// ── on / removeListener ────────────────────────────────────────────────────

describe('the event stream', () => {
  async function connected(): Promise<ReturnType<typeof createRemoteIpc>> {
    const ipc = makeIpc()
    ipc.connect()
    await vi.waitFor(() => expect(statuses.at(-1)?.state).toBe('live'))
    return ipc
  }

  it('names its space when it opens the stream', async () => {
    // The stream is space-scoped too (§3.8): the desktop drops frames tagged
    // for another space rather than leaking them to this device.
    const ipc = await connected()
    const open = sent.find((call) => call.url.endsWith('/events'))
    expect((open?.init.headers as Record<string, string>)['X-Kleron-Space']).toBe(SPACE)
    ipc.disconnect()
  })

  it('delivers a frame to every listener on its channel', async () => {
    const ipc = await connected()
    const a = vi.fn()
    const b = vi.fn()
    ipc.on('kanban:changed', a)
    ipc.on('kanban:changed', b)
    push('data: {"seq":1,"channel":"kanban:changed","args":[{"tag":"hub"}]}\n\n')
    await vi.waitFor(() => expect(a).toHaveBeenCalled())
    // The renderer's wrapper drops the first argument, so the shim passes a
    // null event in its place.
    expect(a).toHaveBeenCalledWith(null, { tag: 'hub' })
    expect(b).toHaveBeenCalledWith(null, { tag: 'hub' })
  })

  it('actually unsubscribes, which is what onIpc depends on', async () => {
    // `createIpcClient`'s `onIpc` registers one handler and hands the *same*
    // function to `removeListener`. The shim wraps it to drop the event
    // argument, so without a wrapper map nothing would ever unsubscribe and a
    // renderer that mounts panels all day would leak a listener per mount.
    const ipc = await connected()
    const { onIpc } = createIpcClient(ipc)
    const heard = vi.fn()
    const off = onIpc('kanban:changed', heard)
    push('data: {"seq":1,"channel":"kanban:changed","args":[]}\n\n')
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1))
    expect(ipc.subscriptionCount()).toBe(1)

    off()
    expect(ipc.subscriptionCount()).toBe(0)
    push('data: {"seq":2,"epoch":"aaaa1111","channel":"kanban:changed","args":[]}\n\n')
    // Give it the same chance to arrive as the first one had.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('removing a listener that was never added is a no-op', async () => {
    const ipc = await connected()
    expect(() => ipc.removeListener('kanban:changed', vi.fn())).not.toThrow()
  })

  it('keeps delivering when one listener throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ipc = await connected()
    ipc.on('kanban:changed', () => {
      throw new Error('a store blew up')
    })
    const after = vi.fn()
    ipc.on('kanban:changed', after)
    push('data: {"seq":1,"channel":"kanban:changed","args":[]}\n\n')
    await vi.waitFor(() => expect(after).toHaveBeenCalled())
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('reassembles a frame split across chunks', async () => {
    const ipc = await connected()
    const heard = vi.fn()
    ipc.on('parser:cost', heard)
    // A phone on a slow link gets the body in pieces; a parser that assumed a
    // chunk was a frame would drop both halves.
    push('data: {"seq":1,"channel":"parser:cost",')
    push('"args":[{"usd":0.01}]}\n\n')
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(null, { usd: 0.01 }))
  })

  it('ignores keep-alives and comments', async () => {
    const ipc = await connected()
    const heard = vi.fn()
    ipc.on('kanban:changed', heard)
    push(': keep-alive\n\n')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(heard).not.toHaveBeenCalled()
    expect(statuses.at(-1)?.state).toBe('live')
  })

  it('drops an unparseable frame and carries on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ipc = await connected()
    const heard = vi.fn()
    ipc.on('kanban:changed', heard)
    push('data: {not json\n\n')
    push('data: {"seq":2,"epoch":"aaaa1111","channel":"kanban:changed","args":[]}\n\n')
    await vi.waitFor(() => expect(heard).toHaveBeenCalled())
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('resumes with Last-Event-ID after a drop, epoch and all', async () => {
    const ipc = await connected()
    ipc.on('kanban:changed', vi.fn())
    push('data: {"seq":7,"epoch":"aaaa1111","channel":"kanban:changed","args":[]}\n\n')
    await vi.waitFor(() => expect(statuses.at(-1)?.state).toBe('live'))

    closeStream()
    // The first reconnect waits out the shortest backoff.
    await vi.waitFor(() => expect(sent.filter((s) => s.url.endsWith('/events'))).toHaveLength(2), {
      timeout: 3000
    })
    const resume = sent.filter((s) => s.url.endsWith('/events'))[1]
    // The epoch travels with the position. Sending `7` alone would read, after
    // a desktop restart, as a position far ahead of a counter starting again
    // at 1, and nothing would be replayed.
    expect((resume.init.headers as Record<string, string>)['Last-Event-ID']).toBe('aaaa1111:7')
    ipc.disconnect()
  })

  it('follows the desktop to a new epoch rather than holding a stale position', async () => {
    const ipc = await connected()
    const heard = vi.fn()
    ipc.on('kanban:changed', heard)
    push('data: {"seq":812,"epoch":"aaaa1111","channel":"kanban:changed","args":[]}\n\n')
    // The desktop restarted: its counter starts again, well below 812.
    push('data: {"seq":1,"epoch":"bbbb2222","channel":"kanban:changed","args":[]}\n\n')
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2))

    closeStream()
    await vi.waitFor(() => expect(sent.filter((s) => s.url.endsWith('/events'))).toHaveLength(2), {
      timeout: 3000
    })
    const resume = sent.filter((s) => s.url.endsWith('/events'))[1]
    expect((resume.init.headers as Record<string, string>)['Last-Event-ID']).toBe('bbbb2222:1')
    ipc.disconnect()
  })

  it('treats a revoked device as terminal rather than retrying forever', async () => {
    const unpaired = vi.fn()
    const ipc = createRemoteIpc({
      baseUrl: BASE,
      token: TOKEN,
      space: SPACE,
      onStatus: (status) => statuses.push({ ...status }),
      onUnpaired: unpaired,
      fetch: (() => Promise.resolve(jsonResponse(401, { error: 'Not paired' }))) as typeof fetch
    })
    ipc.connect()
    await vi.waitFor(() => expect(unpaired).toHaveBeenCalledTimes(1))
    expect(statuses.at(-1)?.state).toBe('offline')
    expect(statuses.at(-1)?.error).toMatch(/no longer paired/)

    // And it stays stopped: a revoked phone retrying every 30s behind a banner
    // that can never clear is the bug this replaced (review).
    const before = sent.length
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(sent).toHaveLength(before)
    ipc.disconnect()
  })

  it('stops for good on disconnect', async () => {
    const ipc = await connected()
    ipc.disconnect()
    expect(statuses.at(-1)?.state).toBe('offline')
    const before = sent.length
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(sent).toHaveLength(before)
  })
})

// ── Pairing ────────────────────────────────────────────────────────────────

describe('pairing', () => {
  function memoryStore(): {
    read: () => Promise<{ baseUrl: string; token: string } | null>
    write: (c: { baseUrl: string; token: string }) => Promise<void>
    clear: () => Promise<void>
    value: { baseUrl: string; token: string } | null
  } {
    const store = {
      value: null as { baseUrl: string; token: string } | null,
      read: () => Promise.resolve(store.value),
      write: (c: { baseUrl: string; token: string }) => {
        store.value = c
        return Promise.resolve()
      },
      clear: () => {
        store.value = null
        return Promise.resolve()
      }
    }
    return store
  }

  it('stores the token the gateway hands back', async () => {
    const store = memoryStore()
    const doFetch = (() =>
      Promise.resolve(
        jsonResponse(200, { token: 'issued', device: { id: 'd1', name: 'Pixel' } })
      )) as typeof fetch
    const credentials = await pairDevice(
      { baseUrl: `${BASE}/`, code: 'abc', deviceName: 'Pixel' },
      store,
      doFetch
    )
    // The trailing slash is trimmed, or every request path would double up.
    expect(credentials.baseUrl).toBe(BASE)
    expect(store.value).toEqual({ baseUrl: BASE, token: 'issued' })
  })

  it("passes the gateway's own refusal through, since it is written for a person", async () => {
    const store = memoryStore()
    const doFetch = (() =>
      Promise.resolve(
        jsonResponse(403, { error: 'Too many failed attempts. Try again in a few minutes.' })
      )) as typeof fetch
    await expect(
      pairDevice({ baseUrl: BASE, code: 'wrong', deviceName: 'Pixel' }, store, doFetch)
    ).rejects.toThrow(/Too many failed attempts/)
    expect(store.value).toBeNull()
  })
})

describe('desktop-only housekeeping channels answered locally', () => {
  it('answers chat:pruneConversations, chat:upsertSubagentRun and sticky composer selection without hitting /rpc', async () => {
    const calls: string[] = []
    const doFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input))
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      return Promise.resolve(
        jsonResponse(403, { ok: false, error: `${body.channel} denied`, code: 'forbidden' })
      )
    }) as typeof fetch

    const ipc = createRemoteIpc({
      baseUrl: BASE,
      token: 'tok',
      space: 'space-a',
      onStatus: () => {},
      fetch: doFetch
    })

    expect(await ipc.invoke('chat:pruneConversations', 50, 'space')).toBe(0)
    expect(
      await ipc.invoke('chat:upsertSubagentRun', { conversationId: 'c1', taskId: 't1' })
    ).toBeUndefined()
    expect(
      await ipc.invoke('settings:set', 'chat.lastComposerSelection', { agentId: 'a', effort: '' })
    ).toBeUndefined()
    expect(await ipc.invoke('settings:set', 'chat.permissionMode', 'default')).toBeUndefined()
    expect(await ipc.invoke('settings:set', 'chat.permissionMode', 'plan')).toBeUndefined()
    expect(calls).toEqual([])

    // Raising permissions or mutating any other setting still hits the gateway and is refused.
    await expect(ipc.invoke('settings:set', 'chat.permissionMode', 'auto')).rejects.toThrow(
      /denied/
    )
    await expect(ipc.invoke('settings:set', 'remote.enabled', false)).rejects.toThrow(/denied/)
    expect(calls).toHaveLength(2)
  })

  it('keeps a watching device out of a conversation it is only reading', async () => {
    const calls: string[] = []
    const doFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(input))
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (String(input).endsWith('/session')) {
        return Promise.resolve(
          jsonResponse(200, {
            device: { id: 'd1', name: 'Pixel', scope: 'read', pairedAt: 1, lastSeenAt: 1 },
            desktopName: 'desk',
            appVersion: '0.30.1',
            projectName: null,
            windowOpen: true,
            spaces: []
          })
        )
      }
      return Promise.resolve(
        jsonResponse(403, { ok: false, error: `${body.channel} denied`, code: 'forbidden' })
      )
    }) as typeof fetch

    const ipc = createRemoteIpc({
      baseUrl: BASE,
      token: 'tok',
      space: 'space-a',
      onStatus: () => {},
      fetch: doFetch
    })

    // The composer pick a device resolves on open is its own, whatever it is paired as.
    expect(
      await ipc.invoke('chat:updateConversation', {
        id: 'c1',
        input: { composerSelection: { agentId: 'a', effort: '' } }
      })
    ).toBeUndefined()

    // `sessionIds` turns on the scope: a control device records the turn it started.
    await expect(
      ipc.invoke('chat:updateConversation', { id: 'c1', input: { sessionIds: { claude: 's1' } } })
    ).rejects.toThrow(/denied/)

    expect((await ipc.session()).device.scope).toBe('read')
    expect(
      await ipc.invoke('chat:updateConversation', {
        id: 'c1',
        input: { sessionIds: { claude: 's1' } }
      })
    ).toBeUndefined()

    // Anything else in the patch goes to the gateway either way.
    await expect(
      ipc.invoke('chat:updateConversation', {
        id: 'c1',
        input: { sessionIds: { claude: 's1' }, title: 'renamed' }
      })
    ).rejects.toThrow(/denied/)
  })
})
