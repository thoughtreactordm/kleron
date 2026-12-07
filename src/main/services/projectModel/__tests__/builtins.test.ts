// The read-only built-in types kleron.card and kleron.doc (WS3-25,
// spec-widget-sdk-inspectors §7.6 Q4) through ProjectModelService: listed in
// the state with or without a model.json, read like any type, refused for
// writes, and refreshed from the board's and wiki's change events.

import fs from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import type { KanbanCard } from '../../../../shared/kanban'
import { BODY_FIELD, type RecordRef } from '../../../../shared/projectModel'
import type { WikiDoc } from '../../../../shared/wiki'
import type { BuiltinReaders } from '../builtins'
import { openFixture, type Fixture } from './harness'

let fx: Fixture
afterEach(() => fx?.cleanup())

const ref = (typeId: string, recordId: string): RecordRef => ({ typeId, recordId, spaceId: 's1' })

function card(taskId: string, over: Partial<KanbanCard> = {}): KanbanCard {
  return {
    taskId,
    title: `Card ${taskId}`,
    status: 'todo',
    priority: 'medium',
    labels: [],
    created: '2026-12-01T10:00:00.000Z',
    updated: '2026-12-02T10:00:00.000Z',
    order: 1,
    body: `Body of ${taskId}`,
    extra: {},
    ...over
  }
}

function doc(name: string, over: Partial<WikiDoc> = {}): WikiDoc {
  return {
    name,
    title: `Doc ${name}`,
    body: `# ${name}`,
    created: '2026-11-01T10:00:00.000Z',
    updated: '2026-11-02T10:00:00.000Z',
    extra: {},
    ...over
  }
}

function readers(cards: KanbanCard[], docs: WikiDoc[]): BuiltinReaders {
  return { cards: () => cards, docs: () => docs }
}

describe('built-in types', () => {
  it('lists kleron.card and kleron.doc after the declared types, read-only', async () => {
    fx = openFixture('web-app', { builtins: readers([], []) })
    const state = await fx.service.state()
    expect(state.types.map((t) => t.id)).toEqual([
      'category',
      'product',
      'order',
      'kleron.card',
      'kleron.doc'
    ])
    const cardType = state.types.find((t) => t.id === 'kleron.card')!
    expect(cardType).toMatchObject({
      label: 'Kanban cards',
      source: { kind: 'builtin', of: 'kanban' },
      writable: false,
      titleField: 'title',
      relations: { dependsOn: 'kleron.card' }
    })
    expect(cardType.readOnlyReason).toContain('kleron_kanban_*')
    const docType = state.types.find((t) => t.id === 'kleron.doc')!
    expect(docType.writable).toBe(false)
    expect(docType.readOnlyReason).toContain('kleron_wiki_*')
  })

  it('loads without a model.json, which stays undeclared', async () => {
    fx = openFixture('web-app', { builtins: readers([card('A')], []) })
    fs.rmSync(path.join(fx.root, '.kleron/model.json'))
    const state = await fx.service.state()
    expect(state.declared).toBe(false)
    expect(state.types.map((t) => t.id)).toEqual(['kleron.card', 'kleron.doc'])
    const page = await fx.service.query({ typeId: 'kleron.card' }, 's1')
    expect(page.records.map((r) => r.ref.recordId)).toEqual(['A'])
  })

  it('reads cards with their front matter and body, and queries them like any type', async () => {
    const cards = [
      card('A', { title: 'Fix the parser', dependsOn: ['B'], extra: { estimate: 3 } }),
      card('B', { title: 'Ship it', status: 'done', workstream: 'WS3', workstreamId: 'WS3-25' })
    ]
    fx = openFixture('web-app', { builtins: readers(cards, []) })
    const a = await fx.service.get(ref('kleron.card', 'A'))
    expect(a).toMatchObject({
      ref: { typeId: 'kleron.card', recordId: 'A', spaceId: 's1' },
      title: 'Fix the parser',
      data: { title: 'Fix the parser', status: 'todo', dependsOn: ['B'], estimate: 3 }
    })
    expect(a!.data[BODY_FIELD]).toBe('Body of A')
    expect(a!.data).not.toHaveProperty('workstream') // unset fields stay out
    expect(a!.issues).toBeUndefined()

    const done = await fx.service.query({ typeId: 'kleron.card', filter: { status: 'done' } }, 's1')
    expect(done.records.map((r) => r.title)).toEqual(['Ship it'])
    const found = await fx.service.query({ typeId: 'kleron.card', search: 'parser' }, 's1')
    expect(found.records.map((r) => r.ref.recordId)).toEqual(['A'])
  })

  it('reads docs by their vault-relative name', async () => {
    const docs = [doc('architecture'), doc('notes/setup', { extra: { tags: ['dev'] } })]
    fx = openFixture('web-app', { builtins: readers([], docs) })
    const setup = await fx.service.get(ref('kleron.doc', 'notes/setup'))
    expect(setup).toMatchObject({
      title: 'Doc notes/setup',
      data: { tags: ['dev'], created: '2026-11-01T10:00:00.000Z', [BODY_FIELD]: '# notes/setup' }
    })
    expect(await fx.service.get(ref('kleron.doc', 'nope'))).toBeNull()
  })

  it('refuses writes and names the tools that own them', async () => {
    fx = openFixture('web-app', { builtins: readers([card('A')], [doc('x')]) })
    const cardWrite = await fx.service.write({
      ref: ref('kleron.card', 'A'),
      patch: { title: 'B' }
    })
    expect(cardWrite).toMatchObject({ ok: false })
    expect(!cardWrite.ok && cardWrite.error).toMatch(
      /"Kanban cards" is read-only: .*kleron_kanban_\*/
    )
    const docCreate = await fx.service.write({
      ref: ref('kleron.doc', 'y'),
      patch: { title: 'Y' },
      create: true
    })
    expect(!docCreate.ok && docCreate.error).toMatch(/kleron_wiki_\*/)
  })

  it('turns a board change into a record diff once the type was read', async () => {
    const cards = [card('A'), card('B')]
    fx = openFixture('web-app', { builtins: readers(cards, [doc('x')]) })

    // Nothing read yet: nothing to diff, nothing emitted.
    await fx.service.handleBuiltinChanged('kanban')
    expect(fx.emitted).toEqual([])

    await fx.service.subscribe('kleron.card')
    cards[0] = card('A', { title: 'Renamed' })
    cards.splice(1, 1)
    cards.push(card('C'))
    await fx.service.handleBuiltinChanged('kanban')
    expect(fx.emitted).toEqual([
      {
        changes: [
          { typeId: 'kleron.card', recordIds: ['C', 'A'], kind: 'upsert' },
          { typeId: 'kleron.card', recordIds: ['B'], kind: 'delete' }
        ],
        typesChanged: false
      }
    ])
    expect((await fx.service.get(ref('kleron.card', 'A')))!.title).toBe('Renamed')

    // A wiki change leaves the cards alone.
    fx.emitted.length = 0
    await fx.service.handleBuiltinChanged('wiki')
    expect(fx.emitted).toEqual([])
  })

  it('has no built-in types without readers', async () => {
    fx = openFixture('web-app')
    const state = await fx.service.state()
    expect(state.types.some((t) => t.id.startsWith('kleron.'))).toBe(false)
  })
})
