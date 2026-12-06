import { describe, expect, it } from 'vitest'
import {
  buildWorkstreamRefinementPrompt,
  type RefinementCardInput,
  type RefinementWorkstreamInput
} from '../kanbanRefinement'
import type { NormalizedTicket } from '../trackers'

function makeWorkstream(
  overrides: Partial<RefinementWorkstreamInput> = {}
): RefinementWorkstreamInput {
  return {
    tag: 'WS50',
    name: 'Kanban v2 Phase 2',
    description: 'Pull-only tracker intake and daily leverage workflows.',
    ...overrides
  }
}

function makeTicket(overrides: Partial<NormalizedTicket> = {}): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Add pagination to billing export',
    description: 'Users hit timeouts exporting >10k rows.\n\nAdd cursor pagination.',
    statusName: 'In Progress',
    statusCategory: 'in-progress',
    labels: ['billing', 'backend'],
    assignee: 'Ada Lovelace',
    subtasks: [
      {
        key: 'PROJ-124',
        title: 'Add cursor param to API',
        statusCategory: 'done',
        url: 'https://acme.atlassian.net/browse/PROJ-124'
      },
      {
        key: 'PROJ-125',
        title: 'Wire pagination controls in UI',
        statusCategory: 'todo'
      }
    ],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:05:00.000Z',
    ...overrides
  }
}

function makeCard(overrides: Partial<RefinementCardInput> = {}): RefinementCardInput {
  return {
    taskId: '01TEST00000000000000000001',
    workstreamId: 'WS50-1',
    title: 'Add cursor param to API',
    status: 'done',
    labels: ['backend'],
    ...overrides
  }
}

describe('buildWorkstreamRefinementPrompt', () => {
  it('assembles a complete prompt with a bound external ticket snapshot', () => {
    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream({
        ticketKey: 'PROJ-123',
        spec: 'spec-kanban-v2',
        ticket: {
          provider: 'jira',
          key: 'PROJ-123',
          url: 'https://acme.atlassian.net/browse/PROJ-123'
        }
      }),
      ticket: makeTicket(),
      cards: []
    })

    expect(prompt).toContain('## Workstream')
    expect(prompt).toContain('Kanban v2 Phase 2')
    expect(prompt).toContain('WS50')
    expect(prompt).toContain('[PROJ-123](https://acme.atlassian.net/browse/PROJ-123)')
    expect(prompt).toContain('[[spec-kanban-v2]]')

    expect(prompt).toContain('## External ticket snapshot')
    expect(prompt).toContain('Add pagination to billing export')
    expect(prompt).toContain('In Progress (in-progress)')
    expect(prompt).toContain('Ada Lovelace')
    expect(prompt).toContain('billing, backend')
    expect(prompt).toContain('Users hit timeouts exporting >10k rows.')
    expect(prompt).toContain('### External sub-tasks')
    expect(prompt).toContain(
      '- [x] [PROJ-124](https://acme.atlassian.net/browse/PROJ-124) — Add cursor param to API (done)'
    )
    expect(prompt).toContain('- [ ] PROJ-125 — Wire pagination controls in UI (todo)')

    // Conversational guardrails (V16)
    expect(prompt).toContain('business case')
    expect(prompt).toContain('acceptance criteria')
    expect(prompt).toContain('Never write before confirmation')
    expect(prompt).toContain('kleron_kanban_create_card')
    expect(prompt).toContain('workstream: "WS50"')
  })

  it('assembles a prompt for a manual workstream without a bound ticket', () => {
    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream({
        description: 'Improve keyboard navigation across panels.'
      }),
      ticket: null,
      cards: []
    })

    expect(prompt).not.toContain('## External ticket snapshot')
    expect(prompt).toContain('## Workstream description')
    expect(prompt).toContain('Improve keyboard navigation across panels.')
    expect(prompt).toContain('## Existing local cards')
    expect(prompt).toContain('_None yet._')
  })

  it('falls back cleanly when a manual workstream has no description', () => {
    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream({ description: '' }),
      cards: []
    })

    expect(prompt).toContain('No description provided yet')
  })

  it('lists existing local cards with metadata and resolves dependsOn IDs to workstreamIds', () => {
    const card1 = makeCard({
      taskId: '01CARD1',
      workstreamId: 'WS50-1',
      title: 'Backend API',
      status: 'done',
      wave: 'Wave 1',
      repo: 'api',
      ticketKey: 'PROJ-124',
      labels: ['api']
    })
    const card2 = makeCard({
      taskId: '01CARD2',
      workstreamId: 'WS50-2',
      title: 'Frontend table',
      status: 'todo',
      wave: 'Wave 2',
      repo: 'web',
      dependsOn: ['01CARD1', '01EXTERNAL'],
      labels: ['ui']
    })

    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream(),
      cards: [card1, card2]
    })

    expect(prompt).toContain(
      '- **WS50-1** Backend API (status: done · wave: Wave 1 · repo: api · ticket: PROJ-124 · labels: api)'
    )
    expect(prompt).toContain(
      '- **WS50-2** Frontend table (status: todo · wave: Wave 2 · repo: web · dependsOn: WS50-1, 01EXTERNAL · labels: ui)'
    )
  })

  it('includes workspace repositories section when multi-repo folder names are supplied', () => {
    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream(),
      cards: [],
      repos: ['kleron-app', 'kleron-docs']
    })

    expect(prompt).toContain('## Workspace repositories')
    expect(prompt).toContain('- `kleron-app`')
    expect(prompt).toContain('- `kleron-docs`')
  })

  it('omits workspace repositories section when repos list is empty or omitted', () => {
    const prompt = buildWorkstreamRefinementPrompt({
      workstream: makeWorkstream(),
      cards: [],
      repos: []
    })

    expect(prompt).not.toContain('## Workspace repositories')
  })
})
