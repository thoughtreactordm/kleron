import { describe, expect, it } from 'vitest'
import {
  extractCompletedAcceptanceCriteria,
  formatWorkstreamStatusSummary,
  type SummaryCardInput,
  type SummaryColumnInput,
  type SummaryWorkstreamInput
} from '../kanbanSummary'

const DEFAULT_COLUMNS: SummaryColumnInput[] = [
  { id: 'backlog', title: 'Backlog', order: 0 },
  { id: 'todo', title: 'To Do', order: 1 },
  { id: 'in-progress', title: 'In Progress', order: 2 },
  { id: 'in-review', title: 'In Review', order: 3 },
  { id: 'done', title: 'Done', order: 4 }
]

function makeWorkstream(overrides: Partial<SummaryWorkstreamInput> = {}): SummaryWorkstreamInput {
  return {
    tag: 'WS50',
    name: 'Billing Export Pagination',
    ...overrides
  }
}

function makeCard(overrides: Partial<SummaryCardInput> = {}): SummaryCardInput {
  return {
    taskId: '01TEST00000000000000000001',
    workstreamId: 'WS50-1',
    title: 'Add cursor pagination',
    status: 'todo',
    body: '',
    order: 0,
    created: '2026-12-05T10:00:00.000Z',
    ...overrides
  }
}

describe('extractCompletedAcceptanceCriteria', () => {
  it('extracts checked items under Acceptance criteria and ignores unchecked or other sections', () => {
    const body = [
      '## Business case',
      '- [x] Not an AC item',
      '',
      '## Acceptance criteria',
      '- [x] Cursor pagination works for >10k rows',
      '- [ ] Export CSV streams without timeout',
      '* [X] Supports uppercase X checkbox',
      '',
      '## Notes',
      '- [x] Checked note should be ignored'
    ].join('\n')

    expect(extractCompletedAcceptanceCriteria(body)).toEqual([
      'Cursor pagination works for >10k rows',
      'Supports uppercase X checkbox'
    ])
  })

  it('returns empty array when no Acceptance criteria section exists', () => {
    expect(extractCompletedAcceptanceCriteria('Just plain notes.')).toEqual([])
    expect(extractCompletedAcceptanceCriteria(undefined)).toEqual([])
  })
})

