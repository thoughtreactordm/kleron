import { describe, it, expect, vi } from 'vitest'
import { widgetSdkSource } from '../widgetSdk'

describe('widgetSdkSource (origin lock — no srcdoc/* regression)', () => {
  const sdk = widgetSdkSource('todo', 'http://localhost:5173')

  it('injects the widget id and the parent origin', () => {
    expect(sdk).toContain('"todo"')
    expect(sdk).toContain('"http://localhost:5173"')
  })

  it('posts to the parent origin, never to "*"', () => {
    expect(sdk).toContain('parent.postMessage(msg, PARENT)')
    expect(sdk).not.toContain("'*'")
    expect(sdk).not.toContain('"*"')
  })

  it('drops inbound messages not sent by the parent window from its origin', () => {
    expect(sdk).toContain('e.source !== parent || e.origin !== INBOUND')
    expect(sdk).toContain('var INBOUND = "http://localhost:5173"')
  })

  it('exposes the request bridge for privileged calls, not direct execution', () => {
    expect(sdk).toContain("type:'widget:call'")
    expect(sdk).toContain('window.kleron = kleron')
  })
})

// Runs the generated SDK against just enough of a window to watch it theme
// itself: `<html>` inline properties, its classes, and the message listener.
interface BootedSdk {
  kleron: Record<string, unknown> & { onTheme: (cb: unknown) => void }
  root: { style: { colorScheme: string } }
  props: Map<string, string>
  classes: Set<string>
  deliver: (data: unknown, origin?: string, source?: unknown) => void
  /** The `origin` the parent's own messages arrive with. */
  hostOrigin: string
}

function bootSdk(
  mode?: 'light' | 'dark',
  apiVersion = 1,
  PARENT = 'http://localhost:5173'
): BootedSdk & { posted: unknown[] } {
  const props = new Map<string, string>()
  const classes = new Set<string>()
  const listeners: Array<(e: { origin: string; source: unknown; data: unknown }) => void> = []
  const root = {
    style: {
      colorScheme: '',
      setProperty: (name: string, value: string) => void props.set(name, value),
      removeProperty: (name: string) => void props.delete(name)
    },
    classList: {
      toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name))
    }
  }
  const win: { kleron?: Record<string, unknown> } & Record<string, unknown> = {
    addEventListener: (_type: string, fn: (typeof listeners)[number]) => listeners.push(fn)
  }
  const posted: unknown[] = []
  const parent = { postMessage: (msg: unknown) => void posted.push(msg) }
  new Function('window', 'document', 'parent', widgetSdkSource('todo', PARENT, mode, apiVersion))(
    win,
    { documentElement: root },
    parent
  )
  // A file:// parent's messages arrive with the opaque origin "null".
  const hostOrigin = PARENT === 'file://' ? 'null' : PARENT
  const deliver = (data: unknown, origin = hostOrigin, source: unknown = parent): void =>
    listeners.forEach((fn) => fn({ origin, source, data }))
  return {
    kleron: win.kleron as BootedSdk['kleron'],
    root,
    props,
    classes,
    deliver,
    hostOrigin,
    posted
  }
}

const THEME = {
  colorMode: 'light',
  vars: { '--ui-bg': '#ffffff', '--ui-text': '#111111', '--kleron-surface-base': '#ffffff' }
}

describe('widgetSdkSource theming', () => {
  it('sets the served colour mode before any theme arrives', () => {
    const { root, classes } = bootSdk('light')
    expect(root.style.colorScheme).toBe('light')
    expect([...classes]).toEqual(['light'])
  })

  it('writes host:theme vars onto <html> and switches the colour mode', () => {
    const { kleron, root, props, classes, deliver } = bootSdk('dark')
    const seen: unknown[] = []
    kleron.onTheme((t: unknown) => seen.push(t))
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME })
    expect(props.get('--ui-bg')).toBe('#ffffff')
    expect(props.get('--kleron-surface-base')).toBe('#ffffff')
    expect(root.style.colorScheme).toBe('light')
    expect(classes.has('dark')).toBe(false)
    expect(kleron.theme).toEqual(THEME)
    expect(seen).toEqual([THEME])
  })

  it('replays the current theme to an onTheme registered after it arrived', () => {
    const { kleron, deliver } = bootSdk()
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME })
    const seen: unknown[] = []
    kleron.onTheme((t: unknown) => seen.push(t))
    expect(seen).toEqual([THEME])
  })

  it('removes vars the next theme no longer defines', () => {
    const { props, deliver } = bootSdk()
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME })
    deliver({
      type: 'host:theme',
      widgetId: 'todo',
      theme: { colorMode: 'dark', vars: { '--ui-bg': '#000000' } }
    })
    expect(props.get('--ui-bg')).toBe('#000000')
    expect(props.has('--ui-text')).toBe(false)
  })

  it('ignores a theme from a foreign origin or for another widget', () => {
    const { props, deliver } = bootSdk()
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'https://evil.example')
    deliver({ type: 'host:theme', widgetId: 'other', theme: THEME })
    expect(props.size).toBe(0)
  })
})

