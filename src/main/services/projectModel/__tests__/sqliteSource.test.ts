// The read-only sqlite adapter against the web-app fixture's dev.db (built
// from dev.sql on node:sqlite): schema from table_xinfo, query push-down,
// get by primary key, rejected writes and data_version polling (§7.4).

import { afterEach, describe, expect, it } from 'vitest'
import type { RecordRef } from '../../../../shared/projectModel'
import { openFixture, openWritable, type Fixture } from './harness'

let fx: Fixture
afterEach(() => fx?.cleanup())

const ref = (typeId: string, recordId: string): RecordRef => ({ typeId, recordId, spaceId: 's1' })

/** The web-app fixture with the composite-key and no-key tables declared too. */
function openWithAllTables(): Fixture {
  fx = openFixture('web-app')
  const decl = JSON.parse(fx.read('.kleron/model.json'))
  decl.types.line = { source: { kind: 'sqlite', path: 'dev.db', table: 'order_lines' } }
  decl.types.audit = { source: { kind: 'sqlite', path: 'dev.db', table: 'audit_log' } }
  decl.types.missing = { source: { kind: 'sqlite', path: 'dev.db', table: 'nope' } }
  fx.write('.kleron/model.json', JSON.stringify(decl))
  return fx
}

describe('sqlite (order)', () => {
  it('queries with filter, search, sort and a keyset cursor', async () => {
    fx = openFixture('web-app')
    const all = await fx.service.query({ typeId: 'order' }, 's1')
    expect(all.records.map((r) => r.ref.recordId)).toEqual(['1', '2', '3'])
    expect(all.total).toBe(3)
    expect(all.records[0]).toMatchObject({
      title: 'ada@example.com',
      data: { quantity: 1, status: 'paid', notes: null }
    })

    const paid = await fx.service.query(
      { typeId: 'order', filter: { status: ['paid', 'shipped'] } },
      's1'
    )
    expect(paid.records.map((r) => r.ref.recordId)).toEqual(['1', '2'])
    expect(paid.total).toBe(2)

    const noNotes = await fx.service.query({ typeId: 'order', filter: { notes: null } }, 's1')
    expect(noNotes.records.map((r) => r.ref.recordId)).toEqual(['1', '3'])

    const search = await fx.service.query({ typeId: 'order', search: 'GRACE' }, 's1')
    expect(search.records.map((r) => r.ref.recordId)).toEqual(['2'])

    const byDate = await fx.service.query(
      { typeId: 'order', sort: [{ field: 'placed_at', dir: 'desc' }], limit: 2 },
      's1'
    )
    expect(byDate.records.map((r) => r.ref.recordId)).toEqual(['3', '2'])
    expect(byDate.nextCursor).toBe('o:2')

    const first = await fx.service.query({ typeId: 'order', limit: 2 }, 's1')
    expect(first.nextCursor).toBe('k:2')
    const next = await fx.service.query(
      { typeId: 'order', limit: 2, cursor: first.nextCursor! },
      's1'
    )
    expect(next.records.map((r) => r.ref.recordId)).toEqual(['3'])
    expect(next.nextCursor).toBeNull()

    const desc = await fx.service.query(
      { typeId: 'order', sort: [{ field: '$id', dir: 'desc' }], limit: 1 },
      's1'
    )
    expect(desc.records[0].ref.recordId).toBe('3')
    expect(desc.nextCursor).toBe('k:3')

    await expect(
      fx.service.query({ typeId: 'order', filter: { 'x; DROP TABLE orders': 1 } }, 's1')
    ).rejects.toThrow(/not a column/)
  })

  it('gets a row by primary key', async () => {
    fx = openFixture('web-app')
    expect(await fx.service.get(ref('order', '2'))).toMatchObject({
      ref: { typeId: 'order', recordId: '2', spaceId: 's1' },
      data: { customer_email: 'grace@example.com', notes: 'Gift wrap' }
    })
    expect(await fx.service.get(ref('order', '99'))).toBeNull()
  })

  it('rejects writes in v1', async () => {
    fx = openFixture('web-app')
    const res = await fx.service.write({ ref: ref('order', '1'), patch: { status: 'refunded' } })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) })
  })

  it('ids composite keys as JSON arrays and rowid tables as unstable', async () => {
    openWithAllTables()
    const state = await fx.service.state()
    const byId = Object.fromEntries(state.types.map((t) => [t.id, t]))
    expect(byId.line.idStable).toBe(true)
    expect(byId.audit.idStable).toBe(false)
    expect(byId.missing.diagnostics).toEqual(['table "nope" not found in dev.db'])

    const lines = await fx.service.query({ typeId: 'line' }, 's1')
    expect(lines.records.map((r) => r.ref.recordId)).toEqual(['[1,1]', '[2,1]', '[2,2]'])
    expect(lines.nextCursor).toBeNull()
    expect((await fx.service.get(ref('line', '[2,2]')))?.data).toEqual({
      order_id: 2,
      line_no: 2,
      sku: 'whetstone'
    })

    const audit = await fx.service.query({ typeId: 'audit' }, 's1')
    expect(audit.records.map((r) => r.ref.recordId)).toEqual(['1'])
    expect(audit.records[0].data).toEqual({ message: 'seeded', at: '2025-03-01T00:00:00Z' })
    expect(await fx.service.get(ref('audit', '1'))).not.toBeNull()
  })

  it('polls data_version only while subscribed', async () => {
    fx = openFixture('web-app')
    const writer = openWritable(fx.root)
    try {
      await fx.service.subscribe('order')
      fx.service.pollSqlite()
      expect(fx.emitted).toEqual([])

      writer.exec(
        `INSERT INTO orders (customer_email, product_sku, total_cents, placed_at) VALUES ('x@example.com', 'whetstone', 3500, '2025-03-05T00:00:00Z')`
      )
      fx.service.pollSqlite()
      expect(fx.emitted).toEqual([
        { changes: [{ typeId: 'order', recordIds: [], kind: 'upsert' }], typesChanged: false }
      ])

      fx.service.pollSqlite()
      expect(fx.emitted).toHaveLength(1)

      writer.exec('ALTER TABLE orders ADD COLUMN coupon TEXT')
      fx.service.pollSqlite()
      expect(fx.emitted[1]).toEqual({
        changes: [{ typeId: 'order', recordIds: [], kind: 'upsert' }],
        typesChanged: true
      })
      const order = (await fx.service.state()).types.find((t) => t.id === 'order')!
      expect(order.schema.properties).toHaveProperty('coupon')

      fx.service.unsubscribe('order')
      writer.exec(`UPDATE orders SET status = 'refunded' WHERE id = 1`)
      fx.service.pollSqlite()
      expect(fx.emitted).toHaveLength(2)
    } finally {
      writer.close()
    }
  })
})
