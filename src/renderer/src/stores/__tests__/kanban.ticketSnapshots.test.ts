import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useKanbanStore } from '../kanban'
import type { Workstream, WorkstreamSnapshot } from '@shared/kanban'
import { DEFAULT_WORKSTREAM_CONFIG } from '@shared/kanban'
import {
  DEFAULT_TRACKER_REFRESH_TTL_MS,
  type NormalizedTicket,
  type TicketSnapshotView,
  type TrackerRefreshResult
} from '@shared/trackers'

function makeTicket(overrides: Partial<NormalizedTicket> = {}): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Story title',
    description: 'Story body',
    statusName: 'In Progress',
    statusCategory: 'in-progress',
    labels: ['backend'],
    subtasks: [],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:00:00.000Z',
    ...overrides
  }
}

function makeSnapshotView(
  workstreamTag: string,
  overrides: Partial<TicketSnapshotView> = {}
): TicketSnapshotView {
  const ticket = makeTicket()
  return {
    workstreamTag,
    provider: 'jira',
    ticketKey: ticket.key,
    url: ticket.url,
    current: ticket,
    baseline: ticket,
    fetchedAt: 1_700_000_000_000,
    reviewedAt: 1_700_000_000_000,
    drift: { hasDrift: false, changes: {} },
    ...overrides
  }
}

function makeWorkstreams(list: Workstream[]): WorkstreamSnapshot {
  return {
    version: 1,
    projectOverrideActive: false,
    workstreams: list,
    config: { ...DEFAULT_WORKSTREAM_CONFIG }
  }
}

const boundWs: Workstream = {
  tag: 'WS50',
  name: 'Trackers',
  order: 0,
  cardCounter: 0,
  ticketKey: 'PROJ-123',
  ticket: {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    hasDrift: true
  }
}

const linkOnlyWs: Workstream = {
  tag: 'WS51',
  name: 'Link Only',
  order: 1,
  cardCounter: 0,
  ticketKey: 'example.com/1',
  ticket: {
    provider: 'link',
    key: 'example.com/1',
    url: 'https://example.com/1'
  }
}

let mock: ApiMock

beforeEach(() => {
  mock = setupHarness()
  Object.assign(mock.api, {
    workstreamGetSnapshot: vi.fn(async () => makeWorkstreams([boundWs, linkOnlyWs])),
    trackerListSnapshots: vi.fn(async () => [makeSnapshotView('WS50')]),
    trackerGetSnapshot: vi.fn(async (tag: string) =>
      tag === 'WS50' ? makeSnapshotView('WS50') : null
    ),
    trackerRefreshWorkstream: vi.fn(async (tag: string): Promise<TrackerRefreshResult> => ({
      snapshot: makeSnapshotView(tag),
      refreshed: true,
      hasDrift: false
    })),
    trackerMarkDriftReviewed: vi.fn(async (tag: string) => makeSnapshotView(tag)),
    trackerUnbindWorkstream: vi.fn(async () => true),
    onKanbanChanged: vi.fn(() => vi.fn()),
    onWorkstreamsChanged: vi.fn(() => vi.fn())
  })
})

describe('kanban store ticket snapshots & passive refresh', () => {
  it('loads cached ticket snapshots and swallows transient list failures quietly', async () => {
    const kanban = useKanbanStore()
    await kanban.loadTicketSnapshots()
    expect(kanban.ticketSnapshotFor('WS50')?.ticketKey).toBe('PROJ-123')

    ;(mock.api.trackerListSnapshots as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('network offline')
    )
    await expect(kanban.loadTicketSnapshots()).resolves.toBeUndefined()
  })

  it('passes passive TTL (~5 min) and swallows transient network errors quietly on passive refresh', async () => {
    const kanban = useKanbanStore()
    await kanban.loadWorkstreams()

    ;(mock.api.trackerRefreshWorkstream as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('ECONNREFUSED')
    )

    const result = await kanban.refreshWorkstreamTicket('WS50', { passive: true })
    expect(result).toBeNull()
    expect(mock.api.trackerRefreshWorkstream).toHaveBeenCalledWith('WS50', {
      minTtlMs: DEFAULT_TRACKER_REFRESH_TTL_MS
    })
    expect(kanban.isTicketRefreshing('WS50')).toBe(false)
  })

  it('passes minTtlMs: 0 and rethrows errors on manual refresh', async () => {
    const kanban = useKanbanStore()
    await kanban.loadWorkstreams()

    ;(mock.api.trackerRefreshWorkstream as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('401 Unauthorized')
    )

    await expect(kanban.refreshWorkstreamTicket('WS50', { passive: false })).rejects.toThrow(
      '401 Unauthorized'
    )
    expect(mock.api.trackerRefreshWorkstream).toHaveBeenCalledWith('WS50', { minTtlMs: 0 })
    expect(kanban.isTicketRefreshing('WS50')).toBe(false)
  })

  it('skips link-only bindings and deduplicates concurrent refreshes for the same tag', async () => {
    const kanban = useKanbanStore()
    await kanban.loadWorkstreams()

    expect(await kanban.refreshWorkstreamTicket('WS51', { passive: true })).toBeNull()
    expect(mock.api.trackerRefreshWorkstream).not.toHaveBeenCalled()

    let resolveRefresh!: (val: TrackerRefreshResult) => void
    ;(mock.api.trackerRefreshWorkstream as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise<TrackerRefreshResult>((resolve) => {
        resolveRefresh = resolve
      })
    )

    const p1 = kanban.refreshWorkstreamTicket('WS50', { passive: true })
    const p2 = kanban.refreshWorkstreamTicket('WS50', { passive: true })
    expect(kanban.isTicketRefreshing('WS50')).toBe(true)

    resolveRefresh({
      snapshot: makeSnapshotView('WS50'),
      refreshed: true,
      hasDrift: false
    })
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toBe(r2)
    expect(mock.api.trackerRefreshWorkstream).toHaveBeenCalledTimes(1)
    expect(kanban.isTicketRefreshing('WS50')).toBe(false)
  })

  it('marks drift reviewed and unbinds tickets cleanly', async () => {
    const kanban = useKanbanStore()
    await kanban.loadWorkstreams()
    await kanban.loadTicketSnapshots()

    kanban.openDriftModal('WS50')
    expect(kanban.driftModalTag).toBe('WS50')

    await kanban.markTicketDriftReviewed('WS50')
    expect(mock.api.trackerMarkDriftReviewed).toHaveBeenCalledWith('WS50')
    expect(mock.api.workstreamGetSnapshot).toHaveBeenCalledTimes(2)

    await kanban.unbindWorkstreamTicket('WS50')
    expect(mock.api.trackerUnbindWorkstream).toHaveBeenCalledWith('WS50')
    expect(kanban.ticketSnapshotFor('WS50')).toBeUndefined()
    expect(kanban.driftModalTag).toBeNull()
  })
})
