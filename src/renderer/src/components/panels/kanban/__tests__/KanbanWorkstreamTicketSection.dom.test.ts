import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { DEFAULT_WORKSTREAM_CONFIG, type KanbanCard, type Workstream } from '@shared/kanban'
import type { NormalizedTicket, TicketSnapshotView } from '@shared/trackers'
import KanbanWorkstreamTicketSection from '@renderer/components/panels/kanban/KanbanWorkstreamTicketSection.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

function makeTicket(): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'External Story',
    description: 'Acceptance criteria here.',
    statusName: 'In Progress',
    statusCategory: 'in-progress',
    labels: ['frontend'],
    assignee: 'Alex',
    subtasks: [
      { key: 'PROJ-124', title: 'Already promoted subtask', statusCategory: 'done' },
      { key: 'PROJ-125', title: 'Unpromoted subtask', statusCategory: 'todo' }
    ],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:00:00.000Z'
  }
}

function makeCard(overrides: Partial<KanbanCard>): KanbanCard {
  return {
    taskId: '01EXISTING',
    title: 'Already promoted subtask',
    status: 'todo',
    priority: 'none',
    labels: [],
    workstream: 'WS50',
    workstreamId: 'WS50-12',
    ticketKey: 'PROJ-124',
    created: '2026-12-05T10:00:00.000Z',
    updated: '2026-12-05T10:00:00.000Z',
    order: 0,
    body: '',
    extra: {},
    ...overrides
  }
}

describe('KanbanWorkstreamTicketSection', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    const createdCard = makeCard({
      taskId: '01NEW',
      title: 'Unpromoted subtask',
      workstreamId: 'WS50-13',
      ticketKey: 'PROJ-125'
    })
    api = stubWindowApi({
      kanbanCreateCard: vi.fn(async () => createdCard),
      kanbanGetBoard: vi.fn(async () => ({
        board: { version: 1, columns: [{ id: 'todo', title: 'To Do', order: 0 }] },
        cards: [makeCard({}), createdCard],
        checks: { status: 'missing' }
      })),
      trackerRefreshWorkstream: vi.fn(async () => ({
        snapshot: {} as TicketSnapshotView,
        refreshed: false,
        hasDrift: false
      }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('shows linked chip for already-promoted subtasks and promotes unpromoted subtasks with 1 click', async () => {
    const ws: Workstream = {
      tag: 'WS50',
      name: 'Trackers',
      order: 0,
      cardCounter: 12,
      ticketKey: 'PROJ-123',
      ticket: {
        provider: 'jira',
        key: 'PROJ-123',
        url: 'https://acme.atlassian.net/browse/PROJ-123',
        hasDrift: true
      }
    }

    const ticket = makeTicket()
    const snapshotView: TicketSnapshotView = {
      workstreamTag: 'WS50',
      provider: 'jira',
      ticketKey: 'PROJ-123',
      url: ticket.url,
      current: ticket,
      baseline: ticket,
      fetchedAt: Date.now(),
      reviewedAt: Date.now(),
      drift: { hasDrift: false, changes: {} }
    }
    ;(api.trackerRefreshWorkstream as ReturnType<typeof vi.fn>).mockResolvedValue({
      snapshot: snapshotView,
      refreshed: false,
      hasDrift: false
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const kanban = useKanbanStore()
    kanban.workstreamSnapshot = {
      version: 1,
      projectOverrideActive: false,
      workstreams: [ws],
      config: { ...DEFAULT_WORKSTREAM_CONFIG }
    }
    kanban.snapshot = {
      board: { version: 1, columns: [{ id: 'todo', title: 'To Do', order: 0 }] },
      cards: [makeCard({})],
      checks: { status: 'missing' }
    }
    kanban.setTicketSnapshot('WS50', snapshotView)

    const mounted = mountInApp(KanbanWorkstreamTicketSection, {
      pinia,
      props: { workstream: ws }
    })
    wrapper = mounted.wrapper
    await settle()

    // Drift pill is visible when workstream.ticket.hasDrift is true
    expect(document.querySelector('[data-testid="ticket-drift-pill"]')).not.toBeNull()

    // PROJ-124 is already linked -> renders WS50-12 chip, not + Card
    const linkedRow = document.querySelector('[data-subtask-key="PROJ-124"]')!
    expect(linkedRow.querySelector('[data-testid="subtask-linked-chip"]')?.textContent).toContain(
      'WS50-12'
    )
    expect(linkedRow.querySelector('[data-testid="subtask-promote-btn"]')).toBeNull()

    // PROJ-125 is unpromoted -> renders + Card button and creates card on click
    const unpromotedRow = document.querySelector('[data-subtask-key="PROJ-125"]')!
    const promoteBtn = unpromotedRow.querySelector<HTMLButtonElement>(
      '[data-testid="subtask-promote-btn"]'
    )
    expect(promoteBtn).not.toBeNull()
    promoteBtn!.click()
    await settle()

    expect(api.kanbanCreateCard).toHaveBeenCalledWith({
      title: 'Unpromoted subtask',
      workstream: 'WS50',
      ticketKey: 'PROJ-125',
      status: 'todo'
    })
  })

  it('renders a compact link card without a Refresh button for link-only bindings', async () => {
    const ws: Workstream = {
      tag: 'WS51',
      name: 'Docs Ref',
      order: 1,
      cardCounter: 0,
      ticketKey: 'example.com/spec',
      ticket: {
        provider: 'link',
        key: 'example.com/spec',
        url: 'https://example.com/spec'
      }
    }

    const mounted = mountInApp(KanbanWorkstreamTicketSection, {
      props: { workstream: ws }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(document.querySelector('[data-testid="workstream-ticket-link-only"]')).not.toBeNull()
    expect(document.querySelector('button[aria-label="Refresh ticket"]')).toBeNull()
  })
})
