// The Familiar store's data migrations. Each test seeds rows in the shape an
// older install wrote, so the tables and columns before 021_project_access.sql
// carry their old names here: `mandates`, and `mandate_id` on every table that
// points at one.

import { afterEach, describe, expect, it } from 'vitest'
import { FamiliarStore, type FamiliarDb } from '../store'
import { migrate, open } from './storeHarness'

const closers: (() => void)[] = []

afterEach(() => {
  while (closers.length) closers.pop()!()
})

function openDb(): ReturnType<typeof open> {
  const db = open()
  closers.push(() => db.close())
  return db
}

const storeOf = (db: ReturnType<typeof open>): FamiliarStore =>
  new FamiliarStore(db as unknown as FamiliarDb)

const ALLOWANCE = '{"runsPerDay":2,"runTimeoutMinutes":0,"dailyCapUsd":1}'

describe('002_schedule_state migration', () => {
  it("turns P1's weekdays/times schedule into one with an empty jobs list", () => {
    const db = openDb()
    migrate(db, '001_familiar.sql')
    db.prepare(
      `INSERT INTO mandates (id, name, kind, status, schedule, allowance, created_at, updated_at)
       VALUES ('m1', 'Old', 'project', 'active', ?, '{}', 1, 1)`
    ).run(
      JSON.stringify({
        timezone: 'Europe/Berlin',
        weekdays: [1, 2, 3, 4, 5],
        times: ['09:00'],
        workingHours: null,
        quietPeriods: [],
        offerCatchUp: false
      })
    )
    // Through the rest, so the store reads it from the directive 018 moved it to.
    migrate(db)
    expect(storeOf(db).getScope('m1')?.directive.schedule).toEqual({
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    })
  })
})

describe('007_chains migration', () => {
  it('keeps notes written before it, and they still reach the access’s prompt', () => {
    const db = openDb()
    migrate(db, '006_mandate_agent.sql')
    db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, allowance, created_at, updated_at)
       VALUES ('m1', 'Kleron', 'project', '/repo', 'active', '{}', 1, 1)`
    ).run()
    db.prepare(
      `INSERT INTO notes (id, mandate_id, body, created_at) VALUES ('n1', 'm1', 'CI flakes', 5)`
    ).run()
    migrate(db)
    const store = storeOf(db)
    expect(store.listNotes('m1')).toEqual([
      { id: 'n1', accessId: 'm1', body: 'CI flakes', createdAt: 5 }
    ])
    // The access gains an empty checks list and no human labels.
    const access = store.getAccess('m1')
    expect(access?.checks).toEqual([])
    expect(access?.humanLabels).toBeUndefined()
  })
})

describe('018_directives migration', () => {
  it('splits each mandate into its access and a default directive, and backfills runs', () => {
    const db = openDb()
    migrate(db, '017_familiar_avatar.sql')
    const insert = db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, body, schedule, allowance,
         policy_overrides, approved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, '${ALLOWANCE}', '{"push":"never"}', 5, 1, 1)`
    )
    const schedule = {
      timezone: 'UTC',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    }
    insert.run('m1', 'Kleron', 'project', '/repo', 'Keep CI green.', JSON.stringify(schedule))
    insert.run('p1', 'Me', 'personal', null, 'Inbox zero.', null)
    db.prepare(
      `INSERT INTO runs (id, mandate_id, run_trigger, state, created_at) VALUES ('r1', 'm1', 'goal', 'done', 1)`
    ).run()
    db.prepare(
      `INSERT INTO ownerships (id, mandate_id, project_root, workstream, status, created_at)
       VALUES ('o1', 'm1', '/repo', 'WS1', 'active', 1)`
    ).run()
    migrate(db)
    const store = storeOf(db)

    expect(store.getAccess('m1')).toMatchObject({
      name: 'Kleron',
      status: 'active',
      tierOverrides: { push: 'never' },
      allowance: { runsPerDay: 2, dailyCapUsd: 1 },
      approvedAt: 5
    })
    expect(store.listDirectives('m1')).toEqual([
      expect.objectContaining({
        id: 'dir_m1',
        name: 'Kleron',
        status: 'live',
        isDefault: true,
        body: 'Keep CI green.',
        schedule
      })
    ])
    expect(store.getDirective('dir_p1')).toMatchObject({
      name: 'Sidekick',
      body: 'Inbox zero.',
      isDefault: true,
      status: 'live'
    })
    expect(store.getRun('r1')!.directiveId).toBe('dir_m1')
    expect(store.getOwnership('o1')!.directiveId).toBe('dir_m1')
  })
})

