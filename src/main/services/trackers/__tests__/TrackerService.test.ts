// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TRACKER_REFRESH_TTL_MS,
  type NormalizedTicket,
  type TrackerConnectionTestResult,
  type TrackerProvider,
  type TrackerRef
} from '../../../../shared/trackers'
import { WorkstreamService } from '../../WorkstreamService'
import { LinkAdapter } from '../linkAdapter'
import { SqliteTicketSnapshotStore } from '../snapshotStore'
import { TrackerService } from '../TrackerService'
import type { TrackerAdapter } from '../types'

function openSnapshotStore(): SqliteTicketSnapshotStore {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../../migrations/sql/024_ticket_snapshots.sql'), 'utf8'))
  return new SqliteTicketSnapshotStore(db as unknown as Database.Database)
}

function makeTicket(over: Partial<NormalizedTicket> = {}): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Implement pagination',
    description: 'Add cursor-based pagination to /items',
    statusName: 'To Do',
    statusCategory: 'todo',
    labels: ['backend'],
    subtasks: [],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:00:00.000Z',
    ...over
  }
}

interface FakeAdapterControls {
  adapter: TrackerAdapter
  fetchMock: ReturnType<typeof vi.fn>
  searchMock: ReturnType<typeof vi.fn>
  testMock: ReturnType<typeof vi.fn>
}

function createFakeAdapter(
  provider: Exclude<TrackerProvider, 'link'>,
  parseLink: (url: string) => TrackerRef | null,
  initialTicket: NormalizedTicket
): FakeAdapterControls {
  const fetchMock = vi.fn(async () => initialTicket)
  const searchMock = vi.fn(async () => [initialTicket])
  const testMock = vi.fn(async (): Promise<TrackerConnectionTestResult> => ({
    ok: true,
    provider,
    account: 'alice',
    authMode: 'token'
  }))

  return {
    adapter: {
      provider,
      parseLink,
      fetch: fetchMock,
      search: searchMock,
      testConnection: testMock
    },
    fetchMock,
    searchMock,
    testMock
  }
}

