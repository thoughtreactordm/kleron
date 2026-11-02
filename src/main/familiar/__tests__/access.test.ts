import { describe, expect, it } from 'vitest'
import type {
  DirectiveInput,
  DirectiveSchedule,
  ProjectAccessInput,
  UpkeepJob,
  Weekday
} from '../../../shared/familiar/types'
import {
  approveDirective,
  approveAccess,
  deleteDirective,
  pauseAccesses,
  resumeAccesses,
  reviseScope,
  saveDirective,
  saveProjectAccess,
  setDefaultDirective
} from '../access'
import { scopeStatus, scopeTiers, scopeTrustedMcp, type FamiliarStore } from '../store'
import { openStore, seedAccess } from './storeHarness'

function input(over: Partial<ProjectAccessInput> = {}): ProjectAccessInput {
  return {
    name: 'Kleron upkeep',
    projectRoot: '/repo',
    allowance: { runsPerDay: 3, runTimeoutMinutes: 0, dailyCapUsd: 0 },
    routingProfile: null,
    tierOverrides: {},
    ...over
  }
}

function setup(): {
  store: FamiliarStore
  save: (over?: Partial<ProjectAccessInput>) => ReturnType<typeof saveProjectAccess>
  /** Schedule the access's default directive. */
  schedule: (s: DirectiveSchedule | null) => ReturnType<typeof saveDirective>
} {
  const { store } = openStore()
  let n = 0
  let now = 1_000
  const save = (over: Partial<ProjectAccessInput> = {}): ReturnType<typeof saveProjectAccess> =>
    saveProjectAccess(store, input(over), { now: now++, mintId: () => `m${++n}` })
  const schedule = (s: DirectiveSchedule | null): ReturnType<typeof saveDirective> => {
    const d = store.defaultDirective('m1')!
    return saveDirective(
      store,
      { id: d.id, accessId: 'm1', name: d.name, body: d.body, schedule: s },
      { now: now++, mintId: () => `d${++n}` }
    )
  }
  return { store, save, schedule }
}

