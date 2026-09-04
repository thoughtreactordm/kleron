import { describe, it, expect } from 'vitest'
import {
  widgetSurfaces,
  widgetHasPanelSurface,
  widgetHasGadgetSurface,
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

  it('requires apiVersion === 1 (clean break, no pre-v1 adapter)', () => {
    expect(validateWidgetManifest(demo({ apiVersion: undefined }), 'demo').ok).toBe(false)
    expect(validateWidgetManifest(demo({ apiVersion: 2 }), 'demo').ok).toBe(false)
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
    expect(r.ok ? '' : r.error).toMatch(/built-in/)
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
