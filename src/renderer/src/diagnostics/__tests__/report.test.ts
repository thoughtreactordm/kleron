import { describe, expect, it } from 'vitest'
import {
  assessDockHealth,
  decideAutoReload,
  dockHealthReport,
  fullReloadReport,
  hmrUpdateReport,
  vueErrorReport,
  HMR_PATHS_KEPT,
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
