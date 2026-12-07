// json-file, json-dir and frontmatter adapters through ProjectModelService,
// against the P0 fixtures (spec-widget-sdk-inspectors §7): query, get,
// schema-rejected write, idempotent write and change mapping.

import fs from 'fs'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RecordRef } from '../../../../shared/projectModel'
import { openFixture, type Fixture } from './harness'

let fx: Fixture
afterEach(() => fx?.cleanup())

const ref = (typeId: string, recordId: string): RecordRef => ({ typeId, recordId, spaceId: 's1' })

describe('model state', () => {
  it('has no model when model.json is missing', async () => {
    fx = openFixture('web-app')
    fs.rmSync(path.join(fx.root, '.kleron/model.json'))
    expect(await fx.service.state()).toEqual({ declared: false, types: [], diagnostics: [] })
    await expect(fx.service.query({ typeId: 'product' }, 's1')).rejects.toThrow(
      /no .kleron\/model.json/
    )
  })

  it('loads the web-app types with bundled schemas', async () => {
    fx = openFixture('web-app')
    const state = await fx.service.state()
    expect(state.diagnostics).toEqual([])
    const byId = Object.fromEntries(state.types.map((t) => [t.id, t]))
    expect(Object.keys(byId)).toEqual(['category', 'product', 'order'])
    expect(byId.product.writable).toBe(true)
    expect(byId.product.schema.properties).toMatchObject({
      price: { $ref: '#/$defs/money' }
    })
    expect(Object.keys(byId.product.schema.$defs as object)).toEqual([
      'digital',
      'physical',
      'money'
    ])
    expect(byId.order.writable).toBe(false)
    expect(byId.order.idStable).toBe(true)
    expect(byId.order.schema.properties).toMatchObject({
      status: { type: 'string', enum: ['pending', 'paid', 'shipped', 'refunded'] },
      notes: { type: ['string', 'null'] }
    })
  })

  it('loads a type read-only when zod cannot convert its schema', async () => {
    fx = openFixture('story-vault')
    const schema = JSON.parse(fx.read('schemas/place.schema.json'))
    schema.if = { properties: { kind: { const: 'city' } } }
    schema.then = { required: ['population'] }
    fx.write('schemas/place.schema.json', JSON.stringify(schema))
    const place = (await fx.service.state()).types.find((t) => t.id === 'place')!
    expect(place.writable).toBe(false)
    expect(place.diagnostics.join('\n')).toMatch(/if\/then\/else/)
    const res = await fx.service.write({
      ref: ref('place', 'harrowgate'),
      patch: { population: 1 }
    })
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) })
  })

  it('reports a missing schema file and drops only that type', async () => {
    fx = openFixture('story-vault')
    fs.rmSync(path.join(fx.root, 'schemas/event.schema.json'))
    const state = await fx.service.state()
    expect(state.types.map((t) => t.id)).toEqual(['character', 'place'])
    expect(state.diagnostics).toEqual(['type "event": schema schemas/event.schema.json not found'])
  })
})

