import { describe, expect, it } from 'vitest'
import type {
  DirectiveInput,
  MandateInput,
  ProjectAccessInput
} from '../../../shared/familiar/types'
import {
  approveDirective,
  approveMandate,
  deleteDirective,
  pauseMandates,
  resumeMandates,
  reviseMandate,
  saveDirective,
  saveMandate,
  saveProjectAccess,
  setDefaultDirective
} from '../mandates'
import { migrate, open } from './storeHarness'
import { FamiliarStore, type FamiliarDb } from '../store'
import { openStore } from './storeHarness'

function input(over: Partial<MandateInput> = {}): MandateInput {
  return {
    name: 'Kleron upkeep',
    projectRoot: '/repo',
    body: '## Goals\n\nlabel:familiar',
    allowance: { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 },
    routingProfile: null,
    tierOverrides: {},
    ...over
  }
}

function setup(): {
  store: ReturnType<typeof openStore>['store']
  save: (over?: Partial<MandateInput>) => ReturnType<typeof saveMandate>
} {
  const { store } = openStore()
  let n = 0
  let now = 1_000
  const save = (over: Partial<MandateInput> = {}): ReturnType<typeof saveMandate> =>
    saveMandate(store, input(over), { now: now++, mintId: () => `m${++n}` })
  return { store, save }
}

