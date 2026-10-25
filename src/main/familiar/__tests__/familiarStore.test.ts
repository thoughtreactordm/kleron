import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { FamiliarStore, RUN_EVENT_CAP, type FamiliarDb } from '../store'
import { FamiliarAuditLog } from '../audit'
import {
  FamiliarHost,
  FamiliarHostController,
  type FamiliarSettings,
  type FamiliarStoreHandle
} from '../FamiliarHost'
import { FAMILIAR_IPC, type Approval, type Mandate, type Run } from '../../../shared/familiar/types'

const familiarSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

const TABLES = [
  'familiar',
  'mandates',
  'goals',
  'runs',
  'run_events',
  'approvals',
  'notes',
  'ledger',
  'briefs'
]

// better-sqlite3 is built for Electron's ABI, so the store runs on node:sqlite
// here. applyMigrations also needs better-sqlite3's `transaction`; this shim
// gives it one over BEGIN/COMMIT.
function open(file = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys = ON')
  return db
}

function migrate(db: DatabaseSync): void {
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
  }
  applyMigrations(shim as unknown as Database.Database, familiarSql)
}

function openStore(file?: string): { db: DatabaseSync; store: FamiliarStore } {
  const db = open(file)
  migrate(db)
  return { db, store: new FamiliarStore(db as unknown as FamiliarDb) }
}

