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

  it('drops inbound messages whose origin is not the parent', () => {
    expect(sdk).toContain('e.origin !== PARENT')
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
  deliver: (data: unknown, origin?: string) => void
}

function bootSdk(mode?: 'light' | 'dark'): BootedSdk {
  const PARENT = 'http://localhost:5173'
  const props = new Map<string, string>()
  const classes = new Set<string>()
  const listeners: Array<(e: { origin: string; data: unknown }) => void> = []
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
  const parent = { postMessage: () => {} }
  new Function('window', 'document', 'parent', widgetSdkSource('todo', PARENT, mode))(
    win,
    { documentElement: root },
    parent
  )
  const deliver = (data: unknown, origin = PARENT): void =>
    listeners.forEach((fn) => fn({ origin, data }))
  return {
    kleron: win.kleron as BootedSdk['kleron'],
    root,
    props,
    classes,
    deliver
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