describe('mandate lifecycle (spec-familiar §7)', () => {
  it('creates a project mandate as an unapproved draft', () => {
    const { store, save } = setup()
    const m = save({ name: '  Upkeep  ' })
    expect(m).toMatchObject({
      id: 'm1',
      name: 'Upkeep',
      kind: 'project',
      status: 'draft',
      approvedAt: null,
      schedule: null,
      channels: ['desktop']
    })
    expect(store.getMandate('m1')).toEqual(m)
  })

  it('rejects a blank name, a relative root and a negative allowance', () => {
    const { save } = setup()
    expect(() => save({ name: ' ' })).toThrow(/name/)
    expect(() => save({ projectRoot: 'repo' })).toThrow(/absolute/)
    expect(() =>
      save({ allowance: { runsPerDay: -1, runTimeoutMinutes: 0, dailyCapUsd: 0 } })
    ).toThrow(/negative/)
  })

  it('refuses overrides on the fixed classes and drops ones equal to the default', () => {
    const { save } = setup()
    expect(() => save({ tierOverrides: { money: 'auto' } })).toThrow(/fixed/)
    expect(() => save({ tierOverrides: { config: 'never' } })).toThrow(/fixed/)
    expect(() => save({ tierOverrides: { unknown: 'auto' } })).toThrow(/fixed/)
    expect(save({ tierOverrides: { push: 'ask', merge: 'never' } }).tierOverrides).toEqual({
      merge: 'never'
    })
  })

  it('approves a draft into an active mandate', () => {
    const { store, save } = setup()
    save()
    const m = approveMandate(store, 'm1', 5_000)
    expect(m).toMatchObject({ status: 'active', approvedAt: 5_000 })
  })

  it('sends an approved mandate back to draft when its schedule, allowance, tiers or project change', () => {
    const { store, save } = setup()
    save()
    approveMandate(store, 'm1', 5_000)

    const renamed = save({ id: 'm1', name: 'Renamed', body: 'new brief', routingProfile: 'fast' })
    expect(renamed).toMatchObject({ status: 'active', approvedAt: 5_000 })

    for (const change of [
      { allowance: { runsPerDay: 9, runTimeoutMinutes: 0, dailyCapUsd: 0 } },
      { tierOverrides: { push: 'auto' as const } },
      { projectRoot: '/elsewhere' },
      {
        schedule: {
          timezone: 'Europe/Berlin',
          workingHours: { start: '09:00', end: '17:00' },
          quietPeriods: [],
          offerCatchUp: true,
          jobs: []
        }
      }
    ]) {
      approveMandate(store, 'm1', 6_000)
      expect(save({ id: 'm1', ...change })).toMatchObject({ status: 'draft', approvedAt: null })
    }
  })

  it('keeps a mandate’s checks in order, and re-approves a change to them (WS31-41)', () => {
    const { store, save } = setup()
    expect(save().checks).toEqual([])
    const m = save({ id: 'm1', checks: [' npm run lint ', '', 'npm run typecheck'] })
    expect(m.checks).toEqual(['npm run lint', 'npm run typecheck'])
    approveMandate(store, 'm1', 5_000)

    // Omitted keeps them; the same list needs no approval.
    expect(save({ id: 'm1' })).toMatchObject({ status: 'active', checks: m.checks })
    expect(save({ id: 'm1', checks: [...m.checks] }).status).toBe('active')
    // Reordered, added or removed, the host would run something new.
    for (const checks of [['npm run typecheck', 'npm run lint'], ['npm run lint'], []]) {
      approveMandate(store, 'm1', 6_000)
      expect(save({ id: 'm1', checks })).toMatchObject({ status: 'draft', checks })
    }
  })

  it('refuses checks that repeat, span lines, or run long', () => {
    const { save } = setup()
    expect(() => save({ checks: ['npm test', 'npm test '] })).toThrow(/twice/)
    expect(() => save({ checks: ['npm test\nrm -rf /'] })).toThrow(/one line/)
    expect(() => save({ checks: ['x'.repeat(501)] })).toThrow(/at most 500/)
    expect(() => save({ checks: Array.from({ length: 11 }, (_, i) => `c${i}`) })).toThrow(/10/)
  })

  it('bills a new mandate subscription-then-credits, and re-approves a billing change (WS31-25)', () => {
    const { store, save } = setup()
    expect(save().allowance.claudeBilling).toBe('overflow')
    approveMandate(store, 'm1', 5_000)

    // An edit that leaves billing out keeps it, and stays approved.
    expect(save({ id: 'm1', name: 'Renamed' })).toMatchObject({
      status: 'active',
      allowance: { claudeBilling: 'overflow' }
    })
    const allowance = { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 }
    expect(save({ id: 'm1', allowance: { ...allowance, claudeBilling: 'api' } })).toMatchObject({
      status: 'draft',
      approvedAt: null,
      allowance: { claudeBilling: 'api' }
    })
    expect(() => save({ allowance: { ...allowance, claudeBilling: 'credits' as never } })).toThrow(
      /Unknown Claude billing/
    )
  })

  it('picks an agent per mandate and per job, and re-approves a change (WS31-26)', () => {
    const { store, save } = setup()
    expect(save().agent).toBeNull()
    approveMandate(store, 'm1', 5_000)

    const sonnet = { id: 'claude:claude-sonnet-5-5', effort: 'medium' as const }
    expect(save({ id: 'm1', agent: sonnet })).toMatchObject({ status: 'draft', agent: sonnet })
    approveMandate(store, 'm1', 6_000)
    // Left out, it keeps the mandate's agent and its approval.
    expect(save({ id: 'm1', name: 'Renamed' })).toMatchObject({ status: 'active', agent: sonnet })
    expect(save({ id: 'm1', agent: null })).toMatchObject({ status: 'draft', agent: null })

    const job = {
      id: 'j1',
      kind: 'upkeep' as const,
      templateId: 'doc-drift',
      weekdays: [5] as 5[],
      times: ['16:00'],
      enabled: true
    }
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [{ ...job, agent: sonnet }]
    }
    expect(save({ id: 'm1', schedule }).schedule?.jobs[0].agent).toEqual(sonnet)
  })

  it('refuses an agent on an unverified brand, an unknown id or a bad effort, at save', () => {
    const { save } = setup()
    expect(() => save({ agent: { id: 'openai:gpt-5.6' } })).toThrow(/hasn't passed a live/)
    expect(() => save({ agent: { id: 'antigravity:gemini-3' } })).toThrow(/hasn't passed a live/)
    expect(() => save({ agent: { id: 'mystery-model' } })).toThrow(/isn't an agent Kleron knows/)
    expect(() => save({ agent: { id: 'claude', effort: 'turbo' as never } })).toThrow(/effort/)
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep' as const,
          templateId: 'doc-drift',
          weekdays: [5] as 5[],
          times: ['16:00'],
          enabled: true,
          agent: { id: 'cursor:composer-2' }
        }
      ]
    }
    expect(() => save({ schedule })).toThrow(/The job's agent/)
  })

  it('keeps "Route through the profile", checking only its effort (WS31-27)', () => {
    const { save } = setup()
    expect(save({ agent: { id: 'route', effort: 'high' } }).agent).toEqual({
      id: 'route',
      effort: 'high'
    })
    expect(() => save({ agent: { id: 'route', effort: 'turbo' as never } })).toThrow(/effort/)
  })

  it('keeps the schedule and channels through an edit', () => {
    const { store, save } = setup()
    const m = save()
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    }
    store.saveMandate({ ...m, schedule, channels: ['desktop', 'push'] })
    expect(save({ id: 'm1', name: 'Edited' })).toMatchObject({
      schedule,
      channels: ['desktop', 'push']
    })
  })

  it('checks the schedule it is given, and keeps it when none is given', () => {
    const { save } = setup()
    const schedule = {
      timezone: 'America/New_York',
      workingHours: null,
      quietPeriods: [{ start: '22:00', end: '07:00' }],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep' as const,
          templateId: 'stale-branches',
          weekdays: [5, 1, 1] as (1 | 5)[],
          times: ['17:30', '09:00'],
          enabled: true
        }
      ]
    }
    expect(save({ schedule }).schedule?.jobs[0]).toMatchObject({
      weekdays: [1, 5],
      times: ['09:00', '17:30']
    })
    expect(save({ id: 'm1', name: 'Renamed' }).schedule?.timezone).toBe('America/New_York')
    expect(save({ id: 'm1', schedule: null }).schedule).toBeNull()
    expect(() => save({ schedule: { ...schedule, timezone: 'Mars/Olympus' } })).toThrow(/time zone/)
    expect(() =>
      save({ schedule: { ...schedule, workingHours: { start: '9am', end: '17:00' } } })
    ).toThrow(/HH:MM/)
  })

  it('allows one active mandate per project', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveMandate(store, 'm1', 5_000)
    expect(() => approveMandate(store, 'm2', 5_000)).toThrow(/already active/)
  })

  it('pauses and resumes, one or all', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Other', projectRoot: '/other' })
    save({ name: 'Draft', projectRoot: '/third' })
    approveMandate(store, 'm1', 5_000)
    approveMandate(store, 'm2', 5_000)

    expect(pauseMandates(store, ['m1'], 6_000).map((m) => m.id)).toEqual(['m1'])
    expect(() => pauseMandates(store, ['m3'], 6_000)).toThrow(/draft, not active/)
    expect(pauseMandates(store, undefined, 6_000).map((m) => m.id)).toEqual(['m2'])
    expect(store.listMandates({ status: 'paused' })).toHaveLength(2)

    expect(() => resumeMandates(store, ['m3'], 7_000)).toThrow(/not paused/)
    expect(resumeMandates(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(store.getMandate('m3')?.status).toBe('draft')
  })

  it('skips a paused mandate on resume-all when its project already has an active one', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveMandate(store, 'm1', 5_000)
    pauseMandates(store, ['m1'], 6_000)
    approveMandate(store, 'm2', 6_000)
    pauseMandates(store, ['m2'], 6_000)

    expect(resumeMandates(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1'])
    expect(store.getMandate('m2')?.status).toBe('paused')
    expect(() => resumeMandates(store, ['m2'], 7_000)).toThrow(/already active/)
  })
})

