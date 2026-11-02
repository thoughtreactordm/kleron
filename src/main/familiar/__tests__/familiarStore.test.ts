import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_ACTIVITY_CAP, type FamiliarStore } from '../store'
import { migrate, openStore, seedAccess, type AccessFixture } from './storeHarness'
import { FamiliarAuditLog } from '../audit'
import { deliverConnector } from '../connectors/hub'
import {
  FamiliarHost,
  FamiliarHostController,
  type FamiliarHostDeps,
  type FamiliarSettings,
  type FamiliarStoreHandle
} from '../FamiliarHost'
import {
  FAMILIAR_IPC,
  briefRequestId,
  type Approval,
  type FamiliarNotice,
  type Run,
  type RunScope
} from '../../../shared/familiar/types'

const TABLES = [
  'familiar',
  'project_access',
  'goals',
  'runs',
  'run_events',
  'approvals',
  'notes',
  'ledger',
  'briefs'
]

function projectAccess(over: Partial<AccessFixture> = {}): AccessFixture {
  return {
    id: 'm1',
    name: 'Kleron upkeep',
    kind: 'project',
    projectRoot: '/repo',
    status: 'active',
    body: '# Goals\n- keep CI green',
    schedule: {
      timezone: 'Europe/Berlin',
      workingHours: { start: '09:00', end: '18:00' },
      quietPeriods: [{ start: '12:00', end: '13:00' }],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep',
          templateId: 'stale-branches',
          weekdays: [1, 2, 3, 4, 5],
          times: ['09:00'],
          enabled: true
        }
      ]
    },
    allowance: { runsPerDay: 4, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    agent: null,
    routingProfile: null,
    tierOverrides: { push: 'auto-report' },
    channels: ['desktop'],
    checks: [],
    approvedAt: 100,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

function run(over: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    accessId: 'm1',
    trigger: 'goal',
    goalRef: '01ABC',
    state: 'queued',
    worktree: null,
    recovery: null,
    costUsd: 0,
    summary: null,
    createdAt: 10,
    startedAt: null,
    finishedAt: null,
    ...over
  }
}

function approval(over: Partial<Approval> = {}): Approval {
  return {
    id: 'a1',
    runId: 'r1',
    action: 'push',
    brand: 'claude',
    tool: 'Bash',
    summary: 'git push origin familiar/x',
    grant: { kind: 'git', action: 'push', target: 'familiar/x', remote: 'origin' },
    payload: { command: 'git push origin familiar/x' },
    payloadHash: 'abc123',
    status: 'pending',
    createdAt: 20,
    decidedAt: null,
    deliveries: [],
    ...over
  }
}