function mandate(over: Partial<Mandate> = {}): Mandate {
  return {
    id: 'm1',
    name: 'Kleron upkeep',
    kind: 'project',
    projectRoot: '/repo',
    status: 'active',
    body: '# Goals\n- keep CI green',
    schedule: {
      timezone: 'Europe/Berlin',
      weekdays: [1, 2, 3, 4, 5],
      times: ['09:00'],
      workingHours: { start: '09:00', end: '18:00' },
      quietPeriods: [{ start: '12:00', end: '13:00' }],
      offerCatchUp: false
    },
    allowance: { runsPerDay: 4, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    routingProfile: null,
    tierOverrides: { push: 'auto-report' },
    channels: ['desktop'],
    approvedAt: 100,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

function run(over: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    mandateId: 'm1',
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
    store.saveMandate(mandate())
    const before = db.prepare('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number }
    migrate(db)
    const after = db.prepare('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number }
    expect(after.n).toBe(before.n)
    expect(store.getMandate('m1')).not.toBeNull()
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
      createdAt: 5
    })
  })

  it('round-trips mandates, JSON columns included', () => {
    const m = mandate()
    store.saveMandate(m)
    expect(store.getMandate('m1')).toEqual(m)

    store.saveMandate({ ...m, status: 'paused', approvedAt: null, updatedAt: 2 })
    expect(store.getMandate('m1')?.status).toBe('paused')
    expect(store.getMandate('m1')?.approvedAt).toBeNull()

    store.saveMandate(mandate({ id: 'm2', kind: 'personal', projectRoot: null, schedule: null }))
    expect(store.listMandates().map((x) => x.id)).toEqual(['m1', 'm2'])
    expect(store.listMandates({ kind: 'personal' }).map((x) => x.id)).toEqual(['m2'])
    expect(store.listMandates({ status: 'paused' }).map((x) => x.id)).toEqual(['m1'])
  })

  it('allows one personal mandate', () => {
    store.saveMandate(mandate({ id: 'p1', kind: 'personal', projectRoot: null }))
    expect(() =>
      store.saveMandate(mandate({ id: 'p2', kind: 'personal', projectRoot: null }))
    ).toThrow()
  })

  it('round-trips runs and applies patches', () => {
    store.saveMandate(mandate())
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
    store.saveMandate(mandate())
    store.insertRun(run({ state: 'running', recovery: { stage: 'edit' } }))
    store.insertRun(run({ id: 'r2', state: 'queued' }))
    expect(store.parkRunning('Familiar was turned off')).toBe(1)
    expect(store.getRun('r1')).toMatchObject({
      state: 'parked',
      recovery: { stage: 'edit', stopReason: 'Familiar was turned off' }
    })
    expect(store.getRun('r2')?.state).toBe('queued')
  })

  it('caps run events per run', () => {
    store.saveMandate(mandate())
    store.insertRun(run())
    for (let i = 0; i < RUN_EVENT_CAP + 5; i++) store.appendRunEvent('r1', { i }, i)
    const events = store.listRunEvents('r1')
    expect(events).toHaveLength(RUN_EVENT_CAP)
    expect(events[0].event).toEqual({ i: 5 })
    expect(events.at(-1)?.seq).toBe(RUN_EVENT_CAP + 5)
  })

  it('round-trips approvals and settles a pending one once', () => {
    store.saveMandate(mandate())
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

  it('adds to the ledger per mandate per day', () => {
    store.saveMandate(mandate())
    store.addToLedger('m1', '2026-10-25', { runs: 1, spendUsd: 0.25, quotaDraw: { claude: 3 } })
    const entry = store.addToLedger('m1', '2026-10-25', { spendUsd: 0.5, quotaDraw: { claude: 2 } })
    expect(entry).toEqual({
      mandateId: 'm1',
      day: '2026-10-25',
      runs: 1,
      spendUsd: 0.75,
      quotaDraw: { claude: 5 }
    })
    expect(store.getLedger('m1', '2026-10-26').spendUsd).toBe(0)
  })

  it('cascades a mandate delete to its runs and approvals', () => {
    store.saveMandate(mandate())
    store.insertRun(run())
    store.insertApproval(approval())
    store.addNote({ id: 'n1', mandateId: 'm1', body: 'CI flakes on Mondays', createdAt: 1 })
    expect(store.deleteMandate('m1')).toBe(true)
    expect(store.getRun('r1')).toBeNull()
    expect(store.getApproval('a1')).toBeNull()
    expect(store.listNotes('m1')).toEqual([])
  })

  it('builds the inbox from pending approvals, stopped runs and today’s brief', () => {
    store.saveMandate(mandate())
    store.insertRun(run({ state: 'waiting-approval' }))
    store.insertRun(run({ id: 'r2', state: 'interrupted', createdAt: 15 }))
    store.insertRun(run({ id: 'r3', state: 'done', createdAt: 16 }))
    store.insertApproval(approval())
    store.saveBrief({ day: '2026-10-25', markdown: '# Today', sources: [], createdAt: 30 })
    store.saveBrief({ day: '2026-10-24', markdown: '# Yesterday', sources: [], createdAt: 5 })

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
      payloadHash: 'h',
      approvalId: 'a1',
      runId: 'r1',
      result: 'ok'
    })
    log.append({
      at: 2,
      action: 'open-pr',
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
      { at: 1, action: 'push', payloadHash: 'h', approvalId: 'a1', runId: 'r1', result: 'ok' },
      {
        at: 2,
        action: 'open-pr',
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
      'familiar.runTimeoutMinutes': 10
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
          worktrees: {} as never,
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

  it('starts on enable and disposes on disable, parking runs and keeping the store', () => {
    const c = controller()
    settings['familiar.enabled'] = true
    c.apply()
    const host = c.host
    expect(host).not.toBeNull()
    expect(opened).toBe(1)
    expect(host!.store.getIdentity()?.name).toBe('Pip')
    expect(c.status()).toMatchObject({ enabled: true, running: true, name: 'Pip' })
    expect(sent).toContainEqual([FAMILIAR_IPC.changed, { topic: 'status' }])

    host!.store.saveMandate(mandate())
    host!.store.insertRun(run({ state: 'running' }))

    // Another settings change while on reuses the host.
    settings['familiar.role'] = 'Keeps CI green and cards moving'
    c.apply()
    expect(c.host).toBe(host)
    expect(host!.store.getIdentity()?.role).toBe('Keeps CI green and cards moving')

    settings['familiar.enabled'] = false
    c.apply()
    expect(c.host).toBeNull()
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
    c.host!.store.saveMandate(mandate())
    c.host!.store.insertRun(run({ state: 'running' }))
    c.stop('quit')

    const { db, store } = openStore(path.join(dir, 'familiar.db'))
    expect(store.getRun('r1')?.state).toBe('running')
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
