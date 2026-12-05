import { describe, expect, it } from 'vitest'
import type { KanbanCard } from '@shared/kanban'
import { computeDescriptionDiff, findLinkedSubtaskCard } from '../trackerUi'

function makeCard(overrides: Partial<KanbanCard>): KanbanCard {
  return {
    taskId: '01CARD',
    title: 'Sample',
    status: 'todo',
    priority: 'none',
    labels: [],
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-01T00:00:00.000Z',
    order: 0,
    body: '',
    extra: {},
    ...overrides
  }
}

describe('findLinkedSubtaskCard', () => {
  const cards: KanbanCard[] = [
    makeCard({ taskId: '01A', workstream: 'WS50', workstreamId: 'WS50-12', ticketKey: 'PROJ-101' }),
    makeCard({ taskId: '01B', workstream: 'WS50', workstreamId: 'WS50-13' }),
    makeCard({ taskId: '01C', workstream: 'WS99', workstreamId: 'WS99-1', ticketKey: 'PROJ-101' })
  ]

  it('matches an existing card in the same workstream by ticketKey (case-insensitive)', () => {
    expect(findLinkedSubtaskCard(cards, 'WS50', { key: 'PROJ-101' })?.taskId).toBe('01A')
    expect(findLinkedSubtaskCard(cards, 'WS50', { key: ' proj-101 ' })?.taskId).toBe('01A')
  })

  it('does not match cards belonging to a different workstream', () => {
    expect(findLinkedSubtaskCard(cards, 'WS42', { key: 'PROJ-101' })).toBeUndefined()
  })

  it('returns undefined when no card has a matching ticketKey or key is blank', () => {
    expect(findLinkedSubtaskCard(cards, 'WS50', { key: 'PROJ-999' })).toBeUndefined()
    expect(findLinkedSubtaskCard(cards, 'WS50', { key: '   ' })).toBeUndefined()
  })
})

describe('computeDescriptionDiff', () => {
  it('returns empty array when descriptions are identical (ignoring CRLF)', () => {
    expect(computeDescriptionDiff('line 1\r\nline 2', 'line 1\nline 2')).toEqual([])
  })

  it('computes context, removed, and added lines', () => {
    const diff = computeDescriptionDiff('Keep\nOld line\nTail', 'Keep\nNew line\nExtra\nTail')
    expect(diff).toEqual([
      { kind: 'context', text: 'Keep' },
      { kind: 'removed', text: 'Old line' },
      { kind: 'added', text: 'New line' },
      { kind: 'added', text: 'Extra' },
      { kind: 'context', text: 'Tail' }
    ])
  })

  it('collapses base64 image data URIs so drift diffs stay concise', () => {
    const diff = computeDescriptionDiff(
      'Intro\n![a](data:image/png;base64,AAAA1111)',
      'Intro\n![b](data:image/png;base64,BBBB2222)'
    )
    expect(diff).toEqual([
      { kind: 'context', text: 'Intro' },
      { kind: 'removed', text: '![a](data:image/…)' },
      { kind: 'added', text: '![b](data:image/…)' }
    ])
  })
})