describe('json-file (category)', () => {
  it('queries with filter, sort and cursor paging', async () => {
    fx = openFixture('web-app')
    const all = await fx.service.query({ typeId: 'category' }, 's1')
    expect(all.records.map((r) => r.ref.recordId)).toEqual(['garden', 'garden-tools', 'kitchen'])
    expect(all.total).toBe(3)

    const child = await fx.service.query({ typeId: 'category', filter: { parent: 'garden' } }, 's1')
    expect(child.records.map((r) => r.title)).toEqual(['Garden tools'])

    const first = await fx.service.query(
      { typeId: 'category', sort: [{ field: 'name', dir: 'desc' }], limit: 2 },
      's1'
    )
    expect(first.records.map((r) => r.ref.recordId)).toEqual(['kitchen', 'garden-tools'])
    const second = await fx.service.query(
      {
        typeId: 'category',
        sort: [{ field: 'name', dir: 'desc' }],
        limit: 2,
        cursor: first.nextCursor!
      },
      's1'
    )
    expect(second.records.map((r) => r.ref.recordId)).toEqual(['garden'])
    expect(second.nextCursor).toBeNull()
  })

  it('gets a record by ref', async () => {
    fx = openFixture('web-app')
    const rec = await fx.service.get(ref('category', 'garden-tools'))
    expect(rec).toMatchObject({ title: 'Garden tools', data: { parent: 'garden' } })
    expect(rec?.issues).toBeUndefined()
    expect(await fx.service.get(ref('category', 'nope'))).toBeNull()
  })

  it('rejects a write the schema refuses and leaves the file alone', async () => {
    fx = openFixture('web-app')
    const before = fx.read('data/categories.json')
    const res = await fx.service.write({ ref: ref('category', 'kitchen'), patch: { name: '' } })
    expect(res).toMatchObject({ ok: false, issues: [{ path: 'name' }] })
    expect(fx.read('data/categories.json')).toBe(before)
  })

  it('skips a write that changes nothing', async () => {
    fx = openFixture('web-app')
    const before = fx.read('data/categories.json')
    const res = await fx.service.write({
      ref: ref('category', 'kitchen'),
      patch: { name: 'Kitchen' }
    })
    expect(res).toMatchObject({ ok: true, written: false })
    expect(fx.read('data/categories.json')).toBe(before)
    expect(fx.emitted).toEqual([])
  })

  it('writes a change and treats an id-field edit as a rename', async () => {
    fx = openFixture('web-app')
    const res = await fx.service.write({
      ref: ref('category', 'kitchen'),
      patch: { slug: 'cookware' },
      unset: ['description']
    })
    expect(res).toMatchObject({
      ok: true,
      written: true,
      record: { ref: { recordId: 'cookware' } }
    })
    const items = JSON.parse(fx.read('data/categories.json'))
    expect(items[0]).toEqual({ slug: 'cookware', name: 'Kitchen' })
    expect(fx.emitted).toEqual([
      {
        changes: [
          {
            typeId: 'category',
            recordIds: [],
            kind: 'upsert',
            renames: [{ from: 'kitchen', to: 'cookware' }]
          }
        ],
        typesChanged: false
      }
    ])
  })

  it('creates a record with its id and refuses a duplicate', async () => {
    fx = openFixture('web-app')
    const res = await fx.service.write({
      ref: ref('category', 'tools'),
      patch: { name: 'Tools' },
      create: true
    })
    expect(res).toMatchObject({ ok: true, written: true })
    expect(JSON.parse(fx.read('data/categories.json'))[3]).toEqual({ name: 'Tools', slug: 'tools' })
    const dup = await fx.service.write({ ref: ref('category', 'tools'), patch: {}, create: true })
    expect(dup).toMatchObject({ ok: false, error: expect.stringMatching(/already exists/) })
  })

  it('lists duplicate and missing ids in the type diagnostics', async () => {
    fx = openFixture('web-app')
    fx.write(
      'data/categories.json',
      JSON.stringify([{ slug: 'a', name: 'A' }, { slug: 'a', name: 'A2' }, { name: 'no id' }])
    )
    const page = await fx.service.query({ typeId: 'category' }, 's1')
    expect(page.records).toEqual([])
    const category = (await fx.service.state()).types.find((t) => t.id === 'category')!
    expect(category.diagnostics).toEqual([
      'item 2 has no "slug", so it has no record id',
      '2 items share the id "a"; none of them is served'
    ])
  })

  it('maps an fs change in its folder to record changes', async () => {
    fx = openFixture('web-app')
    await fx.service.subscribe('category')
    const items = JSON.parse(fx.read('data/categories.json'))
    items[1].name = 'Garden & yard'
    items.pop()
    fx.write('data/categories.json', JSON.stringify(items))
    await fx.service.handleFsChanged([fx.dir('data')])
    expect(fx.emitted).toEqual([
      {
        changes: [
          { typeId: 'category', recordIds: ['garden'], kind: 'upsert' },
          { typeId: 'category', recordIds: ['garden-tools'], kind: 'delete' }
        ],
        typesChanged: false
      }
    ])
  })
})

