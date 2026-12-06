import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// The dispatcher imports electron and the settings service; stub what it
// touches. `home` is the fake home the widgets root resolves under.
const h = vi.hoisted(() => ({ home: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => h.home },
  shell: { openExternal: vi.fn(async () => undefined) }
}))
vi.mock('../../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../../../ipc/typedIpc', () => ({ handleIpc: vi.fn() }))

import { handleWidgetCall, MAX_LIST_ENTRIES } from '../widgetCapabilities'
import { widgetRegistry } from '../WidgetRegistryService'
import type { WidgetManifest } from '../../../../shared/widgets'

function manifest(id: string): WidgetManifest {
  return {
    apiVersion: 1,
    id,
    name: id,
    author: 'you',
    type: 'rich',
    icon: 'i-lucide-box',
    trigger: {},
    permissions: { 'fs.widget': true }
  } as WidgetManifest
}

describe('fs.list', () => {
  beforeAll(() => {
    h.home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-caps-')))
    const root = path.join(h.home, '.kleron', 'widgets')
    const many = path.join(root, 'many', 'data')
    fs.mkdirSync(many, { recursive: true })
    for (let i = 0; i < MAX_LIST_ENTRIES + 5; i++) fs.writeFileSync(path.join(many, `f${i}`), '')
    const few = path.join(root, 'few', 'data')
    fs.mkdirSync(path.join(few, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(few, 'a.json'), '{}')
    fs.mkdirSync(path.join(root, 'empty'), { recursive: true })
    widgetRegistry.setManifests([manifest('many'), manifest('few'), manifest('empty')])
  })

  afterAll(() => {
    widgetRegistry.setManifests([])
    fs.rmSync(h.home, { recursive: true, force: true })
  })

  it('caps a large directory and flags the result truncated', () => {
    const r = handleWidgetCall({ widgetId: 'many', name: 'fs.list', args: {} })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect((r.data as unknown[]).length).toBe(MAX_LIST_ENTRIES)
    expect(r.truncated).toBe(true)
  })

  it('returns a small directory whole, without the flag', () => {
    const r = handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: '.' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const entries = (r.data as { name: string; dir: boolean }[]).sort((a, b) =>
      a.name.localeCompare(b.name)
    )
    expect(entries).toEqual([
      { name: 'a.json', dir: false },
      { name: 'sub', dir: true }
    ])
    expect(r.truncated).toBeUndefined()
  })

  it('lists nothing when the widget has no data folder yet', () => {
    expect(handleWidgetCall({ widgetId: 'empty', name: 'fs.list' })).toEqual({ ok: true, data: [] })
  })

  it('reports a missing subfolder as not found', () => {
    const r = handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: 'nope' } })
    expect(r).toEqual({ ok: false, error: 'not found' })
  })

  it('denies a path that leaves the data jail', () => {
    const r = handleWidgetCall({ widgetId: 'few', name: 'fs.list', args: { path: '../..' } })
    expect(r).toEqual({ ok: false, error: 'denied' })
  })
})
