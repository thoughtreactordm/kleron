import { describe, it, expect } from 'vitest'
import {
  widgetSurfaces,
  widgetHasPanelSurface,
  widgetHasGadgetSurface,
  evaluateRule,
  BUILTIN_WIDGET_IDS,
  type WidgetManifest
} from '../widgets'
import { validateWidgetManifest, isSafeRelativePath } from '../widgetPolicy'

/** A minimal valid external manifest whose id matches folder `demo`. */
function demo(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    apiVersion: 1,
    id: 'demo',
    name: 'Demo',
    author: 'you',
    type: 'thin',
    icon: 'i-lucide-box',
    trigger: {},
    ...overrides
  }
}

describe('validateWidgetManifest', () => {
  it('accepts a minimal valid external manifest', () => {
    const result = validateWidgetManifest(demo(), 'demo')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.manifest.id).toBe('demo')
  })

  it('requires apiVersion 1 or 2 (clean break, no pre-v1 adapter)', () => {
    expect(validateWidgetManifest(demo({ apiVersion: undefined }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ apiVersion: 3 }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ apiVersion: 2 }), 'demo').ok).toBe(true)
    const r = validateWidgetManifest(demo({ apiVersion: undefined }), 'demo')
    expect(r.ok ? '' : r.error).toMatch(/apiVersion/)
  })

  it('rejects an id that does not equal the folder name', () => {
    const r = validateWidgetManifest(demo({ id: 'demo' }), 'other')
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toMatch(/must equal the folder name/)
  })

  it('rejects an id that violates the id pattern', () => {
    expect(validateWidgetManifest(demo({ id: 'Demo' }), 'Demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ id: 'a:b' }), 'a:b').ok).toBe(false)
    expect(validateWidgetManifest(demo({ id: '1demo' }), '1demo').ok).toBe(false)
  })

  it('rejects a collision with a builtin id (builtins win)', () => {
    const r = validateWidgetManifest(demo({ id: 'todo' }), 'todo')
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toBe(
      'id "todo" is reserved by a built-in widget. Rename the folder and its manifest id'
    )
  })

  it('names the clash for every reserved builtin id', () => {
    for (const id of BUILTIN_WIDGET_IDS) {
      const r = validateWidgetManifest(demo({ id }), id)
      expect(r.ok ? '' : r.error).toContain(`"${id}" is reserved`)
    }
  })

  it('fails closed on an unknown permission key', () => {
    const r = validateWidgetManifest(demo({ permissions: { 'fs.project': true } }), 'demo')
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toMatch(/unknown permission/)
  })

  it('accepts the known permission keys', () => {
    const r = validateWidgetManifest(
      demo({ permissions: { network: ['unpkg.com'], 'fs.widget': true, 'settings.read': true } }),
      'demo'
    )
    expect(r.ok).toBe(true)
  })

  it('rejects an entry that escapes the folder, keeps a safe one', () => {
    expect(validateWidgetManifest(demo({ entry: '../evil.js' }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ entry: '/etc/passwd' }), 'demo').ok).toBe(false)
    const ok = validateWidgetManifest(demo({ entry: 'sub/app.js' }), 'demo')
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.entry).toBe('sub/app.js')
  })

  it('validates additive surfaces / panel shape', () => {
    expect(validateWidgetManifest(demo({ surfaces: ['gadget', 'panel'] }), 'demo').ok).toBe(true)
    expect(validateWidgetManifest(demo({ surfaces: ['nope'] }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ panel: { defaultSlot: 'right' } }), 'demo').ok).toBe(true)
    expect(validateWidgetManifest(demo({ panel: { defaultSlot: 'center' } }), 'demo').ok).toBe(
      false
    )
  })

  it('rejects a non-object manifest', () => {
    expect(validateWidgetManifest(null, 'demo').ok).toBe(false)
    expect(validateWidgetManifest(5, 'demo').ok).toBe(false)
  })

  it('requires a trigger for a gadget, but not for a panel-only widget', () => {
    expect(validateWidgetManifest(demo({ trigger: undefined }), 'demo').ok).toBe(false)
    const panelOnly = validateWidgetManifest(
      demo({ trigger: undefined, surfaces: ['panel'], panel: {} }),
      'demo'
    )
    expect(panelOnly.ok).toBe(true)
    if (panelOnly.ok) expect(panelOnly.manifest.trigger).toEqual({})
  })

  it('rejects trigger fields WidgetSlot cannot read', () => {
    const bad = [
      { label: 5 },
      { badge: { color: { default: 'red' } } },
      { badge: { bind: 'n', color: 'red' } },
      { badge: { bind: 'n', color: { default: 'red', rules: [{ when: 'n > 1' }] } } },
      { tooltip: 'hello' },
      { pulse: true }
    ]
    for (const trigger of bad) {
      expect(validateWidgetManifest(demo({ trigger }), 'demo').ok, JSON.stringify(trigger)).toBe(
        false
      )
    }
    const good = {
      label: { bind: 'label' },
      badge: { bind: 'n', hideWhenZero: true, color: { default: 'orange', rules: [] } },
      tooltip: { static: 'Hi' },
      pulse: { bind: 'busy' }
    }
    expect(validateWidgetManifest(demo({ trigger: good }), 'demo').ok).toBe(true)
  })

  it('floors refresh.interval and type-checks refresh / flyout', () => {
    expect(validateWidgetManifest(demo({ refresh: { interval: 1 } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ refresh: { interval: -5 } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ refresh: { interval: '60000' } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ refresh: { onFocus: 'yes' } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ refresh: { interval: 60000 } }), 'demo').ok).toBe(true)
    expect(validateWidgetManifest(demo({ flyout: { width: 0 } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ flyout: { width: 360, height: 460 } }), 'demo').ok).toBe(
      true
    )
  })

  it('type-checks permission values', () => {
    expect(validateWidgetManifest(demo({ permissions: { network: 'a.com' } }), 'demo').ok).toBe(
      false
    )
    expect(validateWidgetManifest(demo({ permissions: { network: [1] } }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ permissions: { 'fs.widget': 'yes' } }), 'demo').ok).toBe(
      false
    )
    expect(
      validateWidgetManifest(
        demo({ permissions: { network: ['a.com'], 'fs.widget': true, contextCards: false } }),
        'demo'
      ).ok
    ).toBe(true)
  })

  it('validates action: thin only, command or permitted http(s) url', () => {
    const ok = (overrides: Record<string, unknown>): boolean =>
      validateWidgetManifest(demo(overrides), 'demo').ok
    expect(ok({ action: { type: 'bridge-command', command: 'toggle' } })).toBe(true)
    expect(ok({ action: { type: 'bridge-command' } })).toBe(false)
    expect(ok({ type: 'rich', action: { type: 'bridge-command', command: 'x' } })).toBe(false)
    expect(ok({ action: { type: 'run', command: 'x' } })).toBe(false)
    const open = { type: 'shell-open', url: 'https://example.com' }
    expect(ok({ action: open })).toBe(false) // no permission
    expect(ok({ action: open, permissions: { 'shell.openExternal': true } })).toBe(true)
    expect(
      ok({
        action: { type: 'shell-open', url: 'file:///etc/passwd' },
        permissions: { 'shell.openExternal': true }
      })
    ).toBe(false)
  })

  it('validates menu items', () => {
    const ok = (menu: unknown): boolean => validateWidgetManifest(demo({ menu }), 'demo').ok
    expect(
      ok([
        { label: 'Refresh', command: 'refresh' },
        { separator: true },
        { label: 'Reset', command: 'reset', confirm: true }
      ])
    ).toBe(true)
    expect(ok('refresh')).toBe(false)
    expect(ok([{ label: 'Refresh' }])).toBe(false)
    expect(ok([{ command: 'refresh' }])).toBe(false)
    expect(ok([{ label: 'Reset', command: 'reset', confirm: 'yes' }])).toBe(false)
  })

  it('accepts a real-world rich panel widget (hackernews)', () => {
    const hackernews = {
      apiVersion: 1,
      id: 'hackernews',
      name: 'Hacker News',
      author: 'Kleron',
      url: 'https://news.ycombinator.com',
      type: 'rich',
      icon: 'i-lucide-newspaper',
      entry: 'index.html',
      surfaces: ['gadget', 'panel'],
      panel: { defaultSlot: 'right', minWidth: 320 },
      flyout: { width: 360, height: 460 },
      permissions: {
        network: ['hacker-news.firebaseio.com'],
        'fs.widget': true,
        'shell.openExternal': true
      },
      refresh: { interval: 300000 },
      trigger: {
        label: { bind: 'label' },
        badge: { bind: 'topScore', hideWhenZero: true, color: { default: 'orange' } },
        tooltip: { bind: 'tooltip' }
      }
    }
    expect(validateWidgetManifest(hackernews, 'hackernews').ok).toBe(true)
  })
})