describe('familiar migrations', () => {
  it('creates every §5.3 table on a fresh database', () => {
    const { db } = openStore()
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((r) => r.name)
    for (const table of TABLES) expect(names).toContain(table)
  })

  it('is a no-op when run again', () => {
    const { db, store } = openStore()
    seedAccess(store, projectAccess())
    const before = db.prepare('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number }
    migrate(db)
    const after = db.prepare('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number }
    expect(after.n).toBe(before.n)
    expect(store.getScope('m1')).not.toBeNull()
  })
})

describe('FamiliarStore', () => {
  let store: FamiliarStore
  beforeEach(() => {
    store = openStore().store
  })

  it('keeps one identity row and its first created_at', () => {
    store.saveIdentity('Pip', 'Keeps CI green', 5)
    store.saveIdentity('Pip', 'Keeps CI green and cards moving', 9)
    expect(store.getIdentity()).toEqual({
      name: 'Pip',
      role: 'Keeps CI green and cards moving',
      createdAt: 5,
      avatar: null
    })
  })

  it('stores the avatar beside the identity, and reads a bad one as the default', () => {
    const { db, store } = openStore()
    const fox = { species: 'fox', color: 'orange', eye: 'ink', tone: 'soft' } as const
    // Saved before the name: the row is made, and the name and role fill in later.
    store.saveAvatar(fox, 3)
    store.saveIdentity('Pip', 'Keeps CI green', 5)
    expect(store.getIdentity()).toEqual({
      name: 'Pip',
      role: 'Keeps CI green',
      createdAt: 3,
      avatar: fox
    })

    store.saveAvatar(null)
    expect(store.getIdentity()?.avatar).toBeNull()

    // A retired animal or an unparsable value falls back without throwing.
    const raw = (avatar: string): void => {
      db.prepare('UPDATE familiar SET avatar = ? WHERE id = 1').run(avatar)
    }
    raw(JSON.stringify({ ...fox, species: 'wyrmling' }))
    expect(store.getIdentity()?.avatar).toBeNull()
    raw('{not json')
    expect(store.getIdentity()?.avatar).toBeNull()
  })

  it('round-trips project access and its default directive, JSON columns included', () => {
    const m = projectAccess()
    const seeded = seedAccess(store, m)
    expect(store.getScope('m1')).toEqual(seeded)

    seedAccess(store, { ...m, status: 'paused', approvedAt: null, updatedAt: 2 })
    expect(store.getAccess('m1')?.status).toBe('paused')
    expect(store.getAccess('m1')?.approvedAt).toBeNull()

    seedAccess(
      store,
      projectAccess({ id: 'm2', kind: 'personal', projectRoot: null, schedule: null })
    )
    const ids = (scopes: RunScope[]): string[] => scopes.map((x) => x.access.id)
    expect(ids(store.listScopes())).toEqual(['m1', 'm2'])
    expect(ids(store.listScopes({ kind: 'personal' }))).toEqual(['m2'])
    expect(ids(store.listScopes({ status: 'paused' }))).toEqual(['m1'])
  })

  it('allows one personal access', () => {
    seedAccess(store, projectAccess({ id: 'p1', kind: 'personal', projectRoot: null }))
    expect(() =>
      seedAccess(store, projectAccess({ id: 'p2', kind: 'personal', projectRoot: null }))
    ).toThrow()
  })

  it('round-trips runs and applies patches', () => {
    seedAccess(store, projectAccess())
    const r = run()
    store.insertRun(r)
    expect(store.getRun('r1')).toEqual(r)

    const recovery = { stage: 'edit', dirtyFiles: ['src/a.ts'] }
    expect(store.updateRun('r1', { state: 'running', startedAt: 11, recovery })).toBe(true)
    expect(store.getRun('r1')).toMatchObject({ state: 'running', startedAt: 11, recovery })
    expect(store.updateRun('r1', {})).toBe(false)

    store.insertRun(run({ id: 'r2', createdAt: 12, state: 'done' }))
    expect(store.listRuns().map((x) => x.id)).toEqual(['r2', 'r1'])
    expect(store.listRuns({ states: ['running'] }).map((x) => x.id)).toEqual(['r1'])
    expect(store.listRuns({ limit: 1 }).map((x) => x.id)).toEqual(['r2'])
    expect(store.countRuns('running')).toBe(1)
  })

  it('parks running runs with a stop reason, keeping their recovery record', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run({ state: 'running', recovery: { stage: 'edit' } }))
    store.insertRun(run({ id: 'r2', state: 'queued' }))
    expect(store.parkRunning('Familiar was turned off')).toBe(1)
    expect(store.getRun('r1')).toMatchObject({
      state: 'parked',
      recovery: { stage: 'edit', stopReason: 'Familiar was turned off' }
    })
    expect(store.getRun('r2')?.state).toBe('queued')
  })

  it('caps activity rows per run and never drops other events', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run())
    store.appendRunEvent('r1', { type: 'familiar:policy', decision: 'ask' }, 0)
    for (let i = 0; i < RUN_ACTIVITY_CAP + 5; i++) {
      store.appendRunEvent('r1', { kind: 'activity', text: String(i) }, i)
      if (i === 2) store.appendRunEvent('r1', { type: 'turn:end' }, i)
    }
    const events = store.listRunEvents('r1')
    expect(events).toHaveLength(RUN_ACTIVITY_CAP + 2)
    expect(events[0].event).toEqual({ type: 'familiar:policy', decision: 'ask' })
    expect(events[1].event).toEqual({ type: 'turn:end' })
    expect(events[2].event).toEqual({ kind: 'activity', text: '5' })
    expect(events.at(-1)?.seq).toBe(RUN_ACTIVITY_CAP + 7)
  })

  it('updates a row in place under a newer rev, and an incremental read sees it', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run())
    const told: number[] = []
    store.onRunEvent = (_runId, seq) => told.push(seq)
    const call = store.appendRunEvent('r1', { kind: 'activity', callId: 'c1' }, 1)
    store.appendRunEvent('r1', { type: 'familiar:policy' }, 2)
    const rev = store.updateRunEvent('r1', call, { kind: 'activity', callId: 'c1', result: 'ok' })
    expect(rev).toBe(3)
    expect(told).toEqual([1, 2, 3])
    expect(store.listRunEvents('r1', { afterSeq: 2 })).toEqual([
      {
        runId: 'r1',
        seq: 1,
        rev: 3,
        at: 1,
        event: { kind: 'activity', callId: 'c1', result: 'ok' }
      }
    ])
    // The next append comes after the update.
    expect(store.appendRunEvent('r1', { type: 'turn:end' }, 4)).toBe(4)
    expect(store.updateRunEvent('r1', 99, {})).toBeNull()
  })

  it('returns each appended seq, tells the listener, and reads only what is newer', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run())
    const told: [string, number][] = []
    store.onRunEvent = (runId, seq) => told.push([runId, seq])
    expect(store.appendRunEvent('r1', { i: 1 }, 1)).toBe(1)
    expect(store.appendRunEvent('r1', { i: 2 }, 2)).toBe(2)
    expect(store.appendRunEvent('r1', { i: 3 }, 3)).toBe(3)
    expect(told).toEqual([
      ['r1', 1],
      ['r1', 2],
      ['r1', 3]
    ])
    expect(store.listRunEvents('r1', { afterSeq: 1 }).map((e) => e.seq)).toEqual([2, 3])
    expect(store.listRunEvents('r1', { afterSeq: 3 })).toEqual([])
  })

  it('round-trips approvals and settles a pending one once', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run())
    const a = approval()
    store.insertApproval(a)
    expect(store.getApproval('a1')).toEqual(a)

    store.addDelivery('a1', { channel: 'desktop', at: 21, ok: true })
    expect(store.getApproval('a1')?.deliveries).toEqual([{ channel: 'desktop', at: 21, ok: true }])

    expect(store.decideApproval('a1', 'approved', 30)).toBe(true)
    expect(store.decideApproval('a1', 'denied', 31)).toBe(false)
    expect(store.getApproval('a1')).toMatchObject({ status: 'approved', decidedAt: 30 })
    expect(store.listApprovals({ status: 'pending' })).toEqual([])
  })

  it('adds to the ledger per access per day', () => {
    seedAccess(store, projectAccess())
    store.addToLedger('m1', '2026-10-25', { runs: 1, spendUsd: 0.25, quotaDraw: { claude: 3 } })
    const entry = store.addToLedger('m1', '2026-10-25', { spendUsd: 0.5, quotaDraw: { claude: 2 } })
    expect(entry).toEqual({
      accessId: 'm1',
      day: '2026-10-25',
      runs: 1,
      spendUsd: 0.75,
      quotaDraw: { claude: 5 }
    })
    expect(store.getLedger('m1', '2026-10-26').spendUsd).toBe(0)
  })

  it('keeps host spend in the ledger under a key no access backs', () => {
    seedAccess(store, projectAccess())
    store.addToLedger('m1', '2026-10-25', { runs: 1 })
    store.addToLedger('host:brief', '2026-10-25', { runs: 1, spendUsd: 0.01 })
    expect(store.getLedger('host:brief', '2026-10-25').spendUsd).toBe(0.01)
    // Deleting the access still clears its rows, and only its rows.
    store.deleteAccess('m1')
    expect(store.getLedger('m1', '2026-10-25').runs).toBe(0)
    expect(store.getLedger('host:brief', '2026-10-25').runs).toBe(1)
  })

  it('lists briefs newest day first, and finds the one before a day', () => {
    store.saveBrief({ day: '2026-10-24', narrative: '', markdown: 'a', sources: [], createdAt: 1 })
    store.saveBrief({ day: '2026-10-26', narrative: '', markdown: 'c', sources: [], createdAt: 3 })
    store.saveBrief({ day: '2026-10-25', narrative: '', markdown: 'b', sources: [], createdAt: 2 })
    store.saveBrief({
      day: '2026-10-25',
      narrative: 'Prose',
      markdown: 'b',
      sources: [],
      createdAt: 2
    })
    expect(store.getBrief('2026-10-25')).toMatchObject({ narrative: 'Prose', markdown: 'b' })
    expect(store.listBriefs().map((b) => b.day)).toEqual(['2026-10-26', '2026-10-25', '2026-10-24'])
    expect(store.listBriefs(1).map((b) => b.day)).toEqual(['2026-10-26'])
    expect(store.getBriefBefore('2026-10-26')?.day).toBe('2026-10-25')
    expect(store.getBriefBefore('2026-10-24')).toBeNull()
  })

  it('cascades an access delete to its runs and approvals', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run())
    store.insertApproval(approval())
    store.addNote({ id: 'n1', accessId: 'm1', body: 'CI flakes on Mondays', createdAt: 1 })
    expect(store.deleteAccess('m1')).toBe(true)
    expect(store.getRun('r1')).toBeNull()
    expect(store.getApproval('a1')).toBeNull()
    expect(store.listNotes('m1')).toEqual([])
  })

  it('builds the inbox from pending approvals, stopped runs and today’s brief', () => {
    seedAccess(store, projectAccess())
    store.insertRun(run({ state: 'waiting-approval' }))
    store.insertRun(run({ id: 'r2', state: 'interrupted', createdAt: 15 }))
    store.insertRun(run({ id: 'r3', state: 'done', createdAt: 16 }))
    store.insertApproval(approval())
    store.saveBrief({
      day: '2026-10-25',
      narrative: '',
      markdown: '# Today',
      sources: [],
      createdAt: 30
    })
    store.saveBrief({
      day: '2026-10-24',
      narrative: '',
      markdown: '# Yesterday',
      sources: [],
      createdAt: 5
    })

    const inbox = store.listInbox('2026-10-25')
    expect(inbox.map((i) => i.id)).toEqual(['brief:2026-10-25', 'approval:a1', 'run:r2'])
    expect(inbox.find((i) => i.kind === 'run')?.actions).toEqual(['resume', 'discard', 'open'])
  })
})