describe('json-dir (product)', () => {
  it('queries, searches and gets records that validate against the bundled schema', async () => {
    fx = openFixture('web-app')
    const page = await fx.service.query({ typeId: 'product' }, 's1')
    expect(page.records.map((r) => r.ref.recordId)).toEqual([
      'chef-knife',
      'pruning-guide',
      'whetstone'
    ])
    expect(page.records.every((r) => !r.issues)).toBe(true)

    const tagged = await fx.service.query({ typeId: 'product', filter: { tags: 'knives' } }, 's1')
    expect(tagged.records.map((r) => r.ref.recordId)).toEqual(['chef-knife'])
    const searched = await fx.service.query({ typeId: 'product', search: 'pdf' }, 's1')
    expect(searched.records.map((r) => r.ref.recordId)).toEqual(['pruning-guide'])

    expect((await fx.service.get(ref('product', 'chef-knife')))?.title).toBe("Chef's knife")
  })

  it('rejects nested schema violations with dotted paths', async () => {
    fx = openFixture('web-app')
    const res = await fx.service.write({
      ref: ref('product', 'whetstone'),
      patch: { price: { amount: 1.5, currency: 'USD' }, supportEmail: 'not-an-email' }
    })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.issues?.map((i) => i.path).sort()).toEqual(['price.amount', 'supportEmail'])
  })

  it('writes the patch, not zod output, so defaults stay out of the file', async () => {
    fx = openFixture('web-app')
    const res = await fx.service.write({
      ref: ref('product', 'pruning-guide'),
      patch: { stock: 3 }
    })
    expect(res).toMatchObject({ ok: true, written: true })
    const saved = JSON.parse(fx.read('data/products/pruning-guide.json'))
    expect(saved.stock).toBe(3)
    expect(saved).not.toHaveProperty('featured')
    expect(fx.emitted[0].changes).toEqual([
      { typeId: 'product', recordIds: ['pruning-guide'], kind: 'upsert' }
    ])
  })

  it('skips a write that changes nothing', async () => {
    fx = openFixture('web-app')
    const before = fx.read('data/products/whetstone.json')
    const res = await fx.service.write({
      ref: ref('product', 'whetstone'),
      patch: { status: 'active' }
    })
    expect(res).toMatchObject({ ok: true, written: false })
    expect(fx.read('data/products/whetstone.json')).toBe(before)
  })

  it('creates a file per record and refuses ids that are not file names', async () => {
    fx = openFixture('web-app')
    const patch = {
      name: 'Honing rod',
      price: { amount: 2000, currency: 'GBP' },
      status: 'draft',
      categoryId: 'kitchen'
    }
    expect(
      await fx.service.write({ ref: ref('product', 'honing-rod'), patch, create: true })
    ).toMatchObject({ ok: true, written: true })
    expect(JSON.parse(fx.read('data/products/honing-rod.json'))).toEqual(patch)
    expect(
      await fx.service.write({ ref: ref('product', '../escape'), patch, create: true })
    ).toMatchObject({ ok: false })
  })

  it('pairs a file rename by content signature and reports adds and deletes', async () => {
    fx = openFixture('web-app')
    await fx.service.subscribe('product')
    fs.renameSync(fx.dir('data/products/whetstone.json'), fx.dir('data/products/hone.json'))
    fs.rmSync(fx.dir('data/products/chef-knife.json'))
    await fx.service.handleFsChanged([fx.dir('data/products')])
    expect(fx.emitted).toEqual([
      {
        changes: [
          {
            typeId: 'product',
            recordIds: [],
            kind: 'upsert',
            renames: [{ from: 'whetstone', to: 'hone' }]
          },
          { typeId: 'product', recordIds: ['chef-knife'], kind: 'delete' }
        ],
        typesChanged: false
      }
    ])
  })

  it('ignores changes in folders no type reads', async () => {
    fx = openFixture('web-app')
    await fx.service.subscribe('product')
    fx.write('schemas/unrelated.txt', 'x')
    fx.write('data/products/notes.txt', 'x')
    await fx.service.handleFsChanged([fx.dir('schemas'), fx.dir('src')])
    expect(fx.emitted).toEqual([])
  })

  it('watches a gitignored source directly while subscribed', async () => {
    let fire: (() => void) | null = null
    const stop = vi.fn()
    const watchDir = vi.fn((_dir: string, _recursive: boolean, onChange: () => void) => {
      fire = onChange
      return stop
    })
    fx = openFixture('web-app', {
      isIgnored: (abs) => abs.endsWith(path.join('data', 'products')),
      watchDir
    })
    const product = (await fx.service.state()).types.find((t) => t.id === 'product')!
    expect(product.diagnostics.join('\n')).toMatch(/data\/products is gitignored/)

    await fx.service.subscribe('product')
    expect(watchDir).toHaveBeenCalledWith(fx.dir('data/products'), false, expect.any(Function))
    fs.rmSync(fx.dir('data/products/whetstone.json'))
    // fs:changed never covers a gitignored folder; only the narrow watcher does.
    await fx.service.handleFsChanged([fx.dir('data/products')])
    expect(fx.emitted).toEqual([])
    fire!()
    await vi.waitFor(() => expect(fx.emitted).toHaveLength(1))
    expect(fx.emitted[0].changes).toEqual([
      { typeId: 'product', recordIds: ['whetstone'], kind: 'delete' }
    ])
    fx.service.unsubscribe('product')
    expect(stop).toHaveBeenCalled()
  })
})