describe('directives (spec-familiar-sidekick SK5, SK6)', () => {
  function withAccess(over: Partial<MandateInput> = {}): {
    store: FamiliarStore
    directive: (input: Partial<DirectiveInput>) => ReturnType<typeof saveDirective>
  } {
    const { store, save } = setup()
    approveMandate(store, save({ tierOverrides: { push: 'never', merge: 'auto' }, ...over }).id, 2)
    let n = 0
    const directive = (input: Partial<DirectiveInput>): ReturnType<typeof saveDirective> =>
      saveDirective(
        store,
        { accessId: 'm1', name: 'Research', body: 'Read widely.', ...input },
        { now: 10 + n, mintId: () => `d${++n}` }
      )
    return { store, directive }
  }

  it('keeps several directives live on one project, the default first', () => {
    const { store, directive } = withAccess()
    const research = directive({ purpose: '  Digs  into questions ' })
    const triage = directive({ name: 'Card triage', match: { labels: ['triage', ' triage'] } })
    expect(research).toMatchObject({
      status: 'live',
      isDefault: false,
      purpose: 'Digs into questions'
    })
    expect(triage.match).toEqual({ labels: ['triage'] })
    expect(store.listDirectives('m1').map((d) => d.name)).toEqual([
      'Kleron upkeep',
      'Research',
      'Card triage'
    ])
    expect(store.listScopes({ status: 'active' }).map((m) => m.directiveId)).toEqual([
      'dir_m1',
      'd1',
      'd2'
    ])
  })

  it("refuses tiers that loosen past the access's ceiling, and drops ones that match it", () => {
    const { store, directive } = withAccess()
    expect(() => directive({ tierOverrides: { push: 'ask' } })).toThrow(
      /can't loosen "push" past the project's never/
    )
    expect(() => directive({ tierOverrides: { 'pm-write': 'auto' } })).toThrow(/loosen "pm-write"/)
    expect(() => directive({ tierOverrides: { money: 'never' } })).toThrow(/fixed/)
    const narrow = directive({ tierOverrides: { push: 'never', merge: 'ask', draft: 'never' } })
    expect(narrow.tierOverrides).toEqual({ merge: 'ask', draft: 'never' })
    // The run's view takes the stricter of each.
    expect(store.getMandate('m1', narrow.id)!.tierOverrides).toEqual({
      push: 'never',
      merge: 'ask',
      draft: 'never'
    })
  })

  it("keeps a directive's budget inside the access's caps", () => {
    const { directive } = withAccess({
      allowance: { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 2 }
    })
    expect(() => directive({ budget: { dailyCapUsd: 2.5 } })).toThrow(/over the project's \$2.00/)
    expect(() => directive({ budget: { runsPerDay: 4 } })).toThrow(/more than the project's 3/)
    expect(directive({ budget: { dailyCapUsd: 1.234, runsPerDay: 2 } }).budget).toEqual({
      dailyCapUsd: 1.23,
      runsPerDay: 2
    })
  })

  it('needs approval only to schedule or swap the agent, and again when either changes', () => {
    const { store, directive } = withAccess()
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [
        {
          id: 'j1',
          kind: 'upkeep' as const,
          templateId: 't',
          weekdays: [1 as const],
          times: ['09:00'],
          enabled: true
        }
      ]
    }
    expect(directive({ tierOverrides: { merge: 'never' } }).status).toBe('live')
    const scheduled = directive({ schedule })
    expect(scheduled).toMatchObject({ status: 'draft', approvedAt: null })
    expect(store.getMandate('m1', scheduled.id)!.status).toBe('draft')
    expect(approveDirective(store, scheduled.id, 50)).toMatchObject({
      status: 'live',
      approvedAt: 50
    })

    const edit = { id: scheduled.id, name: 'Research', body: 'Read more.' }
    expect(directive(edit)).toMatchObject({ status: 'live', approvedAt: 50, body: 'Read more.' })
    expect(directive({ ...edit, schedule: { ...schedule, offerCatchUp: true } })).toMatchObject({
      status: 'draft',
      approvedAt: null
    })
    expect(directive({ agent: { id: 'claude', effort: 'high' } }).status).toBe('draft')
  })

  it("revises the targeted directive's brief and the access's caps", () => {
    const { store, directive } = withAccess()
    const research = directive({})
    reviseMandate(
      store,
      'm1',
      { body: ' New brief ', allowance: { dailyCapUsd: 3 } },
      20,
      research.id
    )
    expect(store.getDirective(research.id)!.body).toBe('New brief')
    expect(store.getMandate('m1')!.body).toBe('## Goals\n\nlabel:familiar')
    expect(store.getAccess('m1')!.allowance.dailyCapUsd).toBe(3)
  })

  it('moves the default to a live directive, and refuses a draft', () => {
    const { store, directive } = withAccess()
    const research = directive({})
    const scheduled = directive({ agent: { id: 'claude', effort: 'high' } })
    expect(() => setDefaultDirective(store, scheduled.id, 30)).toThrow(/isn't live/)
    expect(setDefaultDirective(store, research.id, 30)).toMatchObject({ isDefault: true })
    expect(store.defaultDirective('m1')!.id).toBe(research.id)
    expect(store.getDirective('dir_m1')!.isDefault).toBe(false)
    expect(store.getMandate('m1')!.directiveId).toBe(research.id)
  })

  it("deletes a directive, but not the default or one that's still working", () => {
    const { store, directive } = withAccess()
    const research = directive({})
    const triage = directive({ name: 'Card triage' })
    expect(() => deleteDirective(store, 'dir_m1')).toThrow(/is the default/)
    store.insertOwnership({
      id: 'o1',
      mandateId: 'm1',
      directiveId: triage.id,
      projectRoot: '/repo',
      workstream: 'WS9',
      runWindow: 'any',
      status: 'active',
      createdAt: 1
    })
    expect(() => deleteDirective(store, triage.id)).toThrow(/works the WS9 workstream/)
    expect(deleteDirective(store, research.id).id).toBe(research.id)
    expect(store.listDirectives('m1').map((d) => d.id)).toEqual(['dir_m1', triage.id])
  })
})

describe('project access form (SK5)', () => {
  function saveAccess(
    store: FamiliarStore,
    over: Partial<ProjectAccessInput> = {},
    now = 1
  ): ReturnType<typeof saveProjectAccess> {
    return saveProjectAccess(
      store,
      {
        name: 'Kleron',
        projectRoot: '/repo',
        allowance: { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 },
        routingProfile: null,
        tierOverrides: {},
        ...over
      },
      { now, mintId: () => 'a1' }
    )
  }

  it('creates a draft access with Sidekick seeded as its default', () => {
    const { store } = openStore()
    const access = saveAccess(store, { humanLabels: [' design ', 'design', ''] })
    expect(access).toMatchObject({
      id: 'a1',
      status: 'draft',
      checks: [],
      humanLabels: ['design']
    })
    expect(store.listDirectives('a1')).toEqual([
      expect.objectContaining({ name: 'Sidekick', isDefault: true, status: 'live', body: '' })
    ])
  })

  it("edits the ceiling alone, keeping the directives' briefs, and clears approval on a spend change", () => {
    const { store } = openStore()
    saveAccess(store)
    approveMandate(store, 'a1', 2)
    store.saveDirective({ ...store.defaultDirective('a1')!, body: 'Keep CI green.' })

    const renamed = saveAccess(store, { id: 'a1', name: 'Kleron app' }, 3)
    expect(renamed).toMatchObject({ name: 'Kleron app', status: 'active', approvedAt: 2 })
    expect(store.defaultDirective('a1')).toMatchObject({ name: 'Sidekick', body: 'Keep CI green.' })

    const raised = saveAccess(
      store,
      { id: 'a1', allowance: { runsPerDay: 5, runTimeoutMinutes: 0, dailyCapUsd: 0 } },
      4
    )
    expect(raised).toMatchObject({ status: 'draft', approvedAt: null })
    expect(() => saveAccess(store, { id: 'a1', projectRoot: 'repo' })).toThrow(/absolute/)
  })
})

describe('018_directives migration', () => {
  it('splits each mandate into its access and a default directive, and backfills runs', () => {
    const db = open()
    migrate(db, '017_familiar_avatar.sql')
    const insert = db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, body, schedule, allowance,
         policy_overrides, approved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, '{"runsPerDay":2,"runTimeoutMinutes":0,"dailyCapUsd":1}',
         '{"push":"never"}', 5, 1, 1)`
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
    const store = new FamiliarStore(db as unknown as FamiliarDb)

    const project = store.getMandate('m1')!
    expect(project).toMatchObject({
      directiveId: 'dir_m1',
      name: 'Kleron',
      status: 'active',
      body: 'Keep CI green.',
      schedule,
      tierOverrides: { push: 'never' },
      allowance: { runsPerDay: 2, dailyCapUsd: 1 },
      approvedAt: 5
    })
    expect(store.listDirectives('m1')).toHaveLength(1)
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
    const db = open()
    migrate(db, '018_directives.sql')
    db.prepare(
      `INSERT INTO mandates (id, name, kind, project_root, status, body, allowance, created_at, updated_at)
       VALUES ('p1', 'Me', 'personal', NULL, 'active', '', '{"runsPerDay":2,"runTimeoutMinutes":0,"dailyCapUsd":1}', 1, 1)`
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
    const store = new FamiliarStore(db as unknown as FamiliarDb)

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
