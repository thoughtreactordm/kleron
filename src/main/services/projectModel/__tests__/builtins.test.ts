// The read-only built-in types kleron.card and kleron.doc through
// ProjectModelService: listed in the state, queried with filter and search,
// and refreshed from the board's and wiki's change events.

import { describe, expect, it } from 'vitest'
import type { KanbanCard } from '../../../../shared/kanban'
import { BODY_FIELD, type ModelChange, type RecordRef } from '../../../../shared/projectModel'
import type { WikiDoc } from '../../../../shared/wiki'
import type { BuiltinReaders } from '../builtins'
import { ProjectModelService } from '../ProjectModelService'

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

function open(builtins: BuiltinReaders): {
  service: ProjectModelService
  emitted: { changes: ModelChange[] }[]
} {
  const emitted: { changes: ModelChange[] }[] = []
  const service = new ProjectModelService('/project', { builtins, emit: (e) => emitted.push(e) })
  return { service, emitted }
}

describe('built-in types', () => {
  it('lists kleron.card and kleron.doc', async () => {
    const { service } = open(readers([], []))
    const state = await service.state()
    expect(state.types.map((t) => t.id)).toEqual(['kleron.card', 'kleron.doc'])
    expect(state.types[0]).toMatchObject({
      label: 'Kanban cards',
      titleField: 'title',
      relations: { dependsOn: 'kleron.card' }
    })
    expect(state.types[1].label).toBe('Wiki docs')
  })

  it('reads cards with their front matter and body, and queries them', async () => {
    const cards = [
      card('A', { title: 'Fix the parser', dependsOn: ['B'], extra: { estimate: 3 } }),
      card('B', { title: 'Ship it', status: 'done', workstream: 'WS3', workstreamId: 'WS3-25' })
    ]
    const { service } = open(readers(cards, []))
    const a = await service.get(ref('kleron.card', 'A'))
    expect(a).toMatchObject({
      ref: { typeId: 'kleron.card', recordId: 'A', spaceId: 's1' },
      title: 'Fix the parser',
      data: { title: 'Fix the parser', status: 'todo', dependsOn: ['B'], estimate: 3 }
    })
    expect(a!.data[BODY_FIELD]).toBe('Body of A')
    expect(a!.data).not.toHaveProperty('workstream') // unset fields stay out

    const done = await service.query({ typeId: 'kleron.card', filter: { status: 'done' } }, 's1')
    expect(done.records.map((r) => r.title)).toEqual(['Ship it'])
    const found = await service.query({ typeId: 'kleron.card', search: 'parser' }, 's1')
    expect(found.records.map((r) => r.ref.recordId)).toEqual(['A'])
  })

  it('pages with a cursor', async () => {
    const cards = ['A', 'B', 'C'].map((id) => card(id))
    const { service } = open(readers(cards, []))
    const first = await service.query(
      { typeId: 'kleron.card', sort: [{ field: '$id', dir: 'desc' }], limit: 2 },
      's1'
    )
    expect(first.records.map((r) => r.ref.recordId)).toEqual(['C', 'B'])
    expect(first.total).toBe(3)
    const next = await service.query(
      { typeId: 'kleron.card', sort: [{ field: '$id', dir: 'desc' }], cursor: first.nextCursor! },
      's1'
    )
    expect(next.records.map((r) => r.ref.recordId)).toEqual(['A'])
    expect(next.nextCursor).toBeNull()
  })

  it('reads docs by their vault-relative name', async () => {
    const docs = [doc('architecture'), doc('notes/setup', { extra: { tags: ['dev'] } })]
    const { service } = open(readers([], docs))
    const setup = await service.get(ref('kleron.doc', 'notes/setup'))
    expect(setup).toMatchObject({
      title: 'Doc notes/setup',
      data: { tags: ['dev'], created: '2026-11-01T10:00:00.000Z', [BODY_FIELD]: '# notes/setup' }
    })
    expect(await service.get(ref('kleron.doc', 'nope'))).toBeNull()
  })

  it('refuses a type that is not built in', async () => {
    const { service } = open(readers([], []))
    await expect(service.query({ typeId: 'product' }, 's1')).rejects.toThrow(/kleron\.card/)
  })

  it('turns a board change into a record diff once the type was read', async () => {
    const cards = [card('A'), card('B')]
    const { service, emitted } = open(readers(cards, [doc('x')]))

    // Nothing read yet: nothing to diff, nothing emitted.
    await service.handleBuiltinChanged('kanban')
    expect(emitted).toEqual([])

    await service.query({ typeId: 'kleron.card' }, 's1')
    cards[0] = card('A', { title: 'Renamed' })
    cards.splice(1, 1)
    cards.push(card('C'))
    await service.handleBuiltinChanged('kanban')
    expect(emitted).toEqual([
      {
        changes: [
          { typeId: 'kleron.card', recordIds: ['C', 'A'], kind: 'upsert' },
          { typeId: 'kleron.card', recordIds: ['B'], kind: 'delete' }
        ]
      }
    ])
    expect((await service.get(ref('kleron.card', 'A')))!.title).toBe('Renamed')

    // A wiki change leaves the cards alone.
    emitted.length = 0
    await service.handleBuiltinChanged('wiki')
    expect(emitted).toEqual([])
  })
})