describe('TrackerService', () => {
  const tmpDirs: string[] = []

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  function setup(opts?: { startNow?: number }): {
    pmRoot: string
    workstreams: WorkstreamService
    snapshotStore: SqliteTicketSnapshotStore
    service: TrackerService
    jira: FakeAdapterControls
    github: FakeAdapterControls
    linear: FakeAdapterControls
    changed: ReturnType<typeof vi.fn>
    advanceClock: (ms: number) => void
  } {
    const pmRoot = mkdtempSync(join(tmpdir(), 'kleron-tracker-svc-'))
    tmpDirs.push(pmRoot)
    const workstreams = new WorkstreamService(() => pmRoot)
    const snapshotStore = openSnapshotStore()
    let clock = opts?.startNow ?? 1_000_000
    const changed = vi.fn()

    const jiraTicket = makeTicket()
    const ghTicket = makeTicket({
      provider: 'github',
      key: 'octo/repo#42',
      url: 'https://github.com/octo/repo/issues/42',
      title: 'Fix dark mode contrast'
    })
    const linearTicket = makeTicket({
      provider: 'linear',
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88',
      title: 'Migrate settings'
    })

    const jira = createFakeAdapter(
      'jira',
      (url) => {
        const m = /\/browse\/([A-Z]+-\d+)/.exec(url)
        return m ? { key: m[1], url } : null
      },
      jiraTicket
    )
    const github = createFakeAdapter(
      'github',
      (url) => {
        const m = /github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/.exec(url)
        return m ? { key: `${m[1]}#${m[2]}`, url } : null
      },
      ghTicket
    )
    const linear = createFakeAdapter(
      'linear',
      (url) => {
        const m = /linear\.app\/[^/]+\/issue\/([A-Z]+-\d+)/.exec(url)
        return m ? { key: m[1], url } : null
      },
      linearTicket
    )
    const link = new LinkAdapter({ now: () => new Date(clock) })

    const service = new TrackerService({
      adapters: [jira.adapter, github.adapter, linear.adapter, link],
      workstreams,
      getSnapshotStore: () => snapshotStore,
      resolvePmRoot: () => pmRoot,
      onWorkstreamsChanged: changed,
      now: () => clock
    })

    return {
      pmRoot,
      workstreams,
      snapshotStore,
      service,
      jira,
      github,
      linear,
      changed,
      advanceClock: (ms: number) => {
        clock += ms
      }
    }
  }

  it('orders parseUrl as Jira → GitHub → Linear → Link-only fallback', () => {
    const { service } = setup()

    expect(service.parseUrl('https://acme.atlassian.net/browse/PROJ-123')).toEqual({
      provider: 'jira',
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123'
    })
    expect(service.parseUrl('https://github.com/octo/repo/issues/42')).toEqual({
      provider: 'github',
      key: 'octo/repo#42',
      url: 'https://github.com/octo/repo/issues/42'
    })
    expect(service.parseUrl('https://linear.app/acme/issue/ENG-88')).toEqual({
      provider: 'linear',
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88'
    })
    expect(service.parseUrl('https://app.asana.com/0/123/add-billing-export')).toEqual({
      provider: 'link',
      key: 'asana.com/add-billing-export',
      url: 'https://app.asana.com/0/123/add-billing-export'
    })
    expect(service.parseUrl('not a url')).toBeNull()
  })

  it('bindWorkstream creates a new workstream with ticket binding, baseline snapshot, and broadcasts', async () => {
    const { service, workstreams, changed, pmRoot } = setup()

    const result = await service.bindWorkstream({
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      createWorkstream: { color: 'blue' }
    })

    expect(result.workstream.name).toBe('Implement pagination')
    expect(result.workstream.color).toBe('blue')
    expect(result.workstream.ticketKey).toBe('PROJ-123')
    expect(result.workstream.ticket).toEqual({
      provider: 'jira',
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      lastFetchedAt: '2026-12-05T10:00:00.000Z'
    })
    expect(result.snapshot.drift.hasDrift).toBe(false)
    expect(result.snapshot.baseline).toEqual(result.snapshot.current)

    const persisted = workstreams.getWorkstream(result.workstream.tag)
    expect(persisted?.ticket?.key).toBe('PROJ-123')
    expect(service.getSnapshot(result.workstream.tag)?.ticketKey).toBe('PROJ-123')
    expect(service.listSnapshots()).toHaveLength(1)
    expect(changed).toHaveBeenCalledWith(pmRoot)
  })

  it('bindWorkstream binds to an existing workstream and supports link-only URLs', async () => {
    const { service, workstreams } = setup()
    const ws = workstreams.createWorkstream({ name: 'Existing stream' })

    const result = await service.bindWorkstream({
      workstreamTag: ws.tag,
      url: 'https://www.notion.so/team/Payment-Redesign-0123456789abcdef0123456789abcdef'
    })

    expect(result.workstream.tag).toBe(ws.tag)
    expect(result.workstream.name).toBe('Existing stream')
    expect(result.workstream.ticket?.provider).toBe('link')
    expect(result.snapshot.current.provider).toBe('link')
  })

  it('refreshWorkstream detects drift, preserves baseline, and respects passive TTL', async () => {
    const { service, workstreams, jira, advanceClock } = setup()

    const { workstream } = await service.bindWorkstream({
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      createWorkstream: true
    })
    expect(jira.fetchMock).toHaveBeenCalledTimes(1)

    // Within passive TTL (~5 min): skipped without calling adapter.fetch
    advanceClock(60_000)
    const skipped = await service.refreshWorkstream(workstream.tag)
    expect(skipped.refreshed).toBe(false)
    expect(skipped.hasDrift).toBe(false)
    expect(jira.fetchMock).toHaveBeenCalledTimes(1)

    // Remote ticket changes
    const updatedTicket = makeTicket({
      title: 'Implement cursor pagination',
      statusName: 'In Progress',
      statusCategory: 'in-progress',
      fetchedAt: '2026-12-05T10:10:00.000Z'
    })
    jira.fetchMock.mockResolvedValueOnce(updatedTicket)

    // Manual refresh (minTtlMs: 0) bypasses TTL and detects drift
    const manual = await service.refreshWorkstream(workstream.tag, { minTtlMs: 0 })
    expect(manual.refreshed).toBe(true)
    expect(manual.hasDrift).toBe(true)
    expect(manual.snapshot.drift.changes.title).toEqual({
      before: 'Implement pagination',
      after: 'Implement cursor pagination'
    })
    expect(manual.snapshot.baseline.title).toBe('Implement pagination')
    expect(manual.snapshot.current.title).toBe('Implement cursor pagination')
    expect(workstreams.getWorkstream(workstream.tag)?.ticket?.hasDrift).toBe(true)
    expect(workstreams.getWorkstream(workstream.tag)?.ticket?.lastFetchedAt).toBe(
      '2026-12-05T10:10:00.000Z'
    )

    // After passive TTL elapses, passive refresh runs again
    advanceClock(DEFAULT_TRACKER_REFRESH_TTL_MS + 1)
    jira.fetchMock.mockResolvedValueOnce(updatedTicket)
    const afterTtl = await service.refreshWorkstream(workstream.tag)
    expect(afterTtl.refreshed).toBe(true)
    expect(jira.fetchMock).toHaveBeenCalledTimes(3)
  })

  it('markDriftReviewed advances baseline = current and clears Workstream.ticket.hasDrift', async () => {
    const { service, workstreams, jira, changed } = setup()

    const { workstream } = await service.bindWorkstream({
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      createWorkstream: true
    })

    jira.fetchMock.mockResolvedValueOnce(
      makeTicket({
        description: 'Updated acceptance criteria',
        fetchedAt: '2026-12-05T10:15:00.000Z'
      })
    )
    await service.refreshWorkstream(workstream.tag, { minTtlMs: 0 })
    expect(workstreams.getWorkstream(workstream.tag)?.ticket?.hasDrift).toBe(true)

    changed.mockClear()
    const reviewed = service.markDriftReviewed(workstream.tag)
    expect(reviewed).not.toBeNull()
    expect(reviewed?.drift.hasDrift).toBe(false)
    expect(reviewed?.baseline.description).toBe('Updated acceptance criteria')
    expect(workstreams.getWorkstream(workstream.tag)?.ticket?.hasDrift).toBeFalsy()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('unbindWorkstream clears Workstream.ticket and deletes cached SQLite snapshot', async () => {
    const { service, workstreams, changed } = setup()

    const { workstream } = await service.bindWorkstream({
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      createWorkstream: true
    })
    expect(service.getSnapshot(workstream.tag)).not.toBeNull()

    changed.mockClear()
    const removed = service.unbindWorkstream(workstream.tag)
    expect(removed).toBe(true)
    expect(workstreams.getWorkstream(workstream.tag)?.ticket).toBeUndefined()
    expect(workstreams.getWorkstream(workstream.tag)?.ticketKey).toBeUndefined()
    expect(service.getSnapshot(workstream.tag)).toBeNull()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('search and testConnection delegate to adapters and handle link-only gracefully', async () => {
    const { service, github } = setup()

    const searchRes = await service.search('github', 'contrast')
    expect(github.searchMock).toHaveBeenCalledWith('contrast')
    expect(searchRes.items).toHaveLength(1)

    const linkSearch = await service.search('link', 'anything')
    expect(linkSearch).toEqual({ provider: 'link', query: 'anything', items: [] })

    const connRes = await service.testConnection('github')
    expect(connRes).toEqual({
      ok: true,
      provider: 'github',
      account: 'alice',
      authMode: 'token'
    })

    const linkConn = await service.testConnection('link')
    expect(linkConn.ok).toBe(true)
  })
})