// WS3-23: the built app loads the renderer from file://, so the host's
// messages reach the widget with origin "null". Sandboxed frames report "null"
// too, so only the parent window itself may get in.
describe('widgetSdkSource with a file:// parent', () => {
  it('posts to the parent with the file:// target origin', () => {
    const { posted } = bootSdk('dark', 1, 'file://')
    expect(posted).toEqual([{ type: 'widget:ready', widgetId: 'todo' }])
  })

  it('takes the theme and request responses from the parent window', async () => {
    const { kleron, props, deliver, posted, hostOrigin } = bootSdk('dark', 1, 'file://')
    expect(hostOrigin).toBe('null')
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME })
    expect(props.get('--ui-bg')).toBe('#ffffff')
    expect(kleron.theme).toEqual(THEME)

    const request = (kleron.settings as { get: (k: string) => Promise<unknown> }).get('theme.name')
    const call = posted.at(-1) as { requestId: string }
    deliver({ type: 'widget:response', requestId: call.requestId, ok: true, data: 'nord' })
    await expect(request).resolves.toBe('nord')
  })

  it('ignores a "null"-origin message from any window but the parent', () => {
    const { kleron, props, deliver } = bootSdk('dark', 1, 'file://')
    const sandboxedChild = { postMessage: () => {} }
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'null', sandboxedChild)
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'null', null)
    expect(props.size).toBe(0)
    expect(kleron.theme).toBeNull()
  })

  it('ignores the parent window posting from a non-opaque origin', () => {
    const { props, deliver } = bootSdk('dark', 1, 'file://')
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'file://')
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'https://evil.example')
    expect(props.size).toBe(0)
  })
})

describe('widgetSdkSource with an http dev parent', () => {
  it('does not accept the opaque origin', () => {
    const { props, deliver } = bootSdk()
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, 'null')
    expect(props.size).toBe(0)
  })

  it('drops a message from the parent origin sent by another window', () => {
    const { props, deliver, hostOrigin } = bootSdk()
    deliver({ type: 'host:theme', widgetId: 'todo', theme: THEME }, hostOrigin, {})
    expect(props.size).toBe(0)
  })
})

