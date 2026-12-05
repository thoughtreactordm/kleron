// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { computeTicketDrift, type NormalizedTicket } from '../../../../shared/trackers'
import { SqliteTicketSnapshotStore } from '../snapshotStore'

// better-sqlite3 is built for Electron's ABI; node:sqlite answers the
// prepare/run/get/all calls the store makes.
function openStore(): SqliteTicketSnapshotStore {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../../migrations/sql/024_ticket_snapshots.sql'), 'utf8'))
  return new SqliteTicketSnapshotStore(db as unknown as Database.Database)
}

function ticket(over: Partial<NormalizedTicket> = {}): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Initial title',
    description: 'Initial description',
    statusName: 'To Do',
    statusCategory: 'todo',
    labels: ['backend'],
    subtasks: [],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:00:00.000Z',
    ...over
  }
}

describe('SqliteTicketSnapshotStore', () => {
  it('returns null / empty when no snapshots exist', () => {
    const store = openStore()
    expect(store.get('WS1')).toBeNull()
    expect(store.getAll()).toEqual([])
    expect(store.markReviewed('WS1')).toBeNull()
    expect(store.delete('WS1')).toBe(false)
  })

  it('sets baseline = current on initial insert and preserves baseline on refresh', () => {
    const store = openStore()
    const v1 = ticket()
    const first = store.upsertFetch('WS50', v1, 1_000)

    expect(first).toEqual({
      workstreamTag: 'WS50',
      provider: 'jira',
      ticketKey: 'PROJ-123',
      url: v1.url,
      current: v1,
      baseline: v1,
      fetchedAt: 1_000,
      reviewedAt: 1_000
    })
    expect(computeTicketDrift(first.baseline, first.current).hasDrift).toBe(false)

    const v2 = ticket({
      title: 'Updated title',
      statusName: 'In Progress',
      statusCategory: 'in-progress',
      fetchedAt: '2026-12-05T11:00:00.000Z'
    })
    const refreshed = store.upsertFetch('WS50', v2, 2_000)

    expect(refreshed.current).toEqual(v2)
    expect(refreshed.baseline).toEqual(v1)
    expect(refreshed.fetchedAt).toBe(2_000)
    expect(refreshed.reviewedAt).toBe(1_000)
    expect(computeTicketDrift(refreshed.baseline, refreshed.current).hasDrift).toBe(true)
  })

  it('advances baseline = current on markReviewed', () => {
    const store = openStore()
    const v1 = ticket()
    const v2 = ticket({ title: 'Revised scope', description: 'Updated AC' })

    store.upsertFetch('WS50', v1, 1_000)
    store.upsertFetch('WS50', v2, 2_000)

    const reviewed = store.markReviewed('WS50', 3_000)
    expect(reviewed).not.toBeNull()
    expect(reviewed?.current).toEqual(v2)
    expect(reviewed?.baseline).toEqual(v2)
    expect(reviewed?.fetchedAt).toBe(2_000)
    expect(reviewed?.reviewedAt).toBe(3_000)
    expect(computeTicketDrift(reviewed!.baseline, reviewed!.current).hasDrift).toBe(false)
  })

  it('resets baseline when a workstream is rebound to a different ticket', () => {
    const store = openStore()
    const firstTicket = ticket({ provider: 'jira', key: 'PROJ-123' })
    const secondTicket = ticket({
      provider: 'linear',
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88',
      title: 'Different story'
    })

    store.upsertFetch('WS50', firstTicket, 1_000)
    const rebound = store.upsertFetch('WS50', secondTicket, 2_500)

    expect(rebound.provider).toBe('linear')
    expect(rebound.ticketKey).toBe('ENG-88')
    expect(rebound.current).toEqual(secondTicket)
    expect(rebound.baseline).toEqual(secondTicket)
    expect(rebound.reviewedAt).toBe(2_500)
  })

  it('lists all snapshots sorted by workstream tag and deletes cleanly', () => {
    const store = openStore()
    store.upsertFetch('WB', ticket({ key: 'PROJ-2' }), 100)
    store.upsertFetch('WA', ticket({ key: 'PROJ-1' }), 200)

    expect(store.getAll().map((r) => [r.workstreamTag, r.ticketKey])).toEqual([
      ['WA', 'PROJ-1'],
      ['WB', 'PROJ-2']
    ])

    expect(store.delete('WA')).toBe(true)
    expect(store.delete('WA')).toBe(false)
    expect(store.get('WA')).toBeNull()
    expect(store.getAll().map((r) => r.workstreamTag)).toEqual(['WB'])
  })
})
