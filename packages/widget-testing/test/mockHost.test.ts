import { describe, expect, it, vi } from 'vitest'
import { createMockHost, type MockHost } from '../src/index'

const CARD = 'kleron.card'
const CARDS = [
  { taskId: 'c1', title: 'Fix the parser', status: 'todo', labels: ['bug'] },
  { taskId: 'c2', title: 'Ship the board', status: 'done', labels: ['ui'] },
  { taskId: 'c3', title: 'Write the docs', status: 'in-progress', labels: ['docs', 'bug'] }
]

function cardHost(permissions = { 'model.read': [CARD] }): MockHost {
  return createMockHost({
    permissions,
    model: {
      types: [{ id: CARD, label: 'Kanban cards', idField: 'taskId' }],
      records: { [CARD]: CARDS }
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
    const host = cardHost()
    const bugs = await host.kleron.model.query({ typeId: CARD, filter: { labels: 'bug' } })
    expect(bugs.records.map((r) => r.ref.recordId)).toEqual(['c1', 'c3'])
    const sorted = await host.kleron.model.query({
      typeId: CARD,
      sort: [{ field: 'title', dir: 'desc' }],
      limit: 2
    })
    expect(sorted.records.map((r) => r.title)).toEqual(['Write the docs', 'Ship the board'])
    expect(sorted.nextCursor).toBe('2')
    const rest = await host.kleron.model.query({ typeId: CARD, cursor: '2' })
    expect(rest.records).toHaveLength(1)
    const search = await host.kleron.model.query({ typeId: CARD, search: 'PARSER' })
    expect(search.records[0].ref).toEqual({ typeId: CARD, recordId: 'c1', spaceId: 'space-1' })
    expect(await host.kleron.model.get({ typeId: CARD, recordId: 'nope' })).toBeNull()
  })

  it('has no write call', () => {
    const host = cardHost()
    expect('write' in host.kleron.model).toBe(false)
  })

  it('keeps one host subscription per type and drops it with the last callback', async () => {
    const host = cardHost()
    const offA = host.kleron.model.subscribe(CARD, () => {})
    const offB = host.kleron.model.subscribe(CARD, () => {})
    await host.flush()
    expect(host.calls.filter((c) => c.name === 'model.subscribe')).toHaveLength(1)
    offA()
    offB()
    await host.flush()
    expect(host.subscriptions.size).toBe(0)
  })

  it('tells subscribers about outside changes', () => {
    const host = cardHost()
    const changes = vi.fn()
    host.kleron.model.subscribe(CARD, changes)
    host.putRecord(CARD, { taskId: 'c2', title: 'Ship it', status: 'done', labels: [] })
    host.deleteRecord(CARD, 'c3')
    expect(changes.mock.calls.map(([c]) => c[0].kind)).toEqual(['upsert', 'delete'])
  })

  it('selects records and records the selection', async () => {
    const host = cardHost()
    const sel = await host.kleron.select({ typeId: CARD, recordId: 'c2' })
    expect(sel.type).toEqual({ id: CARD, label: 'Kanban cards' })
    expect(host.selections).toEqual([{ typeId: CARD, recordId: 'c2' }])
    await expect(host.kleron.select({ typeId: CARD, recordId: 'x' })).rejects.toThrow('not found')
  })

  it('installs onto globalThis and undoes it', () => {
    const host = createMockHost()
    const undo = host.install()
    expect((globalThis as Record<string, unknown>).kleron).toBe(host.kleron)
    undo()
    expect((globalThis as Record<string, unknown>).kleron).toBeUndefined()
  })
})