describe('formatWorkstreamStatusSummary', () => {
  it('groups cards by Wave (stable order) and within each wave by canonical Status order', () => {
    const cards: SummaryCardInput[] = [
      makeCard({
        taskId: '1',
        workstreamId: 'WS50-1',
        title: 'API cursor endpoint',
        status: 'done',
        wave: 'Wave 1',
        repo: 'api',
        prUrl: 'https://github.com/acme/api/pull/412',
        order: 0
      }),
      makeCard({
        taskId: '2',
        workstreamId: 'WS50-2',
        title: 'Add DB index',
        status: 'in-review',
        wave: 'Wave 1',
        repo: 'api',
        prUrl: 'https://gitlab.com/acme/api/-/merge_requests/88',
        order: 1
      }),
      makeCard({
        taskId: '3',
        workstreamId: 'WS50-3',
        title: 'UI pager controls',
        status: 'in-progress',
        wave: 'Wave 2',
        repo: 'web',
        ticketKey: 'PROJ-125',
        order: 0
      }),
      makeCard({
        taskId: '4',
        workstreamId: 'WS50-4',
        title: 'Follow-up docs',
        status: 'backlog',
        order: 0
      })
    ]

    const md = formatWorkstreamStatusSummary({
      workstream: makeWorkstream({
        ticketKey: 'PROJ-123',
        ticket: {
          provider: 'jira',
          key: 'PROJ-123',
          url: 'https://acme.atlassian.net/browse/PROJ-123'
        }
      }),
      ticket: {
        key: 'PROJ-123',
        url: 'https://acme.atlassian.net/browse/PROJ-123',
        statusName: 'In Progress'
      },
      cards,
      columns: DEFAULT_COLUMNS,
      isMultiRepo: true
    })

    expect(md).toContain(
      '## [PROJ-123](https://acme.atlassian.net/browse/PROJ-123) — Billing Export Pagination (WS50)'
    )
    expect(md).toContain('**Progress:** 1/4 done · Ticket: In Progress')

    // Wave order: Wave 1 -> Wave 2 -> Unassigned wave
    const wave1Idx = md.indexOf('### Wave 1')
    const wave2Idx = md.indexOf('### Wave 2')
    const unassignedIdx = md.indexOf('### Unassigned wave')
    expect(wave1Idx).toBeGreaterThan(-1)
    expect(wave2Idx).toBeGreaterThan(wave1Idx)
    expect(unassignedIdx).toBeGreaterThan(wave2Idx)

    // Within Wave 1: Done before In Review
    const doneIdx = md.indexOf('#### Done', wave1Idx)
    const reviewIdx = md.indexOf('#### In Review', wave1Idx)
    expect(doneIdx).toBeGreaterThan(wave1Idx)
    expect(reviewIdx).toBeGreaterThan(doneIdx)

    // Bullet details: checkbox, id, ticketKey, repo, clickable PR links
    expect(md).toContain(
      '- [x] **WS50-1** API cursor endpoint · `api` · [#412](https://github.com/acme/api/pull/412)'
    )
    expect(md).toContain(
      '- [ ] **WS50-2** Add DB index · `api` · [!88](https://gitlab.com/acme/api/-/merge_requests/88)'
    )
    expect(md).toContain('- [ ] **WS50-3** (PROJ-125) UI pager controls · `web`')
    expect(md).toContain('- [ ] **WS50-4** Follow-up docs')
  })

  it('uses an ungrouped status fallback when no card has wave set', () => {
    const cards: SummaryCardInput[] = [
      makeCard({ taskId: '1', workstreamId: 'WS50-1', title: 'First', status: 'todo' }),
      makeCard({ taskId: '2', workstreamId: 'WS50-2', title: 'Second', status: 'done' })
    ]

    const md = formatWorkstreamStatusSummary({
      workstream: makeWorkstream(),
      cards,
      columns: DEFAULT_COLUMNS
    })

    expect(md).not.toContain('Unassigned wave')
    expect(md).toContain('### Done')
    expect(md).toContain('### To Do')
    expect(md.indexOf('### Done')).toBeLessThan(md.indexOf('### To Do'))
    expect(md).toContain('**Progress:** 1/2 done')
  })

  it('omits repo tags when isMultiRepo is false', () => {
    const md = formatWorkstreamStatusSummary({
      workstream: makeWorkstream(),
      cards: [makeCard({ repo: 'api', status: 'done' })],
      columns: DEFAULT_COLUMNS,
      isMultiRepo: false
    })

    expect(md).not.toContain('`api`')
  })

  it('extracts completed acceptance criteria only from Done and In Review cards', () => {
    const cards: SummaryCardInput[] = [
      makeCard({
        taskId: '1',
        workstreamId: 'WS50-1',
        title: 'Done card',
        status: 'done',
        order: 0,
        body: '## Acceptance criteria\n- [x] Shipped criterion\n- [ ] Unchecked item'
      }),
      makeCard({
        taskId: '2',
        workstreamId: 'WS50-2',
        title: 'In review card',
        status: 'in-review',
        order: 1,
        body: '## Acceptance criteria\n- [x] Ready for review criterion'
      }),
      makeCard({
        taskId: '3',
        workstreamId: 'WS50-3',
        title: 'In progress card',
        status: 'in-progress',
        order: 2,
        body: '## Acceptance criteria\n- [x] Should not appear yet'
      })
    ]

    const md = formatWorkstreamStatusSummary({
      workstream: makeWorkstream(),
      cards,
      columns: DEFAULT_COLUMNS
    })

    expect(md).toContain('### Completed acceptance criteria')
    expect(md).toContain('- [x] Shipped criterion (WS50-1)')
    expect(md).toContain('- [x] Ready for review criterion (WS50-2)')
    expect(md).not.toContain('Unchecked item')
    expect(md).not.toContain('Should not appear yet')
  })

  it('handles an empty workstream cleanly', () => {
    const md = formatWorkstreamStatusSummary({
      workstream: makeWorkstream(),
      cards: [],
      columns: DEFAULT_COLUMNS
    })

    expect(md).toContain('## Billing Export Pagination (WS50)')
    expect(md).toContain('**Progress:** 0/0 done')
    expect(md).toContain('_No cards in this workstream yet._')
  })
})
