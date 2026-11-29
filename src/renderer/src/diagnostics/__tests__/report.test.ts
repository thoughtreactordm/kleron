import { describe, expect, it } from 'vitest'
import {
  assessDockHealth,
  decideAutoReload,
  dockHealthReport,
  fullReloadReport,
  hmrUpdateReport,
  longFrameReport,
  longTaskReport,
  slowInputReport,
  vueErrorReport,
  HMR_PATHS_KEPT,
  isBenignError,
  uncaughtErrorToast,
  vueErrorToast,
  type DockHealthCounts
} from '../report'

const ctx = { epoch: 'ep01', hmr: 3 }

function counts(overrides: Partial<DockHealthCounts> = {}): DockHealthCounts {
  return {
    panelHost: 1,
    docks: 1,
    contentContainers: 4,
    emptyContentContainers: 0,
    appChildren: 1,
    bodyTextChars: 5000,
    ...overrides
  }
}

describe('assessDockHealth', () => {
  it('is healthy when the dock is intact', () => {
    expect(assessDockHealth(counts(), counts())).toEqual({ healthy: true, reasons: [] })
  })

  it('flags the panel host disappearing only when it was there before the update', () => {
    const gone = counts({ panelHost: 0, docks: 0, contentContainers: 0 })
    expect(assessDockHealth(counts(), gone).reasons).toEqual(['.panel-host unmounted'])
    // Welcome screen: no dock before, none after — not a failure.
    expect(assessDockHealth(gone, gone).healthy).toBe(true)
    // No baseline at all (mount probe): only a missing Vue root is a failure.
    expect(assessDockHealth(null, gone).healthy).toBe(true)
    expect(assessDockHealth(null, counts({ appChildren: 0 })).reasons).toEqual([
      '#app has no children'
    ])
  })

  it('flags a mounted dock whose panels rendered nothing — the grey-screen signature', () => {
    expect(assessDockHealth(counts(), counts({ emptyContentContainers: 4 })).reasons).toEqual([
      'all 4 panel content containers are empty'
    ])
    expect(assessDockHealth(counts(), counts({ contentContainers: 0 })).reasons).toEqual([
      'dock has no panel content containers'
    ])
    expect(assessDockHealth(counts(), counts({ docks: 0 })).reasons).toEqual([
      '.panel-host has no .dv-dockview'
    ])
    expect(assessDockHealth(counts(), counts({ contentContainers: 2 })).reasons).toEqual([
      'panel content containers dropped 4 → 2'
    ])
  })
})

describe('report builders', () => {
  it('dockHealthReport is an error entry carrying before/after and the reasons', () => {
    const report = dockHealthReport('hmr update', counts(), counts({ docks: 0 }), ctx)
    expect(report).toMatchObject({ level: 'error', tag: 'dock:health', epoch: 'ep01', hmr: 3 })
    expect(report.msg).toContain('.panel-host has no .dv-dockview')
    expect(report.data).toMatchObject({ reason: 'hmr update', before: counts() })
    expect(dockHealthReport('mount', null, counts(), ctx).level).toBe('info')
  })

  it('hmrUpdateReport counts js vs css and bounds the path list', () => {
    const updates = Array.from({ length: HMR_PATHS_KEPT + 5 }, (_, i) => ({
      type: i % 4 === 0 ? 'css-update' : 'js-update',
      path: `/src/components/C${i}.vue`
    }))
    // Duplicate path (a module updated twice in one payload) counts once.
    updates.push({ type: 'js-update', path: '/src/components/C1.vue' })
    const report = hmrUpdateReport({ updates }, ctx)
    expect(report).toMatchObject({ level: 'info', tag: 'hmr:update', hmr: 3 })
    expect(report.data).toMatchObject({ count: updates.length, css: 8, js: updates.length - 8 })
    expect((report.data?.paths as string[]).length).toBe(HMR_PATHS_KEPT)
    expect(report.data?.pathsOmitted).toBe(5)
  })

  it('fullReloadReport names the file that forced the reload', () => {
    expect(fullReloadReport({ path: '/src/shared/x.ts' }, ctx)).toMatchObject({
      level: 'warn',
      tag: 'hmr:full-reload',
      msg: 'full page reload triggered by /src/shared/x.ts'
    })
    expect(fullReloadReport(undefined, ctx).msg).toBe('full page reload')
  })

  it('vueErrorReport serializes the error with its stack and names the component and hook', () => {
    const report = vueErrorReport(new TypeError('x is undefined'), 'render', 'PanelHost', ctx)
    expect(report.msg).toBe('TypeError: x is undefined (in <PanelHost> during render)')
    expect(report.data).toMatchObject({ info: 'render', component: 'PanelHost' })
    expect((report.data?.error as { stack: string }).stack).toContain('x is undefined')
    expect(vueErrorReport('string thrown', 'setup', null, ctx).msg).toContain('<?>')
  })
})

describe('decideAutoReload', () => {
  it('reloads on an unhealthy HMR-update probe and increments the count', () => {
    expect(decideAutoReload('hmr update', 'error', 0, 2)).toEqual({ reload: true, nextCount: 1 })
    expect(decideAutoReload('hmr update', 'error', 1, 2)).toEqual({ reload: true, nextCount: 2 })
  })

  it('gives up once the cap is reached, without incrementing further', () => {
    expect(decideAutoReload('hmr update', 'error', 2, 2)).toEqual({ reload: false, nextCount: 2 })
  })

  it('resets the count the moment a probe is healthy', () => {
    expect(decideAutoReload('hmr update', 'info', 2, 2)).toEqual({ reload: false, nextCount: 0 })
  })

  it('never reloads on the post-mount baseline probe — a broken mount means the code itself is broken', () => {
    // A non-zero starting count is left untouched (not reset, not incremented)
    // since a mount probe carries no HMR-update evidence either way.
    expect(decideAutoReload('mount', 'error', 1, 2)).toEqual({ reload: false, nextCount: 1 })
  })
})