describe('widgetSdkSource listeners and requests', () => {
  type Fn = (...args: unknown[]) => unknown

  it('runs every listener, and the returned function removes one', () => {
    const { kleron, deliver } = bootSdk()
    const calls: string[] = []
    const onRefresh = kleron.onRefresh as (cb: Fn) => Fn
    const offA = onRefresh(() => calls.push('a'))
    onRefresh(() => calls.push('b'))
    deliver({ type: 'host:refresh', widgetId: 'todo' })
    offA()
    deliver({ type: 'host:refresh', widgetId: 'todo' })
    expect(calls).toEqual(['a', 'b', 'b'])
  })

  it('keeps going when one listener throws', () => {
    const { kleron, deliver } = bootSdk()
    const calls: string[] = []
    const onRefresh = kleron.onRefresh as (cb: Fn) => Fn
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    onRefresh(() => {
      throw new Error('boom')
    })
    onRefresh(() => calls.push('after'))
    deliver({ type: 'host:refresh', widgetId: 'todo' })
    expect(calls).toEqual(['after'])
    error.mockRestore()
  })

  it('routes host:command to the matching onCommand listeners only', () => {
    const { kleron, deliver } = bootSdk()
    const calls: string[] = []
    const onCommand = kleron.onCommand as (cmd: string, cb: Fn) => Fn
    onCommand('reset', () => calls.push('reset'))
    onCommand('refresh', () => calls.push('refresh'))
    deliver({ type: 'host:command', widgetId: 'todo', command: 'reset' })
    deliver({ type: 'host:command', widgetId: 'todo', command: '__proto__' })
    expect(calls).toEqual(['reset'])
  })

  it('rejects a request the host never answers', async () => {
    vi.useFakeTimers()
    try {
      const { kleron } = bootSdk()
      const request = kleron.request as (name: string) => Promise<unknown>
      const result = request('fs.read').catch((err: Error) => err.message)
      vi.advanceTimersByTime(30_000)
      expect(await result).toBe('timeout')
    } finally {
      vi.useRealTimers()
    }
  })

  it('resolves a request from its widget:response', async () => {
    const { kleron, deliver } = bootSdk()
    const request = kleron.request as (name: string) => Promise<unknown>
    const result = request('fs.read')
    deliver({ type: 'widget:response', requestId: 'todo:1', ok: true, data: 'hello' })
    expect(await result).toBe('hello')
  })

  it('flags a truncated list on the resolved array', async () => {
    const { kleron, deliver } = bootSdk()
    const fsApi = kleron.fs as { list: (p?: string) => Promise<unknown> }
    const result = fsApi.list()
    const entries = [{ name: 'a', dir: false }]
    deliver({
      type: 'widget:response',
      requestId: 'todo:1',
      ok: true,
      data: entries,
      truncated: true
    })
    const list = (await result) as typeof entries & { truncated?: boolean }
    expect(Array.isArray(list)).toBe(true)
    expect(list.truncated).toBe(true)
  })
})

describe('widgetSdkSource v2 members (WS3-18)', () => {
  type V2 = {
    apiVersion?: number
    model?: Record<string, (...a: unknown[]) => unknown>
    select?: (ref: unknown) => Promise<unknown>
    panel?: { id: string | null; params: unknown; onParams: (cb: (p: unknown) => void) => void }
    space?: unknown
  }
  type Call = { name: string; args: Record<string, unknown>; requestId: string }
  const calls = (posted: unknown[]): Call[] =>
    posted.filter((m) => (m as { type: string }).type === 'widget:call') as Call[]

  it('leaves a v1 widget without any v2 member', () => {
    const k = bootSdk('dark', 1).kleron as unknown as V2
    expect(k.model).toBeUndefined()
    expect(k.select).toBeUndefined()
    expect(k.panel).toBeUndefined()
    expect(k.space).toBeUndefined()
  })

  it('routes model calls and select through the request bridge', () => {
    const { kleron, posted } = bootSdk('dark', 2)
    const k = kleron as unknown as V2
    expect(k.apiVersion).toBe(2)
    void k.model!.query({ typeId: 'product', limit: 3 })
    void k.model!.get({ typeId: 'product', recordId: 'lamp', spaceId: 'ignored' })
    void k.select!({ typeId: 'product', recordId: 'lamp' })
    expect(calls(posted).map((c) => [c.name, c.args])).toEqual([
      ['model.query', { query: { typeId: 'product', limit: 3 } }],
      ['model.get', { ref: { typeId: 'product', recordId: 'lamp' } }],
      ['select', { ref: { typeId: 'product', recordId: 'lamp' } }]
    ])
  })

  it('subscribes once per type and delivers host:model-change to its callbacks', () => {
    const { kleron, posted, deliver } = bootSdk('dark', 2)
    const k = kleron as unknown as V2
    const a: unknown[] = []
    const b: unknown[] = []
    const offA = k.model!.subscribe('product', (c: unknown) => a.push(c)) as () => void
    const offB = k.model!.subscribe('product', (c: unknown) => b.push(c)) as () => void
    expect(calls(posted).filter((c) => c.name === 'model.subscribe')).toHaveLength(1)
    const change = { typeId: 'product', recordIds: ['lamp'], kind: 'upsert' }
    deliver({
      type: 'host:model-change',
      widgetId: 'todo',
      changes: [change, { typeId: 'order', recordIds: [], kind: 'upsert' }]
    })
    expect(a).toEqual([[change]])
    expect(b).toEqual([[change]])
    offA()
    expect(calls(posted).filter((c) => c.name === 'model.unsubscribe')).toHaveLength(0)
    offB()
    expect(calls(posted).filter((c) => c.name === 'model.unsubscribe')).toHaveLength(1)
  })

  it('takes panel params and the space from the host', () => {
    const { kleron, deliver } = bootSdk('dark', 2)
    const k = kleron as unknown as V2
    const seen: unknown[] = []
    k.panel!.onParams((p) => seen.push(p))
    deliver({
      type: 'host:params',
      widgetId: 'todo',
      panel: { id: 'widget:todo:2', params: { typeId: 'product' } }
    })
    deliver({ type: 'host:space', widgetId: 'todo', space: { id: 's1', name: 'Shop', path: '/x' } })
    expect(seen).toEqual([{}, { typeId: 'product' }])
    expect(k.panel!.id).toBe('widget:todo:2')
    expect(k.space).toEqual({ id: 's1', name: 'Shop' })
  })

  it('ignores host messages meant for another widget', () => {
    const { kleron, deliver } = bootSdk('dark', 2)
    deliver({ type: 'host:space', widgetId: 'other', space: { id: 's1', name: 'Shop' } })
    expect((kleron as unknown as V2).space).toBeNull()
  })
})

