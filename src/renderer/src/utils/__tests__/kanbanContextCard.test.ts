import { describe, expect, it } from 'vitest'
import type { KanbanCard } from '@shared/kanban'
import {
  buildKanbanContextCard,
  kanbanBodyExcerpt,
  kanbanContextCardToPart
} from '../kanbanContextCard'

function sampleCard(partial: Partial<KanbanCard> = {}): KanbanCard {
  return {
    taskId: '01TESTCARD0000000000000000',
    title: 'Pinning suffices as a prompt',
    status: 'in-progress',
    priority: 'medium',
    labels: ['chat', 'context-cards'],
    workstream: 'WS10',
    workstreamId: 'WS10-5',
    created: '2026-06-16T00:00:00.000Z',
    updated: '2026-06-16T00:00:00.000Z',
    order: 0,
    body: 'Hybrid: silent default + editable hint chip.\n\nMore detail here.',
    extra: {},
    ...partial
  }
}

describe('kanbanContextCard', () => {
  it('buildKanbanContextCard stores structured metadata for transcript previews', () => {
    const ctx = buildKanbanContextCard(sampleCard(), 'In Progress')
    expect(ctx.type).toBe('kanban-card')
    expect(ctx.title).toContain('Pinning')
    expect(ctx.source.metadata).toMatchObject({
      taskId: '01TESTCARD0000000000000000',
      status: 'in-progress',
      statusTitle: 'In Progress',
      priority: 'medium',
      labels: ['chat', 'context-cards'],
      workstreamId: 'WS10-5'
    })
    expect(typeof ctx.source.metadata.bodyExcerpt).toBe('string')
  })

  it('kanbanContextCardToPart maps a pinned card into a transcript part', () => {
    const ctx = buildKanbanContextCard(sampleCard(), 'In Progress')
    const part = kanbanContextCardToPart(ctx)
    expect(part).toEqual({
      type: 'kanban-card',
      taskId: '01TESTCARD0000000000000000',
      title: 'Pinning suffices as a prompt',
      status: 'In Progress',
      priority: 'medium',
      labels: ['chat', 'context-cards'],
      workstreamId: 'WS10-5',
      bodyExcerpt: expect.stringContaining('Hybrid')
    })
  })

  it('kanbanContextCardToPart returns null for non-kanban cards', () => {
    expect(
      kanbanContextCardToPart({
        id: 'f1',
        type: 'file',
        title: 'a.ts',
        summary: '',
        content: '',
        source: { panelId: 'files', metadata: {} },
        pinned: true,
        createdAt: 0
      })
    ).toBeNull()
  })

  it('kanbanBodyExcerpt collapses whitespace and truncates', () => {
    expect(kanbanBodyExcerpt('  hello\n\nworld  ')).toBe('hello world')
    expect(kanbanBodyExcerpt('x'.repeat(200), 20)).toBe(`${'x'.repeat(19)}…`)
  })
})
