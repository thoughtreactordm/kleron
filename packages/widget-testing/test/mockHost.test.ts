import { describe, expect, it, vi } from 'vitest'
import { createMockHost, type MockHost } from '../src/index'

const PRODUCTS = [
  { id: 'chef-knife', name: 'Chef knife', stock: 4, tags: ['steel'] },
  { id: 'board', name: 'Cutting board', stock: 0, tags: ['wood'] },
  { id: 'whetstone', name: 'Whetstone', stock: 12, tags: ['stone', 'steel'] }
]

function productHost(
  permissions = { 'model.read': ['product'], 'model.write': ['product'] }
): MockHost {
  return createMockHost({
    permissions,
    model: {
      types: [
        {
          id: 'product',
          label: 'Product',
          titleField: 'name',
          validate: (r) =>
            typeof r.stock === 'number' && r.stock < 0
              ? [{ path: '/stock', message: 'must be >= 0' }]
              : []
        }
      ],
      records: { product: PRODUCTS }
    }
  })
}

describe('createMockHost', () => {
  it('records setData, context cards and logs', () => {
    const host = createMockHost()
    host.kleron.setData({ count: 1 })
    host.kleron.setData({ status: 'ok' })
    host.kleron.createContextCard({ title: 't', summary: 's', content: 'c' })
    host.kleron.log('hello', { a: 1 })
    expect(host.data).toEqual({ count: 1, status: 'ok' })
    expect(host.contextCards).toHaveLength(1)
    expect(host.logs).toEqual([['hello', { a: 1 }]])
  })

  it('drops context cards when the manifest opts out', () => {
    const host = createMockHost({ permissions: { contextCards: false } })
    host.kleron.createContextCard({ title: 't', summary: 's', content: 'c' })
    expect(host.contextCards).toHaveLength(0)
  })

  it('denies calls the manifest does not grant, with the host error', async () => {
    const host = createMockHost()
    await expect(host.kleron.fs.read('a.txt')).rejects.toThrow('denied')
    await expect(host.kleron.settings.get('theme.name')).rejects.toThrow('denied')
    await expect(host.kleron.openExternal('https://x.dev')).rejects.toThrow('denied')
    await expect(host.kleron.model.query({ typeId: 'product' })).rejects.toThrow('denied')
    expect(host.calls.map((c) => c.ok)).toEqual([false, false, false, false])
  })

  it('reads and writes data files inside the widget folder', async () => {
    const host = createMockHost({
      permissions: { 'fs.widget': true },
      files: { 'notes/a.txt': 'A' }
    })
    await host.kleron.fs.write('b.txt', 'B')
    expect(await host.kleron.fs.read('b.txt')).toBe('B')
    expect(await host.kleron.fs.list()).toEqual([
      { name: 'notes', dir: true },
      { name: 'b.txt', dir: false }
    ])
    await expect(host.kleron.fs.read('missing')).rejects.toThrow('not found')
    await expect(host.kleron.fs.read('../escape')).rejects.toThrow('denied')
  })

  it('reads only the allowlisted settings', async () => {
    const host = createMockHost({
      permissions: { 'settings.read': true },
      settings: { 'theme.name': 'oscine' }
    })
    expect(await host.kleron.settings.get('theme.name')).toBe('oscine')
    await expect(
      host.kleron.request('settings.get', { key: 'agents.mcp.enabled' })
    ).rejects.toThrow('denied')
  })

  it('pushes the host side: refresh, commands, theme, space, params', () => {
    const host = createMockHost({ panel: { id: 'widget:x:2', params: { view: 'a' } } })
    const seen: unknown[] = []
    host.kleron.onRefresh(() => seen.push('refresh'))
    host.kleron.onCommand('clear', (c) => seen.push(c))
    host.kleron.onTheme((t) => seen.push(t.colorMode))
    host.kleron.onSpace((s) => seen.push(s?.name ?? null))
    host.kleron.panel.onParams((p) => seen.push(p.view))
    host.refresh()
    host.command('clear')
    host.command('other')
    host.setTheme({ colorMode: 'light', vars: { '--ui-bg': 'white' } })
    host.setSpace(null)
    host.setParams({ view: 'b' })
    expect(seen).toEqual(['dark', 'Test Space', 'a', 'refresh', 'clear', 'light', null, 'b'])
    expect(host.kleron.panel.id).toBe('widget:x:2')
  })

  it('leaves the v2 members off a v1 widget', () => {
    const host = createMockHost({ apiVersion: 1 })
    expect('model' in host.kleron).toBe(false)
    expect('select' in host.kleron).toBe(false)
    expect('apiVersion' in host.kleron).toBe(false)
  })

  it('queries the model with filter, search, sort and paging', async () => {
    const host = productHost()
    const steel = await host.kleron.model.query({ typeId: 'product', filter: { tags: 'steel' } })
    expect(steel.records.map((r) => r.ref.recordId)).toEqual(['chef-knife', 'whetstone'])
    const sorted = await host.kleron.model.query({
      typeId: 'product',
      sort: [{ field: 'stock', dir: 'desc' }],
      limit: 2
    })
    expect(sorted.records.map((r) => r.title)).toEqual(['Whetstone', 'Chef knife'])
    expect(sorted.nextCursor).toBe('2')
    const rest = await host.kleron.model.query({ typeId: 'product', cursor: '2' })
    expect(rest.records).toHaveLength(1)
    const search = await host.kleron.model.query({ typeId: 'product', search: 'BOARD' })
    expect(search.records[0].ref).toEqual({
      typeId: 'product',
      recordId: 'board',
      spaceId: 'space-1'
    })
    expect(await host.kleron.model.get({ typeId: 'product', recordId: 'nope' })).toBeNull()
  })

  it('writes like the host: merge, unset, create, schema issues, change events', async () => {
    const host = productHost()
    const changes = vi.fn()
    host.kleron.model.subscribe('product', changes)
    const ok = await host.kleron.model.write({ typeId: 'product', recordId: 'board' }, { stock: 3 })
    expect(ok).toMatchObject({ ok: true, written: true, record: { data: { stock: 3 } } })
    const same = await host.kleron.model.write(
      { typeId: 'product', recordId: 'board' },
      { stock: 3 }
    )
    expect(same).toMatchObject({ ok: true, written: false })
    const bad = await host.kleron.model.write(
      { typeId: 'product', recordId: 'board' },
      { stock: -1 }
    )
    expect(bad).toMatchObject({ ok: false, issues: [{ path: '/stock' }] })
    const missing = await host.kleron.model.write(
      { typeId: 'product', recordId: 'pan' },
      { stock: 1 }
    )
    expect(missing.ok).toBe(false)
    const created = await host.kleron.model.write(
      { typeId: 'product', recordId: 'pan' },
      { name: 'Pan', stock: 1 },
      { create: true }
    )
    expect(created.ok).toBe(true)
    await host.flush()
    expect(changes).toHaveBeenCalledTimes(2)
    expect(host.records('product')).toHaveLength(4)
    expect(host.subscriptions.has('product')).toBe(true)
  })

  it('refuses writes without model.write', async () => {
    const host = productHost({ 'model.read': ['product'], 'model.write': [] })
    await expect(
      host.kleron.model.write({ typeId: 'product', recordId: 'board' }, { stock: 1 })
    ).rejects.toThrow('denied')
  })

  it('keeps one host subscription per type and drops it with the last callback', async () => {
    const host = productHost()
    const offA = host.kleron.model.subscribe('product', () => {})
    const offB = host.kleron.model.subscribe('product', () => {})
    await host.flush()
    expect(host.calls.filter((c) => c.name === 'model.subscribe')).toHaveLength(1)
    offA()
    offB()
    await host.flush()
    expect(host.subscriptions.size).toBe(0)
  })

  it('tells subscribers about outside changes', () => {
    const host = productHost()
    const changes = vi.fn()
    host.kleron.model.subscribe('product', changes)
    host.putRecord('product', { id: 'board', name: 'Board', stock: 9 })
    host.deleteRecord('product', 'whetstone')
    expect(changes.mock.calls.map(([c]) => c[0].kind)).toEqual(['upsert', 'delete'])
  })

  it('selects records and records the selection', async () => {
    const host = productHost()
    const sel = await host.kleron.select({ typeId: 'product', recordId: 'board' })
    expect(sel.type).toEqual({ id: 'product', label: 'Product' })
    expect(host.selections).toEqual([{ typeId: 'product', recordId: 'board' }])
    await expect(host.kleron.select({ typeId: 'product', recordId: 'x' })).rejects.toThrow(
      'not found'
    )
  })

  it('installs onto globalThis and undoes it', () => {
    const host = createMockHost()
    const undo = host.install()
    expect((globalThis as Record<string, unknown>).kleron).toBe(host.kleron)
    undo()
    expect((globalThis as Record<string, unknown>).kleron).toBeUndefined()
  })
})