describe('FamiliarAuditLog', () => {
  it('appends one JSON line per entry', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-audit-'))
    const log = new FamiliarAuditLog(path.join(dir, 'nested', 'audit.jsonl'))
    log.append({
      at: 1,
      action: 'push',
      tool: 'Bash',
      payloadHash: 'h',
      approvalId: 'a1',
      runId: 'r1',
      result: 'ok'
    })
    log.append({
      at: 2,
      action: 'open-pr',
      tool: 'Bash',
      payloadHash: 'h2',
      approvalId: null,
      runId: null,
      result: 'denied'
    })
    const lines = fs
      .readFileSync(log.file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    expect(lines).toEqual([
      {
        at: 1,
        action: 'push',
        tool: 'Bash',
        payloadHash: 'h',
        approvalId: 'a1',
        runId: 'r1',
        result: 'ok'
      },
      {
        at: 2,
        action: 'open-pr',
        tool: 'Bash',
        payloadHash: 'h2',
        approvalId: null,
        runId: null,
        result: 'denied'
      }
    ])
    fs.rmSync(dir, { recursive: true, force: true })
  })
})

describe('FamiliarHostController', () => {
  let dir: string
  let settings: FamiliarSettings
  let opened: number
  let closed: number
  let sent: [string, unknown][]

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-host-'))
    settings = {
      'familiar.enabled': false,
      'familiar.name': 'Pip',
      'familiar.role': 'Keeps CI green',
      'familiar.maxConcurrentRuns': 2,
      'familiar.defaultDailyCapUsd': 1,
      'familiar.runTimeoutMinutes': 10,
      'familiar.approvalExpiryHours': 48,
      'familiar.maxApprovalResumes': 3,
      'familiar.chain.checkTimeoutMinutes': 15,
      'familiar.chain.retries': 1,
      'familiar.chain.maxCoordinatorTurns': 0,
      'familiar.desktopNotifications': true,
      'familiar.keepAwake': true,
      'familiar.brief.enabled': true,
      'familiar.brief.time': '08:00',
      'familiar.brief.weekdays': ['mon', 'tue', 'wed', 'thu', 'fri'],
      'familiar.catalogRefresh.enabled': true,
      'familiar.linkPreviews.enabled': false,
      'familiar.summary.hostFallback': false,
      'familiar.summary.quietMinutes': 15,
      'familiar.filing.timeoutMs': 8000,
      'familiar.events.dailyCap': 10
    }
    opened = 0
    closed = 0
    sent = []
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const broadcast = (channel: string, arg: unknown): void => {
    sent.push([channel, arg])
  }

  function controller(openStoreImpl?: () => FamiliarStoreHandle): FamiliarHostController {
    const openStoreDefault = (): FamiliarStoreHandle => {
      opened++
      const { db, store } = openStore(path.join(dir, 'familiar.db'))
      return {
        store,
        close: () => {
          closed++
          db.close()
        }
      }
    }
    return new FamiliarHostController(
      () =>
        new FamiliarHost({
          executors: {} as never,
          usage: {} as never,
          secrets: {} as never,
          git: {} as never,
          bindings: {} as never,
          readCard: () => null,
          readBoard: () => null,
          readWorkstream: () => null,
          isClaimedByOther: () => false,
          onBroadcast: () => () => {},
          broadcast,
          openStore: openStoreImpl ?? openStoreDefault,
          auditFile: path.join(dir, 'audit.jsonl'),
          settings: () => settings,
          today: () => '2026-10-25'
        }),
      () => settings,
      broadcast
    )
  }

  it('constructs nothing while familiar.enabled is off', () => {
    const c = controller()
    c.apply()
    expect(c.host).toBeNull()
    expect(opened).toBe(0)
    expect(c.status()).toMatchObject({ enabled: false, running: false, activeRuns: 0 })
  })

  it('starts on enable and disposes on disable, parking runs and keeping the store', async () => {
    const c = controller()
    settings['familiar.enabled'] = true
    c.apply()
    const host = c.host
    expect(host).not.toBeNull()
    expect(opened).toBe(1)
    expect(host!.store.getIdentity()?.name).toBe('Pip')
    expect(c.status()).toMatchObject({ enabled: true, running: true, name: 'Pip' })
    // Topics go out once the tick ends.
    await Promise.resolve()
    expect(sent).toContainEqual([FAMILIAR_IPC.changed, { topic: 'status' }])

    seedAccess(host!.store, projectAccess())
    host!.store.insertRun(run({ state: 'running' }))

    // Another settings change while on reuses the host.
    settings['familiar.role'] = 'Keeps CI green and cards moving'
    c.apply()
    expect(c.host).toBe(host)
    expect(host!.store.getIdentity()?.role).toBe('Keeps CI green and cards moving')

    // The look rides on the status; an unknown animal is refused and changes nothing.
    expect(c.status().avatar).toBeNull()
    const owl = { species: 'owl', color: 'slate', eye: 'sky', tone: 'pastel' } as const
    expect(host!.saveAvatar(owl)).toEqual(owl)
    expect(c.status().avatar).toEqual(owl)
    expect(() => host!.saveAvatar({ ...owl, species: 'wisp' } as unknown as typeof owl)).toThrow(
      /unknown animal/
    )
    expect(c.status().avatar).toEqual(owl)

    settings['familiar.enabled'] = false
    c.apply()
    expect(c.host).toBeNull()
    // Off keeps the face it had.
    expect(c.status().avatar).toEqual(owl)
    expect(host!.isDisposed).toBe(true)
    expect(closed).toBe(1)

    // The store survives: turning it back on finds the parked run.
    settings['familiar.enabled'] = true
    c.apply()
    expect(opened).toBe(2)
    expect(c.host!.store.getRun('r1')?.state).toBe('parked')
    expect(c.host!.inbox().map((i) => i.id)).toEqual(['run:r1'])
    c.stop('quit')
  })

  it('leaves running runs alone on quit, for startup recovery', () => {
    const c = controller()
    settings['familiar.enabled'] = true
    c.apply()
    seedAccess(c.host!.store, projectAccess())
    c.host!.store.insertRun(run({ state: 'running' }))
    c.stop('quit')

    const { db, store } = openStore(path.join(dir, 'familiar.db'))
    expect(store.getRun('r1')?.state).toBe('running')
    db.close()
  })

  it('parks running runs on "Pause and quit", like Disable', () => {
    const c = controller()
    settings['familiar.enabled'] = true
    c.apply()
    seedAccess(c.host!.store, projectAccess())
    c.host!.store.insertRun(run({ state: 'running' }))
    c.stop('pause-quit')

    const { db, store } = openStore(path.join(dir, 'familiar.db'))
    expect(store.getRun('r1')).toMatchObject({
      state: 'parked',
      recovery: { stopReason: 'Paused when Kleron quit' }
    })
    db.close()
  })

  it('reports a failed start once, and retries after a toggle', () => {
    let fail = true
    const c = controller(() => {
      opened++
      if (fail) throw new Error('disk full')
      const { db, store } = openStore()
      return { store, close: () => db.close() }
    })
    settings['familiar.enabled'] = true
    c.apply()
    c.apply()
    expect(opened).toBe(1)
    expect(c.status()).toMatchObject({ enabled: true, running: false, error: 'disk full' })

    fail = false
    settings['familiar.enabled'] = false
    c.apply()
    settings['familiar.enabled'] = true
    c.apply()
    expect(c.host).not.toBeNull()
    expect(c.status().error).toBeNull()
    c.stop('quit')
  })
})