describe('isSafeRelativePath', () => {
  it('accepts nested relative paths', () => {
    expect(isSafeRelativePath('index.js')).toBe(true)
    expect(isSafeRelativePath('assets/app.css')).toBe(true)
  })
  it('rejects traversal, absolute, and drive paths', () => {
    expect(isSafeRelativePath('../x')).toBe(false)
    expect(isSafeRelativePath('a/../../b')).toBe(false)
    expect(isSafeRelativePath('/abs')).toBe(false)
    expect(isSafeRelativePath('C:/win')).toBe(false)
    expect(isSafeRelativePath('')).toBe(false)
  })
})

describe('widget surface defaulting', () => {
  const base = { id: 'x', name: 'X', author: 'a', type: 'thin', icon: 'i', trigger: {} }
  const mk = (o: Partial<WidgetManifest>): WidgetManifest => ({ ...base, ...o }) as WidgetManifest

  it('defaults to gadget-only', () => {
    expect(widgetSurfaces(mk({}))).toEqual(['gadget'])
    expect(widgetHasPanelSurface(mk({}))).toBe(false)
    expect(widgetHasGadgetSurface(mk({}))).toBe(true)
  })

  it('a panel block implies gadget+panel when surfaces omitted', () => {
    expect(widgetSurfaces(mk({ panel: { defaultSlot: 'right' } }))).toEqual(['gadget', 'panel'])
    expect(widgetHasPanelSurface(mk({ panel: {} }))).toBe(true)
  })

  it('explicit surfaces win', () => {
    expect(widgetSurfaces(mk({ surfaces: ['panel'], panel: {} }))).toEqual(['panel'])
    expect(widgetHasGadgetSurface(mk({ surfaces: ['panel'] }))).toBe(false)
  })
})