describe('longTaskReport', () => {
  it('summarises a burst with its worst tasks first and keeps the sampled context', () => {
    const report = longTaskReport(
      [
        { startTime: 1000.4, duration: 60.2 },
        { startTime: 1200, duration: 340.6 },
        { startTime: 1700, duration: 90 },
        { startTime: 1900, duration: 55 }
      ],
      { typing: true, chat: { streaming: 1 } },
      ctx
    )
    expect(report.tag).toBe('perf:longtask')
    expect(report.level).toBe('warn')
    expect(report.msg).toBe('4 long tasks, max 341 ms, total 546 ms')
    expect(report.data).toMatchObject({
      count: 4,
      maxMs: 341,
      firstAtMs: 1000,
      top: [
        { atMs: 1200, ms: 341 },
        { atMs: 1700, ms: 90 },
        { atMs: 1000, ms: 60 }
      ],
      context: { typing: true, chat: { streaming: 1 } }
    })
    expect(report.epoch).toBe('ep01')
  })

  it('stays at info while every task is under the warning threshold', () => {
    const report = longTaskReport([{ startTime: 5, duration: 80 }], {}, ctx)
    expect(report.level).toBe('info')
    expect(report.msg).toBe('1 long task, max 80 ms, total 80 ms')
  })
})

describe('slowInputReport', () => {
  it('names what each slow keystroke hit', () => {
    const report = slowInputReport(
      [
        { startTime: 10, duration: 112, label: 'keydown on TEXTAREA' },
        { startTime: 400, duration: 240, label: 'input on TEXTAREA' }
      ],
      { typing: true },
      ctx
    )
    expect(report.tag).toBe('perf:input')
    expect(report.level).toBe('warn')
    expect(report.msg).toBe('2 slow keystrokes, max 240 ms, total 352 ms')
    expect(report.data?.top).toEqual([
      { atMs: 400, ms: 240, what: 'input on TEXTAREA' },
      { atMs: 10, ms: 112, what: 'keydown on TEXTAREA' }
    ])
  })
})

describe('longFrameReport', () => {
  const onInput = 'event-listener TEXTAREA.oninput → onInput (Chat.vue)'

  it('totals script, forced layout and rendering time, and ranks the scripts', () => {
    const report = longFrameReport(
      [
        {
          startTime: 10,
          duration: 90,
          parts: {
            scriptMs: 20.4,
            forcedLayoutMs: 12,
            renderMs: 60,
            styleLayoutMs: 55,
            scripts: [{ what: onInput, ms: 20.4 }]
          }
        },
        {
          startTime: 300,
          duration: 70,
          parts: {
            scriptMs: 30,
            forcedLayoutMs: 0,
            renderMs: 35.6,
            styleLayoutMs: 30,
            scripts: [
              { what: onInput, ms: 10 },
              { what: 'user-callback FrameRequestCallback → tick', ms: 20 }
            ]
          }
        }
      ],
      { typing: true },
      ctx
    )
    expect(report.tag).toBe('perf:frame')
    expect(report.msg).toBe('2 long frames, max 90 ms, total 160 ms')
    expect(report.data?.split).toEqual({
      scriptMs: 50,
      forcedLayoutMs: 12,
      renderMs: 96,
      styleLayoutMs: 85
    })
    expect(report.data?.byScript).toEqual([
      { what: onInput, count: 2, totalMs: 30 },
      { what: 'user-callback FrameRequestCallback → tick', count: 1, totalMs: 20 }
    ])
  })
})

describe('error toasts', () => {
  it('treats aborted fetches and ResizeObserver loop notices as benign', () => {
    expect(isBenignError(new DOMException('The user aborted a request.', 'AbortError'))).toBe(true)
    expect(isBenignError({ name: 'AbortError', message: 'signal is aborted' })).toBe(true)
    expect(
      isBenignError(null, 'ResizeObserver loop completed with undelivered notifications.')
    ).toBe(true)
    expect(isBenignError(new Error('ResizeObserver loop limit exceeded'))).toBe(true)
    expect(isBenignError(new TypeError('x is undefined'))).toBe(false)
    expect(isBenignError(new DOMException('timed out', 'TimeoutError'))).toBe(false)
  })

  it('summarises uncaught errors and rejections', () => {
    expect(uncaughtErrorToast(new TypeError('x is undefined'))).toEqual({
      title: 'Unexpected error',
      description: 'TypeError: x is undefined'
    })
    expect(uncaughtErrorToast(new Error('disk full')).description).toBe('disk full')
    expect(uncaughtErrorToast('plain reason').description).toBe('plain reason')
    expect(uncaughtErrorToast(null, 'Uncaught SyntaxError: bad token').description).toBe(
      'Uncaught SyntaxError: bad token'
    )
    expect(uncaughtErrorToast(new Error('a'.repeat(500))).description).toHaveLength(241)
  })

  it('names the failing component and hook', () => {
    expect(vueErrorToast(new Error('boom'), 'mounted hook', 'ChatPanel')).toEqual({
      title: 'Error in <ChatPanel>',
      description: 'boom (during mounted hook)'
    })
    // Production builds pass an error-reference URL instead of the hook name.
    expect(
      vueErrorToast(new Error('boom'), 'https://vuejs.org/error-reference/#runtime-1', null)
    ).toEqual({ title: 'Unexpected error in a component', description: 'boom' })
  })
})