describe('FamiliarHost: the brief', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-brief-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function host(over: Partial<FamiliarHostDeps> = {}): {
    host: FamiliarHost
    sent: unknown[]
    notices: FamiliarNotice[]
  } {
    const sent: unknown[] = []
    const notices: FamiliarNotice[] = []
    const settings: FamiliarSettings = {
      'familiar.enabled': true,
      'familiar.name': 'Pip',
      'familiar.role': 'Keeps CI green',
      'familiar.maxConcurrentRuns': 2,
      'familiar.defaultDailyCapUsd': 1,
      'familiar.runTimeoutMinutes': 10,
      'familiar.approvalExpiryHours': 48,
      'familiar.maxApprovalResumes': 3,
      'familiar.chain.checkTimeoutMinutes': 15,
      'familiar.chain.retries': 1,
      'familiar.chain.maxCoordinatorTurns': 0,
      'familiar.desktopNotifications': true,
      'familiar.keepAwake': true,
      'familiar.brief.enabled': true,
      'familiar.brief.time': '08:00',
      'familiar.brief.weekdays': ['mon', 'tue', 'wed', 'thu', 'fri'],
      'familiar.catalogRefresh.enabled': true,
      'familiar.linkPreviews.enabled': false,
      'familiar.summary.hostFallback': false,
      'familiar.summary.quietMinutes': 15,
      'familiar.filing.timeoutMs': 8000,
      'familiar.events.dailyCap': 10
    }
    const h = new FamiliarHost({
      executors: {} as never,
      usage: {} as never,
      secrets: {} as never,
      git: {} as never,
      bindings: {} as never,
      readCard: () => null,
      readBoard: () => null,
      readWorkstream: () => null,
      isClaimedByOther: () => false,
      onBroadcast: () => () => {},
      broadcast: (_channel, arg) => sent.push(arg),
      openStore: () => {
        const { db, store } = openStore(path.join(dir, 'familiar.db'))
        return { store, close: () => db.close() }
      },
      auditFile: path.join(dir, 'audit.jsonl'),
      alert: (notice) => notices.push(notice),
      settings: () => settings,
      today: () => '2026-10-26',
      ...over
    })
    return { host: h, sent, notices }
  }

  it('sends each changed topic once per tick, with cards and schedules once for their sources', async () => {
    const { host: h, sent } = host()
    await Promise.resolve()
    sent.length = 0
    h.notify('runs')
    h.notify('inbox')
    h.notify('runs')
    expect(sent).toEqual([])
    await Promise.resolve()
    expect(sent).toEqual([{ topic: 'runs' }, { topic: 'cards' }, { topic: 'inbox' }])
    h.notify('status')
    h.notify('accesses')
    await Promise.resolve()
    expect(sent.slice(3)).toEqual([
      { topic: 'status' },
      { topic: 'schedules' },
      { topic: 'accesses' }
    ])
    h.dispose('quit')
  })

  it('lists every schedule source, pauses one, and deletes a recurring and a deferred request', () => {
    const { host: h } = host()
    const base = projectAccess()
    seedAccess(
      h.store,
      projectAccess({
        schedule: {
          ...base.schedule!,
          jobs: [
            ...base.schedule!.jobs,
            {
              id: 'j2',
              kind: 'request',
              text: 'Check open PRs',
              pins: [],
              weekdays: [1],
              times: ['10:00'],
              enabled: true
            }
          ]
        }
      })
    )
    const directiveId = h.store.defaultDirective('m1')!.id
    h.store.upsertCard({
      id: 'request:d1',
      kind: 'request',
      runId: null,
      accessId: 'm1',
      request: { source: 'tell', filing: { by: 'explicit', directiveId }, pins: [] },
      createdAt: 1,
      update: { at: 1, author: 'owner', headline: 'Later.' }
    })
    const at = Date.now() + 60 * 60_000
    h.store.insertDeferred({
      id: 'd1',
      requestId: 'request:d1',
      accessId: 'm1',
      directiveId,
      text: 'Later.',
      at,
      firedAt: null,
      createdAt: 1
    })
    h.start()
    try {
      const rows = h.schedules()
      expect(Object.fromEntries(rows.map((r) => [r.kind, r.sourceId]))).toEqual({
        brief: 'brief',
        upkeep: 'access:m1:job:j1',
        request: 'access:m1:job:j2',
        deferred: 'access:m1:deferred:d1'
      })
      expect(rows.find((r) => r.kind === 'deferred')).toMatchObject({
        nextAt: at,
        owner: { kind: 'directive', accessId: 'm1', directiveId, requestId: 'request:d1' }
      })
      expect(rows.find((r) => r.kind === 'request')!.nextAt).toBeGreaterThan(Date.now())

      h.pauseSchedule('brief')
      expect(h.schedules().find((r) => r.kind === 'brief')!.paused).toBe(true)
      h.resumeSchedule('brief')
      expect(h.schedules().find((r) => r.kind === 'brief')!.paused).toBe(false)

      expect(() => h.deleteSchedule('brief')).toThrow(/Settings → Familiar/)
      expect(() => h.deleteSchedule('access:m1:job:j1')).toThrow(/Upkeep step/)
      h.deleteSchedule('access:m1:job:j2')
      expect(h.store.defaultDirective('m1')!.schedule!.jobs.map((j) => j.id)).toEqual(['j1'])
      h.deleteSchedule('access:m1:deferred:d1')
      expect(h.store.listPendingDeferred()).toEqual([])
      expect(
        h
          .schedules()
          .map((r) => r.kind)
          .sort()
      ).toEqual(['brief', 'upkeep'])
    } finally {
      h.dispose('quit')
    }
  })

  it('writes the brief now, stores it and tells the panel, without a notice', async () => {
    const { host: h, sent, notices } = host()
    seedAccess(h.store, projectAccess({ status: 'active' }))
    const brief = await h.generateBrief('manual')
    expect(brief.day).toBe('2026-10-26')
    expect(h.store.getBrief('2026-10-26')?.markdown).toBe(brief.markdown)
    expect(h.inbox().map((i) => i.id)).toEqual(['brief:2026-10-26'])
    expect(sent).toContainEqual({ topic: 'briefs' })
    expect(sent).toContainEqual({ topic: 'inbox' })
    expect(notices).toEqual([])
    h.dispose('quit')
  })

  it('raises the toast-marked report notice for a scheduled brief', async () => {
    const { host: h, notices } = host()
    await h.generateBrief('schedule')
    expect(notices).toEqual([
      {
        kind: 'report',
        toast: true,
        title: 'Pip: brief ready',
        body: 'The brief for 2026-10-26 is in the Brief tab.',
        itemId: 'brief:2026-10-26',
        push: 'brief',
        connector: 'brief',
        waiting: { approvals: 0, parked: 0 }
      }
    ])
    h.dispose('quit')
  })

  it("keeps a notice off push and the chat app when its access's channels leave them out", () => {
    const { host: h, notices } = host()
    seedAccess(h.store, projectAccess({ id: 'mA', status: 'active', channels: ['desktop'] }))
    seedAccess(
      h.store,
      projectAccess({
        id: 'mB',
        projectRoot: '/projB',
        status: 'active',
        channels: ['desktop', 'push']
      })
    )
    seedAccess(
      h.store,
      projectAccess({
        id: 'mC',
        projectRoot: '/projC',
        status: 'active',
        channels: ['desktop', 'connector']
      })
    )
    const raise = (accessId: string, over: Partial<FamiliarNotice> = {}): void =>
      (h as unknown as { alert(n: FamiliarNotice): void }).alert({
        kind: 'approval',
        title: 'Pip needs your approval',
        body: 'Push',
        push: 'approval',
        accessId,
        ...over
      })
    raise('mA', { connector: 'approval' })
    raise('mB')
    raise('mC')
    expect(notices[0]).not.toHaveProperty('push')
    expect(notices[0]).not.toHaveProperty('connector')
    expect(notices[0]).not.toHaveProperty('waiting')
    expect(notices[1]).toMatchObject({ push: 'approval', waiting: { approvals: 0, parked: 0 } })
    expect(notices[1]).not.toHaveProperty('connector')
    expect(notices[2]).toMatchObject({
      connector: 'approval',
      waiting: { approvals: 0, parked: 0 }
    })
    expect(notices[2]).not.toHaveProperty('push')
    h.dispose('quit')
  })

  it('sends an away notice to the chat app only when on, its event is on and the access keeps it', async () => {
    const sent: string[] = []
    const config = {
      enabled: true,
      provider: 'discord' as const,
      detail: 'counts' as const,
      allowApprove: true,
      events: { approval: true, parked: false, finished: true, brief: true }
    }
    let h: FamiliarHost | null = null
    const made = host({
      alert: (notice) => deliverConnector(notice, h!.connectors),
      connector: {
        settings: () => config,
        coalesceMs: 0,
        createAdapter: (provider) => ({
          provider,
          start: async () => {},
          stop: async () => {},
          send: async (msg) => {
            sent.push(msg.title)
            return { provider, channelId: 'c1', messageId: String(sent.length) }
          },
          edit: async () => {},
          status: () => ({ state: 'connected' })
        })
      }
    })
    h = made.host
    seedAccess(h.store, projectAccess({ id: 'mA', status: 'active', channels: ['desktop'] }))
    seedAccess(
      h.store,
      projectAccess({
        id: 'mB',
        projectRoot: '/projB',
        status: 'active',
        channels: ['desktop', 'connector']
      })
    )
    h.store.saveConnectorBinding({
      provider: 'discord',
      channelId: 'c1',
      ownerUserId: 'u1',
      pairedAt: 1
    })
    await h.connectors!.sync()
    const raise = (title: string, push: FamiliarNotice['push'], accessId: string): void =>
      (h as unknown as { alert(n: FamiliarNotice): void }).alert({
        kind: 'approval',
        title,
        body: '',
        push,
        accessId
      })
    raise('kept off by the access', 'approval', 'mA')
    raise('sent', 'approval', 'mB')
    raise('event switched off', 'parked', 'mB')
    config.enabled = false
    raise('connector off', 'approval', 'mB')
    await new Promise((r) => setTimeout(r, 0))
    expect(sent).toEqual(['sent'])
    h.dispose('quit')
  })

  it("opens the day's brief as a pinned request, and a rewrite lands on the same thread (P2)", async () => {
    const { host: h } = host()
    seedAccess(h.store, projectAccess({ status: 'active' }))
    const origin = { schedule: { sourceId: 'brief', slotAt: 5, catchUp: true } }
    const brief = await h.generateBrief('schedule', origin)
    const id = briefRequestId('2026-10-26')
    const [card] = h.cards()
    expect(card).toMatchObject({
      id,
      kind: 'request',
      pinned: true,
      item: { kind: 'brief', brief: { day: '2026-10-26' } },
      request: { source: 'schedule', origin, digest: { day: '2026-10-26' } }
    })
    expect(card.updates).toMatchObject([
      { author: 'host', headline: 'Catch-up: Brief for 2026-10-26', body: brief.narrative.trim() }
    ])
    // No legacy digest card, and no model turn until you reply.
    expect(h.store.getCard('brief:2026-10-26')).toBeNull()
    expect(h.store.listRuns({ requestId: id })).toEqual([])

    h.markCardRead(id)
    expect(h.cards()[0].pinned).toBe(false)
    await h.generateBrief('manual')
    expect(h.store.getCard(id)!.updates).toHaveLength(2)
    h.dispose('quit')
  })

  it('joins a second request while a brief is being written', async () => {
    let release!: () => void
    const summarize = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          release = () => resolve(null)
        })
    )
    const { host: h } = host({ summarize })
    seedAccess(h.store, projectAccess({ status: 'active' }))
    const first = h.generateBrief('manual')
    const second = h.generateBrief('manual')
    await vi.waitFor(() => expect(summarize).toHaveBeenCalledTimes(1))
    release()
    expect(await second).toBe(await first)
    h.dispose('quit')
  })
})