describe('evaluateRule (badge color rules)', () => {
  const data = { n: 5, label: 'x' }

  it('handles every operator, including the two-character ones', () => {
    expect(evaluateRule(data, 'n > 4')).toBe(true)
    expect(evaluateRule(data, 'n < 6')).toBe(true)
    expect(evaluateRule(data, 'n >= 5')).toBe(true)
    expect(evaluateRule(data, 'n >= 6')).toBe(false)
    expect(evaluateRule(data, 'n <= 5')).toBe(true)
    expect(evaluateRule(data, 'n<=4')).toBe(false)
    expect(evaluateRule(data, 'n == 5')).toBe(true)
    expect(evaluateRule(data, 'n != 5')).toBe(false)
  })

  it('fails a rule whose sides are not numbers', () => {
    expect(evaluateRule(data, 'label == 1')).toBe(false)
    expect(evaluateRule(data, 'missing > 0')).toBe(false)
    expect(evaluateRule(data, 'nonsense')).toBe(false)
  })
})

describe('validateWidgetManifest v2 (WS3-18)', () => {
  const v2 = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
    demo({ apiVersion: 2, ...overrides })
  const error = (raw: Record<string, unknown>): string => {
    const r = validateWidgetManifest(raw, 'demo')
    return r.ok ? '' : r.error
  }

  it('accepts model.read and model.write type id lists', () => {
    const r = validateWidgetManifest(
      v2({
        permissions: {
          'model.read': ['product', 'kleron.workstream'],
          'model.write': ['product'],
          contextCards: true
        }
      }),
      'demo'
    )
    expect(r.ok).toBe(true)
  })

  it('accepts type ids the project may not declare yet (a load warning, not a failure)', () => {
    expect(
      validateWidgetManifest(v2({ permissions: { 'model.read': ['later'] } }), 'demo').ok
    ).toBe(true)
  })

  it('rejects model permissions on a v1 manifest', () => {
    expect(error(demo({ permissions: { 'model.read': ['product'] } }))).toMatch(/apiVersion": 2/)
  })

  it('rejects a model permission that is not a list of type ids', () => {
    expect(error(v2({ permissions: { 'model.read': 'product' } }))).toMatch(/model type ids/)
    expect(error(v2({ permissions: { 'model.write': [3] } }))).toMatch(/model type ids/)
    expect(error(v2({ permissions: { 'model.read': ['Bad Id'] } }))).toMatch(/model type ids/)
  })

  it('still fails closed on an unknown permission key in v2', () => {
    expect(error(v2({ permissions: { 'model.delete': ['x'] } }))).toMatch(/unknown permission/)
  })

  it('allows panel.singleton: false only in v2', () => {
    const panel = { panel: { singleton: false } }
    expect(validateWidgetManifest(v2(panel), 'demo').ok).toBe(true)
    expect(error(demo(panel))).toMatch(/singleton/)
    expect(error(v2({ panel: { singleton: 'no' } }))).toMatch(/singleton/)
  })

  it('leaves a v1 manifest valid exactly as before', () => {
    const v1 = demo({
      permissions: { network: ['api.example.com'], 'fs.widget': true, contextCards: false },
      panel: { singleton: true }
    })
    expect(validateWidgetManifest(v1, 'demo').ok).toBe(true)
  })
})