describe('widgetSdkSource v3 members (WS55-2)', () => {
  type V3 = {
    apiVersion?: number
    usage?: { get: (brand: string) => Promise<unknown>; getAll: () => Promise<unknown> }
    chat?: { draft: (req: unknown) => Promise<unknown> }
    delegate?: {
      run: (req: unknown) => Promise<unknown>
      await: (jobId: string) => Promise<unknown>
      status: (jobId?: string) => Promise<unknown>
      cancel: (jobId: string) => Promise<unknown>
    }
    backend?: {
      call: (method: string, args?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>
      onEvent: (event: string, cb: (payload: unknown) => void) => () => void
      status: () => Promise<{ state: string; error?: string }>
      onStatus: (cb: (status: { state: string; error?: string }) => void) => () => void
    }
    space?: { id: string; name: string } | null
    onCommand?: (cmd: string, cb: (id: string) => void) => () => void
  }
  type Call = { name: string; args: Record<string, unknown>; requestId: string }
  const calls = (posted: unknown[]): Call[] =>
    posted.filter((m) => (m as { type: string }).type === 'widget:call') as Call[]

  it('leaves v1 and v2 widgets without usage, chat, or delegate members', () => {
    const v1 = bootSdk('dark', 1).kleron as unknown as V3
    const v2 = bootSdk('dark', 2).kleron as unknown as V3
    expect(v1.usage).toBeUndefined()
    expect(v1.chat).toBeUndefined()
    expect(v1.delegate).toBeUndefined()
    expect(v1.backend).toBeUndefined()
    expect(v2.usage).toBeUndefined()
    expect(v2.chat).toBeUndefined()
    expect(v2.delegate).toBeUndefined()
    expect(v2.backend).toBeUndefined()
  })

  it('exposes apiVersion 3, usage.get/getAll, and chat.draft through widget:call', () => {
    const { kleron, posted } = bootSdk('dark', 3)
    const k = kleron as unknown as V3
    expect(k.apiVersion).toBe(3)
    void k.usage!.get('claude')
    void k.usage!.getAll()
    void k.chat!.draft({
      prompt: 'Check quota',
      contextCards: [{ title: 'Q', summary: 's', content: 'c' }]
    })
    expect(calls(posted).map((c) => [c.name, c.args])).toEqual([
      ['usage.get', { brand: 'claude' }],
      ['usage.getAll', {}],
      [
        'chat.draft',
        {
          prompt: 'Check quota',
          contextCards: [{ title: 'Q', summary: 's', content: 'c' }]
        }
      ]
    ])
  })

  it('delivers host:command with either command or id field', () => {
    const { kleron, deliver } = bootSdk('dark', 3)
    const k = kleron as unknown as V3
    const seen: string[] = []
    k.onCommand!('sync-now', (id) => seen.push(id))
    deliver({ type: 'host:command', widgetId: 'todo', command: 'sync-now' })
    deliver({ type: 'host:command', widgetId: 'todo', id: 'sync-now' })
    expect(seen).toEqual(['sync-now', 'sync-now'])
  })

  it('exposes delegate.run/await/status/cancel on apiVersion 3 and strips unsupported fields', () => {
    const { kleron, posted } = bootSdk('dark', 3)
    const k = kleron as unknown as V3
    void k.delegate!.run({
      prompt: 'Summarize open cards',
      taskClass: 'read-digest',
      maxTier: 'cheap',
      timeoutSeconds: 45,
      needs: ['write'],
      writable: true,
      model: 'claude:opus'
    })
    void k.delegate!.await('dlg-1')
    void k.delegate!.status()
    void k.delegate!.status('dlg-1')
    void k.delegate!.cancel('dlg-1')
    expect(calls(posted).map((c) => [c.name, c.args])).toEqual([
      [
        'delegate.run',
        {
          prompt: 'Summarize open cards',
          taskClass: 'read-digest',
          maxTier: 'cheap',
          timeoutSeconds: 45
        }
      ],
      ['delegate.await', { jobId: 'dlg-1' }],
      ['delegate.status', {}],
      ['delegate.status', { jobId: 'dlg-1' }],
      ['delegate.cancel', { jobId: 'dlg-1' }]
    ])
  })

  it('allows delegate.await to outlive the default 30s request timeout', async () => {
    vi.useFakeTimers()
    try {
      const { kleron, posted, deliver } = bootSdk('dark', 3)
      const k = kleron as unknown as V3
      const pending = k.delegate!.await('dlg-slow')
      const [call] = calls(posted)
      vi.advanceTimersByTime(60_000)
      deliver({
        type: 'widget:response',
        requestId: call.requestId,
        ok: true,
        data: {
          jobId: 'dlg-slow',
          success: true,
          result: 'done',
          model: 'ollama:m',
          durationMs: 60000
        }
      })
      await expect(pending).resolves.toMatchObject({
        jobId: 'dlg-slow',
        success: true,
        result: 'done'
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('exposes backend.call, backend.status, backend.onEvent, and backend.onStatus on apiVersion 3 without breaking v2 host messages', async () => {
    const { kleron, posted, deliver } = bootSdk('dark', 3)
    const k = kleron as unknown as V3

    const callPromise = k.backend!.call('summarize', { count: 3 })
    const statusPromise = k.backend!.status()
    const [rpcCall, statusCall] = calls(posted)
    expect(rpcCall.name).toBe('backend.call')
    expect(rpcCall.args).toEqual({ method: 'summarize', args: { count: 3 } })
    expect(statusCall.name).toBe('backend.status')
    expect(statusCall.args).toEqual({})

    deliver({ type: 'widget:response', requestId: rpcCall.requestId, ok: true, data: { ok: 3 } })
    deliver({
      type: 'widget:response',
      requestId: statusCall.requestId,
      ok: true,
      data: { state: 'running' }
    })
    await expect(callPromise).resolves.toEqual({ ok: 3 })
    await expect(statusPromise).resolves.toEqual({ state: 'running' })

    // Server-initiated notification + unsubscribe
    const received: unknown[] = []
    const off = k.backend!.onEvent('tick', (payload) => received.push(payload))
    deliver({ type: 'host:backend-event', widgetId: 'todo', event: 'tick', payload: { n: 1 } })
    deliver({ type: 'host:backend-event', widgetId: 'todo', event: 'other', payload: { n: 9 } })
    off()
    deliver({ type: 'host:backend-event', widgetId: 'todo', event: 'tick', payload: { n: 2 } })
    expect(received).toEqual([{ n: 1 }])

    // Status push replays last status to late onStatus subscribers and emits backend:status
    const statusSeen: unknown[] = []
    const offStatus = k.backend!.onStatus((s) => statusSeen.push(s))
    deliver({
      type: 'host:backend-status',
      widgetId: 'todo',
      status: { state: 'crashed', error: 'boom' }
    })
    offStatus()
    expect(statusSeen).toEqual([{ state: 'running' }, { state: 'crashed', error: 'boom' }])

    // v2 host:space still works alongside v3 host handlers
    deliver({ type: 'host:space', widgetId: 'todo', space: { id: 's1', name: 'Main' } })
    expect(k.space).toEqual({ id: 's1', name: 'Main' })
  })
})