describe('project access lifecycle (spec-familiar §7)', () => {
  it('creates a project access as an unapproved draft', () => {
    const { store, save } = setup()
    const m = save({ name: '  Upkeep  ' })
    expect(m).toMatchObject({
      id: 'm1',
      name: 'Upkeep',
      kind: 'project',
      status: 'draft',
      approvedAt: null,
      channels: ['desktop', 'push', 'connector']
    })
    expect(store.getAccess('m1')).toEqual(m)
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

  it('approves a draft into an active access', () => {
    const { store, save } = setup()
    save()
    const m = approveAccess(store, 'm1', 5_000)
    expect(m).toMatchObject({ status: 'active', approvedAt: 5_000 })
  })

  it('sends an approved access back to draft when its allowance, tiers or project change', () => {
    const { store, save } = setup()
    save()
    approveAccess(store, 'm1', 5_000)

    const renamed = save({ id: 'm1', name: 'Renamed', routingProfile: 'fast' })
    expect(renamed).toMatchObject({ status: 'active', approvedAt: 5_000 })

    for (const change of [
      { allowance: { runsPerDay: 9, runTimeoutMinutes: 0, dailyCapUsd: 0 } },
      { tierOverrides: { push: 'auto' as const } },
      { projectRoot: '/elsewhere' }
    ]) {
      approveAccess(store, 'm1', 6_000)
      expect(save({ id: 'm1', ...change })).toMatchObject({ status: 'draft', approvedAt: null })
    }
  })

  it('keeps trusted MCP servers sorted and once each, and re-approves a change (§6)', () => {
    const { store, save } = setup()
    const m = save({
      trustedMcp: [
        { server: ' nuxt-ui-remote ', level: 'read' },
        { server: 'linear', level: 'all' },
        { server: '', level: 'read' }
      ]
    })
    expect(m.trustedMcp).toEqual([
      { server: 'linear', level: 'all' },
      { server: 'nuxt-ui-remote', level: 'read' }
    ])
    expect(store.getAccess('m1')!.trustedMcp).toEqual(m.trustedMcp)
    approveAccess(store, m.id, 5)
    // Omitted keeps the list, and the approval.
    expect(save({ id: m.id }).status).toBe('active')
    const changed = save({ id: m.id, trustedMcp: [{ server: 'linear', level: 'read' }] })
    expect(changed.status).toBe('draft')
    expect(() =>
      save({
        id: m.id,
        trustedMcp: [
          { server: 'Linear', level: 'read' },
          { server: 'linear', level: 'all' }
        ]
      })
    ).toThrow(/twice/)
    expect(() => save({ id: m.id, trustedMcp: [{ server: 'kleron', level: 'all' }] })).toThrow(
      /can't be trusted/
    )
    expect(() =>
      save({ id: m.id, trustedMcp: [{ server: 'claude_ai_Gmail', level: 'all' }] })
    ).toThrow(/connector/)
  })

  it('keeps an access’s checks in order, and re-approves a change to them (WS31-41)', () => {
    const { store, save } = setup()
    expect(save().checks).toEqual([])
    const m = save({ id: 'm1', checks: [' npm run lint ', '', 'npm run typecheck'] })
    expect(m.checks).toEqual(['npm run lint', 'npm run typecheck'])
    approveAccess(store, 'm1', 5_000)

    // Omitted keeps them; the same list needs no approval.
    expect(save({ id: 'm1' })).toMatchObject({ status: 'active', checks: m.checks })
    expect(save({ id: 'm1', checks: [...m.checks] }).status).toBe('active')
    // Reordered, added or removed, the host would run something new.
    for (const checks of [['npm run typecheck', 'npm run lint'], ['npm run lint'], []]) {
      approveAccess(store, 'm1', 6_000)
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

  it('bills a new access subscription-then-credits, and re-approves a billing change (WS31-25)', () => {
    const { store, save } = setup()
    expect(save().allowance.claudeBilling).toBe('overflow')
    approveAccess(store, 'm1', 5_000)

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

  it('picks an agent per access and per job, and re-approves a change (WS31-26)', () => {
    const { store, save, schedule: scheduleJobs } = setup()
    expect(save().agent).toBeNull()
    approveAccess(store, 'm1', 5_000)

    const sonnet = { id: 'claude:claude-sonnet-5-5', effort: 'medium' as const }
    expect(save({ id: 'm1', agent: sonnet })).toMatchObject({ status: 'draft', agent: sonnet })
    approveAccess(store, 'm1', 6_000)
    // Left out, it keeps the access's agent and its approval.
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
    expect((scheduleJobs(schedule).schedule?.jobs[0] as UpkeepJob).agent).toEqual(sonnet)
  })

  it('refuses an agent on an unverified brand, an unknown id or a bad effort, at save', () => {
    const { save, schedule: scheduleJobs } = setup()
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
          agent: { id: 'openai:gpt-5.6' }
        }
      ]
    }
    save()
    expect(() => scheduleJobs(schedule)).toThrow(/The job's agent/)
  })

  it('keeps "Route through the profile", checking only its effort (WS31-27)', () => {
    const { save } = setup()
    expect(save({ agent: { id: 'route', effort: 'high' } }).agent).toEqual({
      id: 'route',
      effort: 'high'
    })
    expect(() => save({ agent: { id: 'route', effort: 'turbo' as never } })).toThrow(/effort/)
  })

  it('keeps the channels, and its directives’ schedules, through an edit', () => {
    const { store, save } = setup()
    const m = save()
    const schedule = {
      timezone: 'Europe/Berlin',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: []
    }
    seedAccess(store, { ...m, schedule, channels: ['desktop', 'push'] })
    expect(save({ id: 'm1', name: 'Edited' })).toMatchObject({ channels: ['desktop', 'push'] })
    expect(store.defaultDirective('m1')?.schedule).toEqual(schedule)
  })

  it('keeps desktop, and push and the chat app only when given, in that order (C11)', () => {
    const { save } = setup()
    save()
    expect(save({ id: 'm1', channels: ['connector'] }).channels).toEqual(['desktop', 'connector'])
    expect(save({ id: 'm1', channels: ['connector', 'email', 'push'] }).channels).toEqual([
      'desktop',
      'push',
      'connector'
    ])
    expect(save({ id: 'm1', channels: [] }).channels).toEqual(['desktop'])
  })

  it("checks a directive's schedule, and keeps it when none is given", () => {
    const { store, save, schedule: scheduleJobs } = setup()
    save()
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
    expect(scheduleJobs(schedule).schedule?.jobs[0]).toMatchObject({
      weekdays: [1, 5],
      times: ['09:00', '17:30']
    })
    save({ id: 'm1', name: 'Renamed' })
    expect(store.defaultDirective('m1')?.schedule?.timezone).toBe('America/New_York')
    expect(scheduleJobs(null).schedule).toBeNull()
    expect(() => scheduleJobs({ ...schedule, timezone: 'Mars/Olympus' })).toThrow(/time zone/)
    expect(() =>
      scheduleJobs({ ...schedule, workingHours: { start: '9am', end: '17:00' } })
    ).toThrow(/HH:MM/)
  })

  it('allows one active access per project', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveAccess(store, 'm1', 5_000)
    expect(() => approveAccess(store, 'm2', 5_000)).toThrow(/already active/)
  })

  it('pauses and resumes, one or all', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Other', projectRoot: '/other' })
    save({ name: 'Draft', projectRoot: '/third' })
    approveAccess(store, 'm1', 5_000)
    approveAccess(store, 'm2', 5_000)

    expect(pauseAccesses(store, ['m1'], 6_000).map((m) => m.id)).toEqual(['m1'])
    expect(() => pauseAccesses(store, ['m3'], 6_000)).toThrow(/draft, not active/)
    expect(pauseAccesses(store, undefined, 6_000).map((m) => m.id)).toEqual(['m2'])
    expect(store.listAccesses({ status: 'paused' })).toHaveLength(2)

    expect(() => resumeAccesses(store, ['m3'], 7_000)).toThrow(/not paused/)
    expect(resumeAccesses(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(store.getAccess('m3')?.status).toBe('draft')
  })

  it('skips a paused access on resume-all when its project already has an active one', () => {
    const { store, save } = setup()
    save()
    save({ name: 'Second' })
    approveAccess(store, 'm1', 5_000)
    pauseAccesses(store, ['m1'], 6_000)
    approveAccess(store, 'm2', 6_000)
    pauseAccesses(store, ['m2'], 6_000)

    expect(resumeAccesses(store, undefined, 7_000).map((m) => m.id)).toEqual(['m1'])
    expect(store.getAccess('m2')?.status).toBe('paused')
    expect(() => resumeAccesses(store, ['m2'], 7_000)).toThrow(/already active/)
  })
})

describe('directives (spec-familiar-sidekick SK5, SK6)', () => {
  function withAccess(over: Partial<ProjectAccessInput> = {}): {
    store: FamiliarStore
    directive: (input: Partial<DirectiveInput>) => ReturnType<typeof saveDirective>
  } {
    const { store, save } = setup()
    approveAccess(store, save({ tierOverrides: { push: 'never', merge: 'auto' }, ...over }).id, 2)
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
      'Sidekick',
      'Research',
      'Card triage'
    ])
    expect(store.listScopes({ status: 'active' }).map((m) => m.directive.id)).toEqual([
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
    expect(scopeTiers(store.getScope('m1', narrow.id)!)).toEqual({
      push: 'never',
      merge: 'ask',
      draft: 'never'
    })
  })

  it("keeps a directive's trusted MCP servers inside the access's list (§6, SK6)", () => {
    const { store, directive } = withAccess({
      trustedMcp: [
        { server: 'linear', level: 'all' },
        { server: 'context7', level: 'read' }
      ]
    })
    expect(() => directive({ trustedMcp: [{ server: 'github', level: 'read' }] })).toThrow(
      /can't trust "github": the project access doesn't/
    )
    expect(() => directive({ trustedMcp: [{ server: 'context7', level: 'all' }] })).toThrow(
      /past the project's read/
    )
    const narrow = directive({ trustedMcp: [{ server: 'linear', level: 'read' }] })
    expect(scopeTrustedMcp(store.getScope('m1', narrow.id)!)).toEqual([
      { server: 'linear', level: 'read' }
    ])
    // No list keeps the access's whole.
    const whole = directive({ name: 'Whole' })
    expect(scopeTrustedMcp(store.getScope('m1', whole.id)!)).toHaveLength(2)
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
    expect(scopeStatus(store.getScope('m1', scheduled.id)!)).toBe('draft')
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

  it('re-approves a request job only when it fires more, and checks its words (WS31-74)', () => {
    const { store, directive } = withAccess()
    const job = {
      id: 'rj1',
      kind: 'request' as const,
      text: ' Check open PRs. ',
      pins: [{ type: 'file' as const, title: 'prs.md', path: 'docs/prs.md' }],
      weekdays: [5, 1] as Weekday[],
      times: ['08:00'],
      enabled: true
    }
    const schedule = {
      timezone: 'UTC',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [job]
    }
    const scheduled = directive({ schedule })
    expect(scheduled.schedule!.jobs[0]).toEqual({
      ...job,
      text: 'Check open PRs.',
      weekdays: [1, 5]
    })
    approveDirective(store, scheduled.id, 50)
    const edit = (jobs: (typeof job)[]): ReturnType<typeof directive> =>
      directive({ id: scheduled.id, name: 'Research', body: '', schedule: { ...schedule, jobs } })

    // New words, fewer days, off, then gone: each only tightens, so it stays live.
    expect(edit([{ ...job, text: 'Check PRs.' }])).toMatchObject({ status: 'live', approvedAt: 50 })
    expect(edit([{ ...job, weekdays: [1] }])).toMatchObject({ status: 'live', approvedAt: 50 })
    expect(edit([{ ...job, weekdays: [1], enabled: false }]).status).toBe('live')
    expect(edit([]).status).toBe('live')
    // Another time fires more: back for Approve.
    expect(edit([{ ...job, times: ['08:00', '17:00'] }])).toMatchObject({
      status: 'draft',
      approvedAt: null
    })
    expect(() => edit([{ ...job, text: '  ' }])).toThrow(/needs words/)
  })

  it("revises the targeted directive's brief and the access's caps", () => {
    const { store, directive } = withAccess()
    const research = directive({})
    reviseScope(
      store,
      'm1',
      { body: ' New brief ', allowance: { dailyCapUsd: 3 } },
      20,
      research.id
    )
    expect(store.getDirective(research.id)!.body).toBe('New brief')
    expect(store.defaultDirective('m1')!.body).toBe('')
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
    expect(store.getScope('m1')!.directive.id).toBe(research.id)
  })

  it("deletes a directive, but not the default or one that's still working", () => {
    const { store, directive } = withAccess()
    const research = directive({})
    const triage = directive({ name: 'Card triage' })
    expect(() => deleteDirective(store, 'dir_m1')).toThrow(/is the default/)
    store.insertOwnership({
      id: 'o1',
      accessId: 'm1',
      directiveId: triage.id,
      projectRoot: '/repo',
      workstream: 'WS9',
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
    approveAccess(store, 'a1', 2)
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