describe('019_requests migration', () => {
  it('turns each Tell steer card into a single-turn request, and backfills its run', () => {
    const db = openDb()
    migrate(db, '018_directives.sql')
    db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, body, allowance, created_at, updated_at)
       VALUES ('p1', 'Me', 'personal', NULL, 'active', '', '${ALLOWANCE}', 1, 1)`
    ).run()
    db.prepare(
      `INSERT INTO runs (id, mandate_id, directive_id, run_trigger, state, created_at)
       VALUES ('r1', 'p1', 'dir_p1', 'steer', 'done', 1), ('r2', 'p1', 'dir_p1', 'goal', 'done', 1)`
    ).run()
    const card = db.prepare(
      `INSERT INTO familiar_cards (id, kind, run_id, mandate_id, updates, created_at, updated_at)
       VALUES (?, ?, ?, 'p1', '[{"at":1,"author":"host","headline":"You told Pip: “Hi”"}]', 1, 1)`
    )
    card.run('run:r1', 'steer', 'r1')
    card.run('run:r2', 'run', 'r2')
    migrate(db)
    const store = storeOf(db)

    expect(store.getCard('run:r1')).toMatchObject({
      kind: 'request',
      request: { source: 'tell', filing: { by: 'default', directiveId: 'dir_p1' }, pins: [] }
    })
    expect(store.getCard('run:r2')).toMatchObject({ kind: 'run' })
    expect(store.getCard('run:r2')!.request).toBeUndefined()
    expect(store.getRun('r1')!.requestId).toBe('run:r1')
    expect(store.getRun('r2')!.requestId).toBeUndefined()
  })
})

describe('021_project_access migration', () => {
  /** An install as 020 left it: one project and its runs, chain, notes, spend, cards and jobs. */
  function seedOldInstall(): ReturnType<typeof open> {
    const db = openDb()
    migrate(db, '020_filing_log.sql')
    db.exec(`
      INSERT INTO mandates (id, name, kind, project_root, status, body, allowance,
        policy_overrides, checks, approved_at, created_at, updated_at)
      VALUES ('m1', 'Kleron', 'project', '/repo', 'active', '', '${ALLOWANCE}',
        '{"push":"never"}', '["npm run lint"]', 5, 1, 1);
      INSERT INTO directives (id, access_id, name, body, status, is_default, schedule,
        approved_at, created_at, updated_at)
      VALUES ('dir_m1', 'm1', 'Kleron', 'Keep CI green.', 'live', 1, NULL, 5, 1, 1),
        ('d2', 'm1', 'Docs', 'Only docs.', 'live', 0, NULL, NULL, 2, 2);
      INSERT INTO goals (id, mandate_id, title, status, created_at, updated_at)
      VALUES ('g1', 'm1', 'Ship it', 'open', 1, 1);
      INSERT INTO runs (id, mandate_id, directive_id, run_trigger, state, cost_usd, recovery,
        created_at)
      VALUES ('r1', 'm1', 'dir_m1', 'goal', 'done', 0.5, NULL, 1),
        ('r2', 'm1', 'd2', 'steer', 'done', 0,
          '{"stage":"done","supervise":{"text":"Hi","scope":{"mandateId":"m1"}}}', 2);
      INSERT INTO ownerships (id, mandate_id, directive_id, project_root, workstream, status,
        created_at)
      VALUES ('o1', 'm1', 'dir_m1', '/repo', 'WS1', 'active', 1);
      INSERT INTO chains (id, ownership_id, base, phase_branch, status, created_at)
      VALUES ('c1', 'o1', '{"branch":"main","sha":"abc"}', 'familiar/ws1', 'running', 1);
      INSERT INTO notes (id, mandate_id, body, created_at) VALUES ('n1', 'm1', 'CI flakes', 5);
      INSERT INTO ledger (mandate_id, day, runs, spend_usd)
      VALUES ('m1', '2026-10-30', 2, 0.5), ('d2', '2026-10-30', 1, 0.25),
        ('host:brief', '2026-10-30', 1, 0.01);
      INSERT INTO upkeep_findings (mandate_id, template_id, key, severity, title, first_seen,
        last_seen)
      VALUES ('m1', 'doc-drift', 'k1', 'warn', 'Stale doc', 1, 1);
      INSERT INTO familiar_cards (id, kind, run_id, mandate_id, proposal, updates, created_at,
        updated_at)
      VALUES ('run:r1', 'run', 'r1', 'm1', NULL, '[]', 1, 1),
        ('proposal:1', 'proposal', NULL, 'm1',
          '{"target":{"kind":"mandate","id":"dir_m1"},"before":{},"after":{},"effect":"tighten","status":"applied"}',
          '[]', 1, 1),
        ('catch-up:mandate:m1:job:j1', 'catch-up', NULL, 'm1', NULL, '[]', 1, 1);
      INSERT INTO briefs (day, markdown, sources, created_at)
      VALUES ('2026-10-30', '# Brief', '[{"kind":"mandate","id":"m1"}]', 1);
      INSERT INTO schedule_state (source_id, label) VALUES ('mandate:m1:job:j1', 'Doc drift');
    `)
    return db
  }

  it('renames the tables and columns in place, keeping every row', () => {
    const db = seedOldInstall()
    migrate(db)
    const store = storeOf(db)

    expect(store.listAccesses()).toEqual([
      expect.objectContaining({
        id: 'm1',
        name: 'Kleron',
        status: 'active',
        tierOverrides: { push: 'never' },
        checks: ['npm run lint'],
        approvedAt: 5
      })
    ])
    expect(store.listDirectives('m1').map((d) => [d.id, d.body])).toEqual([
      ['dir_m1', 'Keep CI green.'],
      ['d2', 'Only docs.']
    ])
    expect(store.listGoals('m1').map((g) => g.id)).toEqual(['g1'])
    expect(store.listRuns({ accessId: 'm1' }).map((r) => [r.id, r.directiveId])).toEqual([
      ['r2', 'd2'],
      ['r1', 'dir_m1']
    ])
    expect(store.getRun('r2')!.recovery?.supervise?.scope).toEqual({ accessId: 'm1' })
    expect(store.listOwnerships({ accessId: 'm1' }).map((o) => o.id)).toEqual(['o1'])
    expect(store.getChain('c1')?.ownershipId).toBe('o1')
    expect(store.listNotes('m1').map((n) => n.body)).toEqual(['CI flakes'])
    expect(store.getLedger('m1', '2026-10-30')).toMatchObject({ runs: 2, spendUsd: 0.5 })
    expect(store.getLedger('d2', '2026-10-30')).toMatchObject({ spendUsd: 0.25 })
    expect(store.listOpenUpkeepFindings('m1', 'doc-drift').map((f) => f.key)).toEqual(['k1'])
    expect(store.getCard('run:r1')?.accessId).toBe('m1')
    expect(store.getCard('proposal:1')?.proposal?.target).toEqual({
      kind: 'directive',
      id: 'dir_m1'
    })
    expect(store.getCard('catch-up:access:m1:job:j1')).not.toBeNull()
    expect(store.getBrief('2026-10-30')?.sources).toEqual([{ kind: 'access', id: 'm1' }])
    expect(store.getScheduleState('access:m1:job:j1')?.label).toBe('Doc drift')
  })

  it('keeps the cascades: deleting an access takes its rows and its ledger, not the host’s', () => {
    const db = seedOldInstall()
    migrate(db)
    const store = storeOf(db)

    expect(store.deleteAccess('m1')).toBe(true)
    expect(store.listDirectives()).toEqual([])
    expect(store.listRuns({})).toEqual([])
    expect(store.getOwnership('o1')).toBeNull()
    expect(store.getChain('c1')).toBeNull()
    expect(store.listNotes('m1')).toEqual([])
    expect(store.getLedger('m1', '2026-10-30').spendUsd).toBe(0)
    expect(store.getLedger('d2', '2026-10-30').spendUsd).toBe(0)
    expect(store.getLedger('host:brief', '2026-10-30').spendUsd).toBe(0.01)
  })
})

describe('023_drop_run_window migration', () => {
  it('drops the run window, so an ownership that ran in working hours runs at any time', () => {
    const db = openDb()
    migrate(db, '022_trusted_mcp.sql')
    db.exec(`
      INSERT INTO project_access (id, name, kind, project_root, status, body, allowance,
        created_at, updated_at)
      VALUES ('a1', 'Kleron', 'project', '/repo', 'active', '', '${ALLOWANCE}', 1, 1);
      INSERT INTO ownerships (id, access_id, directive_id, project_root, workstream, run_window,
        cap_usd, status, created_at)
      VALUES ('o1', 'a1', 'dir_a1', '/repo', 'WS31', 'working-hours', 2.5, 'active', 1);
    `)
    migrate(db)

    const columns = db.prepare('PRAGMA table_info(ownerships)').all() as { name: string }[]
    expect(columns.map((c) => c.name)).not.toContain('run_window')
    const ownership = storeOf(db).getOwnership('o1')
    expect(ownership).toMatchObject({ workstream: 'WS31', capUsd: 2.5, status: 'active' })
    expect(ownership).not.toHaveProperty('runWindow')
  })
})

describe('024_brief_narrative migration', () => {
  it('keeps an older brief whole, with an empty narrative', () => {
    const db = openDb()
    migrate(db, '023_drop_run_window.sql')
    db.exec(`
      INSERT INTO briefs (day, markdown, sources, created_at)
      VALUES ('2026-10-29', '# Brief for 2026-10-29', '[]', 1);
    `)
    migrate(db)

    expect(storeOf(db).getBrief('2026-10-29')).toMatchObject({
      narrative: '',
      markdown: '# Brief for 2026-10-29'
    })
  })
})

describe('029_connectors migration', () => {
  it('sends every access to the chat app, once, keeping its other channels', () => {
    const db = openDb()
    migrate(db, '028_push_channel.sql')
    db.exec(`
      INSERT INTO project_access (id, name, kind, project_root, status, body, allowance,
        channels, created_at, updated_at)
      VALUES ('a1', 'Kleron', 'project', '/repo', 'active', '', '${ALLOWANCE}',
        '["desktop","push"]', 1, 1),
        ('a2', 'Quiet', 'project', '/quiet', 'active', '', '${ALLOWANCE}', '["desktop"]', 1, 1),
        ('a3', 'Both', 'project', '/both', 'active', '', '${ALLOWANCE}',
        '["desktop","connector"]', 1, 1);
    `)
    migrate(db)

    const store = storeOf(db)
    expect(store.getAccess('a1')?.channels).toEqual(['desktop', 'push', 'connector'])
    expect(store.getAccess('a2')?.channels).toEqual(['desktop', 'connector'])
    expect(store.getAccess('a3')?.channels).toEqual(['desktop', 'connector'])
  })
})
