import { describe, expect, it } from 'vitest'
import type { Approval, Chain, Run } from '../../../shared/familiar/types'
import { saveProjectAccess } from '../access'
import { ciSourceKind, familiarBranches, type CiDeps } from '../events/ci'
import {
  EVENT_BACKOFF_MAX_FACTOR,
  EVENT_PARK_RECHECK_MS,
  EVENT_POLL_INTERVAL_MS,
  EventSources,
  eventOverflowId
} from '../events/eventSources'
import { parseGhInclude, type WorkflowRun, type WorkflowRunsResult } from '../github'
import type { OpenRequestInput, RunEngine } from '../RunEngine'
import type { FamiliarStore } from '../store'
import { openStore, seedAccess, type AccessFixture } from './storeHarness'

const at = (iso: string): number => Date.parse(iso)
const MINUTE = 60_000

function access(over: Partial<AccessFixture> = {}): AccessFixture {
  return {
    id: 'mA',
    name: 'Kleron',
    kind: 'project',
    projectRoot: '/projA',
    status: 'active',
    body: '',
    schedule: null,
    allowance: { runsPerDay: 0, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    agent: null,
    routingProfile: null,
    tierOverrides: {},
    channels: ['desktop'],
    checks: [],
    eventSources: ['ci'],
    approvedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

function workflowRun(over: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 101,
    name: 'lint',
    workflowId: 7,
    headBranch: 'familiar/ws31-3',
    headSha: 'abc123',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://github.com/o/r/actions/runs/101',
    attempt: 1,
    updatedAt: at('2026-10-30T11:55:00Z'),
    pullRequests: [179],
    ...over
  }
}

/** An approved push grant for `branch`, on a run under mA. */
function pushGrant(branch: string, decidedAt: number): Approval {
  return {
    id: `ap-${branch}`,
    runId: 'r1',
    action: 'push',
    brand: 'claude',
    tool: 'Bash',
    summary: `git push origin ${branch}`,
    grant: { kind: 'git', action: 'push', target: branch, remote: 'origin' },
    payload: null,
    payloadHash: 'h',
    status: 'approved',
    createdAt: decidedAt,
    decidedAt,
    deliveries: []
  }
}

interface Setup {
  store: FamiliarStore
  sources: EventSources
  opened: OpenRequestInput[]
  notices: string[]
  /** What the fake GitHub returns next: runs (with an ETag), or 304. */
  github: { runs: WorkflowRun[]; etag: string; calls: (string | null)[]; logs: number[] }
  gh: { ok: boolean }
  set(iso: string): void
  advance(ms: number): void
  cap: { dailyCap: number }
}

function setup(over: Partial<AccessFixture> = {}, start = '2026-10-30T12:00:00Z'): Setup {
  const { store } = openStore()
  seedAccess(store, access(over))
  let now = at(start)
  const opened: OpenRequestInput[] = []
  const notices: string[] = []
  const github: Setup['github'] = { runs: [workflowRun()], etag: '"e1"', calls: [], logs: [] }
  const gh = { ok: true }
  const cap = { dailyCap: 10 }
  const engine: Pick<RunEngine, 'openRequest' | 'withdrawRequest'> = {
    openRequest: (input) => {
      opened.push(input)
      return { requestId: input.id ?? `request:${opened.length}`, run: null }
    },
    withdrawRequest: () => false
  }
  const ciStore: CiDeps['store'] = {
    listApprovals: () => [pushGrant('familiar/ws31-3', now - MINUTE)],
    getRun: () => ({ accessId: 'mA' }) as Run,
    listOwnerships: () => [],
    listChains: () => []
  }
  const listRuns = async (_root: string, etag: string | null): Promise<WorkflowRunsResult> => {
    github.calls.push(etag)
    if (etag === github.etag) return { ok: true, notModified: true }
    return { ok: true, notModified: false, etag: github.etag, runs: github.runs }
  }
  const sources = new EventSources({
    store,
    engine,
    kinds: [
      ciSourceKind({
        store: ciStore,
        listRuns,
        failedLog: async (_root, id) => {
          github.logs.push(id)
          return `lint\tRun eslint\t${'noise\n'.repeat(2000)}src/a.ts: 2 problems\nProcess completed with exit code 1.`
        },
        now: () => now
      })
    ],
    settings: () => cap,
    ghAuthStatus: async () => (gh.ok ? { ok: true } : { ok: false, error: 'gh is not signed in' }),
    alert: (n) => notices.push(`${n.kind}: ${n.title}`),
    name: () => 'Pip',
    now: () => now
  })
  return {
    store,
    sources,
    opened,
    notices,
    github,
    gh,
    cap,
    set: (iso) => (now = at(iso)),
    advance: (ms) => (now += ms)
  }
}

describe('EventSources: the ci source (spec-familiar-p3 §4.4)', () => {
  it('opens one Ask request for a failing run on a Familiar PR, with the log tail', async () => {
    const s = setup()
    await s.sources.tick()
    expect(s.opened).toHaveLength(1)
    const [req] = s.opened
    expect(req).toMatchObject({
      source: 'event',
      accessId: 'mA',
      mode: 'ask',
      turn: true,
      update: { headline: 'CI failed: lint on familiar/ws31-3 (PR #179)' },
      origin: {
        event: {
          source: 'ci',
          kind: 'check-failed',
          key: 'fail:familiar/ws31-3:7:abc123',
          url: 'https://github.com/o/r/actions/runs/101'
        }
      }
    })
    expect(req.text).toMatch(
      /^CI failed: lint on familiar\/ws31-3 \(PR #179\)\. Read the failed log/
    )
    // The tail, clipped: the end of the log is kept, the noise before it isn't.
    const payload = req.origin.event!.payload!
    expect(payload).toContain('Branch: familiar/ws31-3')
    expect(payload).toContain('src/a.ts: 2 problems\nProcess completed with exit code 1.')
    expect(payload.length).toBeLessThan(5_000)
    expect(req.payload).toBe(payload)
  })

  it("doesn't open it again on the next poll, and sends the ETag", async () => {
    const s = setup()
    await s.sources.tick()
    s.advance(EVENT_POLL_INTERVAL_MS)
    await s.sources.tick()
    expect(s.github.calls).toEqual([null, '"e1"'])
    expect(s.opened).toHaveLength(1)
    // The list changed (an unrelated run), but the failure is already seen: no log read, no request.
    s.github.etag = '"e2"'
    s.github.runs = [...s.github.runs, workflowRun({ id: 102, headBranch: 'main' })]
    s.advance(EVENT_POLL_INTERVAL_MS * EVENT_BACKOFF_MAX_FACTOR)
    await s.sources.tick()
    expect(s.github.calls).toEqual([null, '"e1"', '"e1"'])
    expect(s.store.getEventState('ci', '/projA')!.etag).toBe('"e2"')
    expect(s.github.logs).toEqual([101])
    expect(s.opened).toHaveLength(1)
  })

  it('backs off while idle, up to the cap, and waits until due', async () => {
    const s = setup()
    s.github.runs = []
    await s.sources.tick()
    const delays: number[] = []
    for (let i = 0; i < 5; i++) {
      const state = s.store.getEventState('ci', '/projA')!
      delays.push(state.backoffUntil! - state.lastPolledAt!)
      s.advance(MINUTE)
      await s.sources.tick()
      expect(s.github.calls).toHaveLength(i + 1) // not due yet
      s.set(new Date(state.backoffUntil!).toISOString())
      await s.sources.tick()
    }
    const i = EVENT_POLL_INTERVAL_MS
    expect(delays).toEqual([
      i,
      2 * i,
      4 * i,
      EVENT_BACKOFF_MAX_FACTOR * i,
      EVENT_BACKOFF_MAX_FACTOR * i
    ])
  })

  it('settles the request when a re-run passes, rather than opening another', async () => {
    const s = setup()
    await s.sources.tick()
    s.github.etag = '"e2"'
    s.github.runs = [
      workflowRun(),
      workflowRun({ attempt: 2, conclusion: 'success', updatedAt: at('2026-10-30T12:05:00Z') })
    ]
    s.advance(EVENT_POLL_INTERVAL_MS)
    await s.sources.tick()
    expect(s.opened).toHaveLength(2)
    expect(s.opened[1]).toMatchObject({
      id: 'request:1',
      source: 'event',
      update: { headline: 'CI passed: lint on familiar/ws31-3 (PR #179)' }
    })
    expect(s.opened[1].turn).toBeUndefined()
    // Settled once: the same pass seen again says nothing more.
    s.github.etag = '"e3"'
    s.advance(EVENT_POLL_INTERVAL_MS)
    await s.sources.tick()
    expect(s.opened).toHaveLength(2)
  })

  it("leaves runs on other branches alone, and doesn't call GitHub with no Familiar branch", async () => {
    const s = setup()
    s.github.runs = [workflowRun({ headBranch: 'main' })]
    await s.sources.tick()
    expect(s.opened).toEqual([])
    expect(
      familiarBranches(
        {
          listApprovals: () => [pushGrant('old', at('2026-09-01T00:00:00Z'))],
          getRun: () => ({ accessId: 'mA' }) as Run,
          listOwnerships: () => [{ id: 'o1' }] as never,
          listChains: () =>
            [
              {
                phaseBranch: 'familiar/ws31-2',
                status: 'landed',
                createdAt: at('2026-10-20T00:00:00Z')
              },
              {
                phaseBranch: 'familiar/ws31-4',
                status: 'running',
                createdAt: at('2026-10-29T00:00:00Z')
              }
            ] as Chain[]
        },
        'mA',
        at('2026-10-30T12:00:00Z')
      )
    ).toEqual(new Set(['familiar/ws31-2']))
  })

  it('folds events past the daily cap into one "N more" request for the day', async () => {
    const s = setup()
    s.cap.dailyCap = 1
    s.github.runs = [
      workflowRun(),
      workflowRun({ id: 102, workflowId: 8, name: 'test' }),
      workflowRun({ id: 103, workflowId: 9, name: 'build' })
    ]
    await s.sources.tick()
    const more = eventOverflowId('mA', 'ci', '2026-10-30')
    expect(s.opened.map((o) => o.id ?? 'new')).toEqual(['new', more, more])
    expect(s.opened[2]).toMatchObject({
      source: 'event',
      update: { headline: '2 more CI events today' },
      origin: { event: { kind: 'folded', count: 2 } }
    })
    expect(s.opened[2].turn).toBeUndefined()
  })

  it('holds events through a quiet period and opens them folded once it ends', async () => {
    const s = setup({
      schedule: {
        timezone: 'UTC',
        workingHours: null,
        quietPeriods: [{ start: '11:00', end: '13:00' }],
        offerCatchUp: false,
        jobs: []
      }
    })
    s.github.runs = [workflowRun(), workflowRun({ id: 102, workflowId: 8, name: 'test' })]
    await s.sources.tick()
    expect(s.opened).toEqual([])
    expect(s.store.listHeldEvents('ci', '/projA')).toHaveLength(2)

    s.set('2026-10-30T13:01:00Z')
    await s.sources.tick()
    expect(s.opened).toHaveLength(1)
    expect(s.opened[0]).toMatchObject({
      mode: 'ask',
      turn: true,
      update: { headline: '2 CI events while it was quiet' },
      origin: { event: { count: 2 } }
    })
    expect(s.opened[0].payload).toContain('### Event 2: CI failed: test')
    expect(s.store.listHeldEvents('ci', '/projA')).toEqual([])
    expect(s.store.getEventSeen('ci', '/projA', 'fail:familiar/ws31-3:8:abc123')!.requestId).toBe(
      'request:1'
    )
  })

  it('parks the source with one notice while gh is signed out, then picks up again', async () => {
    const s = setup()
    s.gh.ok = false
    await s.sources.tick()
    s.advance(EVENT_PARK_RECHECK_MS)
    await s.sources.tick()
    expect(s.notices).toEqual(['blocked: Pip: CI events paused for Kleron'])
    expect(s.store.getEventState('ci', '/projA')!.parked).toBe('gh is not signed in')
    expect(s.github.calls).toEqual([])

    s.gh.ok = true
    s.advance(EVENT_PARK_RECHECK_MS)
    await s.sources.tick()
    expect(s.store.getEventState('ci', '/projA')!.parked).toBeNull()
    expect(s.opened).toHaveLength(1)
  })

  it('polls nothing for a source left off or an access that isn’t active', async () => {
    const off = setup({ eventSources: undefined })
    await off.sources.tick()
    const paused = setup({ status: 'paused' })
    await paused.sources.tick()
    expect([...off.github.calls, ...paused.github.calls]).toEqual([])
  })
})

describe('event source switches on the project access', () => {
  it('are off by default; switching one on needs re-approval, switching off doesn’t', () => {
    const { store } = openStore()
    const clock = { now: 5, mintId: () => 'mN' }
    const input = {
      name: 'Kleron',
      projectRoot: '/projA',
      allowance: { runsPerDay: 1, runTimeoutMinutes: 10, dailyCapUsd: 1 },
      routingProfile: null,
      tierOverrides: {}
    }
    const created = saveProjectAccess(store, input, clock)
    expect(created.eventSources).toBeUndefined()
    store.saveAccess({ ...created, status: 'active', approvedAt: 5 })

    const on = saveProjectAccess(store, { ...input, id: 'mN', eventSources: ['ci'] }, clock)
    expect(on).toMatchObject({ eventSources: ['ci'], status: 'draft', approvedAt: null })
    expect(store.getAccess('mN')!.eventSources).toEqual(['ci'])

    store.saveAccess({ ...on, status: 'active', approvedAt: 6 })
    const off = saveProjectAccess(store, { ...input, id: 'mN', eventSources: [] }, clock)
    expect(off).toMatchObject({ status: 'active', approvedAt: 6 })
    expect(store.getAccess('mN')!.eventSources).toBeUndefined()

    expect(() =>
      saveProjectAccess(store, { ...input, id: 'mN', eventSources: ['nope' as 'ci'] }, clock)
    ).toThrow(/Event sources are ci/)
  })
})

describe('parseGhInclude', () => {
  it('reads the status, headers and body of `gh api --include`', () => {
    const res = parseGhInclude('HTTP/2.0 200 OK\r\nEtag: W/"abc"\r\nX-Other: 1\r\n\r\n{"a":1}')
    expect(res).toEqual({
      status: 200,
      headers: { etag: 'W/"abc"', 'x-other': '1' },
      body: '{"a":1}'
    })
    expect(parseGhInclude('HTTP/2.0 304 Not Modified\nEtag: W/"abc"\n\n').status).toBe(304)
  })
})
