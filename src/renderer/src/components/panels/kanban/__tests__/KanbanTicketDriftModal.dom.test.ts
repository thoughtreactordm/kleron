import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { DEFAULT_WORKSTREAM_CONFIG, type Workstream } from '@shared/kanban'
import {
  computeTicketDrift,
  type NormalizedTicket,
  type TicketSnapshotView
} from '@shared/trackers'
import KanbanTicketDriftModal from '@renderer/components/panels/kanban/KanbanTicketDriftModal.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

function baseTicket(): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Original story title',
    description: 'Line one\nOld requirement',
    statusName: 'To Do',
    statusCategory: 'todo',
    labels: ['legacy', 'shared'],
    subtasks: [
      { key: 'PROJ-124', title: 'Keep subtask', statusCategory: 'todo' },
      { key: 'PROJ-125', title: 'Drop subtask', statusCategory: 'todo' }
    ],
    updatedAt: '2026-12-05T09:00:00.000Z',
    fetchedAt: '2026-12-05T09:00:00.000Z'
  }
}

function updatedTicket(): NormalizedTicket {
  return {
    ...baseTicket(),
    title: 'Updated story title',
    description: 'Line one\nNew requirement',
    statusName: 'In Progress',
    statusCategory: 'in-progress',
    labels: ['shared', 'urgent'],
    subtasks: [
      { key: 'PROJ-124', title: 'Keep subtask', statusCategory: 'done' },
      { key: 'PROJ-126', title: 'New subtask', statusCategory: 'todo' }
    ],
    updatedAt: '2026-12-05T11:00:00.000Z',
    fetchedAt: '2026-12-05T11:00:00.000Z'
  }
}

function makeWorkstream(hasDrift: boolean): Workstream {
  return {
    tag: 'WS50',
    name: 'Trackers',
    order: 0,
    cardCounter: 0,
    ticketKey: 'PROJ-123',
    ticket: {
      provider: 'jira',
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      hasDrift
    }
  }
}

describe('KanbanTicketDriftModal', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    const cleanView: TicketSnapshotView = {
      workstreamTag: 'WS50',
      provider: 'jira',
      ticketKey: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      current: updatedTicket(),
      baseline: updatedTicket(),
      fetchedAt: Date.now(),
      reviewedAt: Date.now(),
      drift: { hasDrift: false, changes: {} }
    }
    api = stubWindowApi({
      trackerMarkDriftReviewed: vi.fn(async () => cleanView),
      workstreamGetSnapshot: vi.fn(async () => ({
        workstreams: [makeWorkstream(false)],
        config: { ...DEFAULT_WORKSTREAM_CONFIG }
      }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders structured before/after diffs for title, status, labels, description, and subtasks and marks reviewed', async () => {
    const baseline = baseTicket()
    const current = updatedTicket()
    const drift = computeTicketDrift(baseline, current)

    const pinia = createPinia()
    setActivePinia(pinia)
    const kanban = useKanbanStore()
    kanban.workstreamSnapshot = {
      version: 1,
      projectOverrideActive: false,
      workstreams: [makeWorkstream(true)],
      config: { ...DEFAULT_WORKSTREAM_CONFIG }
    }
    kanban.setTicketSnapshot('WS50', {
      workstreamTag: 'WS50',
      provider: 'jira',
      ticketKey: 'PROJ-123',
      url: current.url,
      baseline,
      current,
      fetchedAt: Date.now(),
      reviewedAt: Date.now() - 60_000,
      drift
    })

    const mounted = mountInApp(KanbanTicketDriftModal, {
      pinia,
      props: { open: true, workstreamTag: 'WS50' }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(document.querySelector('[data-testid="drift-section-title"]')?.textContent).toContain(
      'Original story title'
    )
    expect(document.querySelector('[data-testid="drift-section-title"]')?.textContent).toContain(
      'Updated story title'
    )
    expect(document.querySelector('[data-testid="drift-section-status"]')?.textContent).toContain(
      'In Progress'
    )
    expect(document.querySelector('[data-testid="drift-section-labels"]')?.textContent).toContain(
      'urgent'
    )
    expect(document.querySelector('[data-testid="drift-section-labels"]')?.textContent).toContain(
      'legacy'
    )
    expect(
      document.querySelector('[data-testid="drift-section-description"]')?.textContent
    ).toContain('New requirement')
    expect(document.querySelector('[data-testid="drift-section-subtasks"]')?.textContent).toContain(
      'PROJ-126'
    )
    expect(document.querySelector('[data-testid="drift-section-subtasks"]')?.textContent).toContain(
      'PROJ-125'
    )
    expect(document.querySelector('[data-testid="drift-section-subtasks"]')?.textContent).toContain(
      'PROJ-124'
    )

    const btn = document.querySelector<HTMLButtonElement>('[data-testid="drift-mark-reviewed-btn"]')
    expect(btn).not.toBeNull()
    btn!.click()
    await settle()

    expect(api.trackerMarkDriftReviewed).toHaveBeenCalledWith('WS50')
    const inner = wrapper.findComponent(KanbanTicketDriftModal)
    expect(inner.emitted('reviewed')?.[0]).toEqual(['WS50'])
    expect(inner.emitted('close')).toHaveLength(1)
  })

  it('renders the calm empty state when there is no drift', async () => {
    const ticket = baseTicket()
    const pinia = createPinia()
    setActivePinia(pinia)
    const kanban = useKanbanStore()
    kanban.setTicketSnapshot('WS50', {
      workstreamTag: 'WS50',
      provider: 'jira',
      ticketKey: 'PROJ-123',
      url: ticket.url,
      baseline: ticket,
      current: ticket,
      fetchedAt: Date.now(),
      reviewedAt: Date.now(),
      drift: { hasDrift: false, changes: {} }
    })

    const mounted = mountInApp(KanbanTicketDriftModal, {
      pinia,
      props: { open: true, workstreamTag: 'WS50' }
    })
    wrapper = mounted.wrapper
    await settle()

    expect(document.querySelector('[data-testid="drift-empty-state"]')).not.toBeNull()
    expect(document.querySelector('[data-testid="drift-mark-reviewed-btn"]')).toBeNull()
  })
})