describe('frontmatter (story-vault)', () => {
  it('uses basenames as ids under ** and keeps unquoted dates as strings', async () => {
    fx = openFixture('story-vault')
    const places = await fx.service.query({ typeId: 'place' }, 's1')
    // A natural file name is its id; the two `harbor.md` files clash, so each
    // is served by its folder (§7.2, WS3-24).
    expect(places.records.map((r) => r.ref.recordId)).toEqual([
      'The Silver Gate',
      'harrowgate',
      'north/harbor',
      'saltmarsh',
      'south/harbor',
      'the-reach'
    ])

    const flood = await fx.service.get(ref('event', 'the-flood'))
    expect(flood?.data).toMatchObject({ date: '1203-11-02', endDate: '1203-11-05' })
    expect(flood?.data.$body).toBe('The sea wall fails during the autumn tides.\n')
    expect(flood?.issues).toBeUndefined()
    expect(flood?.title).toBe('The flood')

    const events = await fx.service.query({ typeId: 'event' }, 's1')
    expect(events.records.every((r) => !r.issues)).toBe(true)
    expect((await fx.service.get(ref('event', 'first-map')))?.data.$body).toBe('')

    const allies = await fx.service.query(
      { typeId: 'character', filter: { allies: 'mira-vell' } },
      's1'
    )
    expect(allies.records.map((r) => r.title)).toEqual(['Tobin Ash'])
  })

  it('rejects a write the schema refuses', async () => {
    fx = openFixture('story-vault')
    const res = await fx.service.write({
      ref: ref('character', 'the-warden'),
      patch: { role: 'villain' }
    })
    expect(res).toMatchObject({ ok: false, issues: [{ path: 'role' }] })
  })

  it('skips a write that changes nothing', async () => {
    fx = openFixture('story-vault')
    const before = fx.read('story/characters/tobin-ash.md')
    const res = await fx.service.write({
      ref: ref('character', 'tobin-ash'),
      patch: { name: 'Tobin Ash' }
    })
    expect(res).toMatchObject({ ok: true, written: false })
    expect(fx.read('story/characters/tobin-ash.md')).toBe(before)
  })

  it('writes front matter with CORE_SCHEMA and keeps the body', async () => {
    fx = openFixture('story-vault')
    const res = await fx.service.write({ ref: ref('event', 'the-flood'), patch: { chapter: 5 } })
    expect(res).toMatchObject({ ok: true, written: true })
    expect(fx.read('story/events/the-flood.md')).toBe(
      [
        '---',
        'title: The flood',
        'date: 1203-11-02',
        'endDate: 1203-11-05',
        'place: saltmarsh',
        'participants:',
        '  - mira-vell',
        '  - tobin-ash',
        'chapter: 5',
        '---',
        'The sea wall fails during the autumn tides.',
        ''
      ].join('\n')
    )
  })

  it('writes a body-less record without a trailing blank line, and sets $body', async () => {
    fx = openFixture('story-vault')
    await fx.service.write({ ref: ref('event', 'first-map'), patch: { chapter: 2 } })
    expect(fx.read('story/events/first-map.md').endsWith('chapter: 2\n---\n')).toBe(true)
    await fx.service.write({ ref: ref('event', 'first-map'), patch: { $body: 'Ink still wet.\n' } })
    expect(fx.read('story/events/first-map.md').endsWith('---\nInk still wet.\n')).toBe(true)
    expect(
      await fx.service.write({ ref: ref('event', 'first-map'), patch: { $body: 3 } })
    ).toMatchObject({ ok: false })
  })

  it('creates a record in the glob folder', async () => {
    fx = openFixture('story-vault')
    const res = await fx.service.write({
      ref: ref('place', 'greymouth'),
      patch: { title: 'Greymouth', kind: 'city', $body: 'Fog.\n' },
      create: true
    })
    expect(res).toMatchObject({ ok: true, written: true })
    expect(fx.read('story/places/greymouth.md')).toBe(
      '---\ntitle: Greymouth\nkind: city\n---\nFog.\n'
    )
  })

  it('creates a record under a natural file name', async () => {
    fx = openFixture('story-vault')
    const res = await fx.service.write({
      ref: ref('character', 'Éowyn'),
      patch: { name: 'Éowyn', role: 'supporting' },
      create: true
    })
    expect(res).toMatchObject({ ok: true, record: { ref: { recordId: 'Éowyn' } } })
    expect(fx.read('story/characters/Éowyn.md')).toBe('---\nname: Éowyn\nrole: supporting\n---\n')
    expect((await fx.service.get(ref('place', 'The Silver Gate')))?.title).toBe('The Silver Gate')
  })

  it.each(['', ' gate', 'gate.', '.hidden', 'a/../b', 'a:b', 'what?', 'CON', 'x'.repeat(201)])(
    'refuses %j as a created file name',
    async (id) => {
      fx = openFixture('story-vault')
      const res = await fx.service.write({
        ref: ref('place', id),
        patch: { title: 'X', kind: 'city' },
        create: true
      })
      expect(res).toMatchObject({ ok: false })
    }
  )

  it('creates into a subfolder, and its id is the file name', async () => {
    fx = openFixture('story-vault')
    const res = await fx.service.write({
      ref: ref('place', 'coast/greymouth'),
      patch: { title: 'Greymouth', kind: 'city' },
      create: true
    })
    expect(res).toMatchObject({ ok: true, record: { ref: { recordId: 'greymouth' } } })
    expect(fx.read('story/places/coast/greymouth.md')).toBe(
      '---\ntitle: Greymouth\nkind: city\n---\n'
    )
    // A folder outside a non-recursive glob is refused.
    expect(
      await fx.service.write({
        ref: ref('character', 'minor/pell'),
        patch: { name: 'Pell', role: 'supporting' },
        create: true
      })
    ).toMatchObject({ ok: false, error: expect.stringMatching(/would fall outside/) })
  })

  it('refuses a create whose name another file in the type already has', async () => {
    fx = openFixture('story-vault')
    const patch = { title: 'X', kind: 'city' }
    // `saltmarsh` is a record id; `harbor` names two files but is no id.
    for (const id of ['north/saltmarsh', 'harbor', 'east/harbor']) {
      const res = await fx.service.write({ ref: ref('place', id), patch, create: true })
      expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/already the name of/) })
    }
    expect(fs.existsSync(fx.dir('story/places/north/saltmarsh.md'))).toBe(false)
    expect(fs.existsSync(fx.dir('story/places/east/harbor.md'))).toBe(false)
    for (const id of ['saltmarsh', 'coast/saltmarsh']) {
      expect(await fx.service.write({ ref: ref('place', id), patch, create: true })).toMatchObject({
        ok: false
      })
    }
  })

  it('serves files that share a basename by their folder, with a diagnostic', async () => {
    fx = openFixture('story-vault')
    expect((await fx.service.get(ref('place', 'north/harbor')))?.title).toBe('North Harbor')
    expect((await fx.service.get(ref('place', 'south/harbor')))?.title).toBe('South Harbor')
    expect(await fx.service.get(ref('place', 'harbor'))).toBeNull()
    const place = (await fx.service.state()).types.find((t) => t.id === 'place')!
    expect(place.diagnostics).toEqual([
      '"harbor" names 2 files, so each is served by its folder: "north/harbor", "south/harbor". ' +
        'A reference to "harbor" resolves only once the names differ.'
    ])

    // A file at the glob's base keeps its plain id next to a clashing subfolder file.
    fx.write('story/places/coast/harrowgate.md', '---\ntitle: Coast gate\nkind: city\n---\n')
    await fx.service.handleFsChanged([fx.dir('story/places/coast')])
    const ids = (await fx.service.query({ typeId: 'place' }, 's1')).records.map(
      (r) => r.ref.recordId
    )
    expect(ids).toEqual(expect.arrayContaining(['harrowgate', 'coast/harrowgate']))

    // A write to a folder-qualified record stays on its file.
    expect(
      await fx.service.write({ ref: ref('place', 'south/harbor'), patch: { population: 40 } })
    ).toMatchObject({ ok: true, written: true })
    expect(fx.read('story/places/south/harbor.md')).toMatch(/population: 40/)
  })

  it('gives a clashing record its plain id back once the other is renamed', async () => {
    fx = openFixture('story-vault')
    await fx.service.subscribe('place')
    fs.renameSync(
      fx.dir('story/places/south/harbor.md'),
      fx.dir('story/places/south/south-harbor.md')
    )
    await fx.service.handleFsChanged([fx.dir('story/places/south')])
    expect(fx.emitted).toEqual([
      {
        changes: [
          {
            typeId: 'place',
            recordIds: [],
            kind: 'upsert',
            renames: [
              { from: 'north/harbor', to: 'harbor' },
              { from: 'south/harbor', to: 'south-harbor' }
            ]
          }
        ],
        typesChanged: false
      }
    ])
  })

  it('maps a change in a subfolder of a ** glob', async () => {
    fx = openFixture('story-vault')
    await fx.service.subscribe('place')
    await fx.service.subscribe('character')
    fx.write('story/places/coast/saltmarsh.md', '---\ntitle: Saltmarsh\nkind: region\n---\n')
    await fx.service.handleFsChanged([fx.dir('story/places/coast')])
    expect(fx.emitted).toEqual([
      {
        changes: [{ typeId: 'place', recordIds: ['saltmarsh'], kind: 'upsert' }],
        typesChanged: false
      }
    ])
  })

  it('reloads the types when model.json changes, and not when it is only touched', async () => {
    fx = openFixture('story-vault')
    await fx.service.subscribe('place')
    await fx.service.handleFsChanged([fx.dir('.kleron')])
    expect(fx.emitted).toEqual([])

    const decl = JSON.parse(fx.read('.kleron/model.json'))
    decl.types.place.label = 'Location'
    fx.write('.kleron/model.json', JSON.stringify(decl))
    fx.write('story/places/the-reach.md', '---\ntitle: The Reach\nkind: wilderness\n---\n')
    await fx.service.handleFsChanged([fx.dir('.kleron'), fx.dir('story/places')])
    expect(fx.emitted).toEqual([
      {
        changes: [{ typeId: 'place', recordIds: ['the-reach'], kind: 'upsert' }],
        typesChanged: true
      }
    ])
    const state = await fx.service.state()
    expect(state.types.find((t) => t.id === 'place')?.label).toBe('Location')
  })

  it('reloads when a schema file changes', async () => {
    fx = openFixture('story-vault')
    await fx.service.state()
    const schema = JSON.parse(fx.read('schemas/place.schema.json'))
    schema.properties.kind.enum.push('island')
    fx.write('schemas/place.schema.json', JSON.stringify(schema))
    await fx.service.handleFsChanged([fx.dir('schemas')])
    expect(fx.emitted).toEqual([{ changes: [], typesChanged: true }])
  })
})
