import { describe, expect, it, vi } from 'vitest'
import type { RouteHints, Tier } from '../../../../shared/delegate/route'
import { HUB_JOB_SPACE, type Familiar, type Job } from '../../../../shared/familiar/squad'
import type { DelegateResolution } from '../../../services/delegate/router/resolveDelegate'
import { aboutYouSection, jobBrief, withSection } from '../jobBrief'
import {
  effortForTier,
  routeSquadJobModel,
  squadRouteInputs,
  taskClassForFamiliar
} from '../squadModelRouting'

function makeFamiliar(
  id: string,
  outcome: string,
  over: Partial<Familiar> = {}
): Pick<Familiar, 'id' | 'outcome' | 'code'> {
  return { id, outcome, ...over }
}

function makeJob(
  over: Partial<Pick<Job, 'title' | 'brief' | 'trigger' | 'spaceId' | 'cardId'>> = {}
): Pick<Job, 'title' | 'brief' | 'trigger' | 'spaceId' | 'cardId'> {
  return {
    title: 'Fix login redirect bug',
    brief:
      '# Job brief\n\n## Playbook\n\nLong playbook.\n\n## The card WS52-4: Fix login redirect bug\n\nUpdate auth callback to preserve redirect query.\n\n## How this job runs\n\nUnattended.',
    trigger: 'agent-todo',
    spaceId: 'space-1',
    cardId: 'card-1',
    ...over
  }
}

function routerPick(id: string, tier: Tier): DelegateResolution {
  return {
    id,
    source: 'router',
    route: {
      model: id,
      tier,
      baseTier: tier,
      source: 'jev',
      reasons: [`selected ${id} (${tier})`],
      escalationPath: []
    }
  }
}

describe('effortForTier (WS52-4)', () => {
  it('maps routing tiers to default reasoning efforts', () => {
    expect(effortForTier('local')).toBe('low')
    expect(effortForTier('cheap')).toBe('low')
    expect(effortForTier('standard')).toBe('medium')
    expect(effortForTier('strong')).toBe('high')
  })
})

describe('taskClassForFamiliar & squadRouteInputs (WS52-4)', () => {
  it('derives taskClass by Familiar domain for cards and messages', () => {
    expect(taskClassForFamiliar(makeFamiliar('pip', 'Keeps main green.'))).toBe('codegen')
    expect(taskClassForFamiliar(makeFamiliar('nora', 'App QA and design.'))).toBe('review')
    expect(taskClassForFamiliar(makeFamiliar('orin', 'Keeps the board honest.'))).toBe('writing')
    expect(taskClassForFamiliar(makeFamiliar('maren', 'Keeps the docs true.'))).toBe('writing')
    expect(taskClassForFamiliar(makeFamiliar('sage', 'Keeps you fluent.', { code: false }))).toBe(
      'writing'
    )
    expect(
      taskClassForFamiliar(makeFamiliar('custom-qa', 'Runs accessibility audit checks.'))
    ).toBe('review')
    expect(
      taskClassForFamiliar(makeFamiliar('custom-dev', 'Builds backend APIs and migrations.'))
    ).toBe('codegen')
  })

  it('caps scheduled hygiene, brief, docs, design, and professor passes at maxTier standard', () => {
    const mondayHygiene = squadRouteInputs(
      makeJob({
        title: 'Monday hygiene',
        brief:
          '# Job brief\n\n## Scheduled: Monday hygiene (mon 09:00)\n\nCheck stale branches.\n\n## How this job runs',
        trigger: { schedule: 'mon 09:00', section: 'Monday hygiene' },
        cardId: undefined
      }),
      makeFamiliar('pip', 'Keeps main green.')
    )
    expect(mondayHygiene.hints).toEqual({ taskClass: 'read-digest', maxTier: 'standard' })
    expect(mondayHygiene.prompt).toContain('Monday hygiene')
    expect(mondayHygiene.prompt).toContain('Check stale branches.')

    const morningPass = squadRouteInputs(
      makeJob({
        title: 'Morning pass',
        brief:
          '# Job brief\n\n## Scheduled: Morning pass (weekdays 08:00)\n\nWrite the morning brief.\n\n## How this job runs',
        trigger: { schedule: 'weekdays 08:00', section: 'Morning pass' },
        spaceId: HUB_JOB_SPACE,
        cardId: undefined
      }),
      makeFamiliar('orin', 'Keeps the board honest.')
    )
    expect(morningPass.hints).toEqual({ taskClass: 'read-digest', maxTier: 'standard' })

    const docsPass = squadRouteInputs(
      makeJob({
        title: 'Docs pass',
        brief:
          '# Job brief\n\n## Scheduled: Docs pass (fri 15:00)\n\nCheck merged PRs.\n\n## How this job runs',
        trigger: { schedule: 'fri 15:00', section: 'Docs pass' },
        cardId: undefined
      }),
      makeFamiliar('maren', 'Keeps the docs true.')
    )
    expect(docsPass.hints).toEqual({ taskClass: 'writing', maxTier: 'standard' })

    const sageDigest = squadRouteInputs(
      makeJob({
        title: 'Weekly digest',
        brief:
          '# Job brief\n\n## Scheduled: Weekly digest (fri 16:00)\n\nSummarize decisions.\n\n## How this job runs',
        trigger: { schedule: 'fri 16:00', section: 'Weekly digest' },
        cardId: undefined
      }),
      makeFamiliar('sage', 'Keeps you fluent.', { code: false })
    )
    expect(sageDigest.hints).toEqual({ taskClass: 'writing', maxTier: 'standard' })

    const designPass = squadRouteInputs(
      makeJob({
        title: 'Design pass',
        brief:
          '# Job brief\n\n## Scheduled: Design pass (wed 10:00)\n\nSmoke main screens.\n\n## How this job runs',
        trigger: { schedule: 'wed 10:00', section: 'Design pass' },
        cardId: undefined
      }),
      makeFamiliar('nora', 'Keeps the app looking right.')
    )
    expect(designPass.hints).toEqual({ taskClass: 'review', maxTier: 'standard' })
  })

  it('passes card title and body excerpt without playbook boilerplate or maxTier cap', () => {
    const res = squadRouteInputs(makeJob(), makeFamiliar('pip', 'Keeps main green.'))
    expect(res.hints).toEqual({ taskClass: 'codegen' })
    expect(res.prompt).toContain('Fix login redirect bug')
    expect(res.prompt).toContain('Update auth callback to preserve redirect query.')
    expect(res.prompt).not.toContain('Long playbook.')
    expect(res.prompt).not.toContain('Unattended.')
  })

  it('keeps a card body that has its own headings, and stops at the next brief section', () => {
    const pip: Familiar = {
      id: 'pip',
      name: 'Pip',
      avatar: { species: 'fox', color: 'amber' },
      outcome: 'Keeps main green.',
      on: true,
      agent: null,
      triggers: ['agent-todo'],
      playbook: 'Work carefully.'
    }
    const brief = withSection(
      jobBrief(pip, {
        kind: 'card',
        title: 'Dock tabs',
        body: '## Goal\n\nMake the tabs dock.\n\n## Acceptance\n\nTabs snap to edges.',
        origin: { by: 'Nora', from: 'a design pass', depth: 1 }
      }),
      aboutYouSection('Likes tea.')
    )
    const { prompt } = squadRouteInputs(makeJob({ title: 'Dock tabs', brief }), pip)
    expect(prompt).toBe(
      'Dock tabs\n\n## Goal\n\nMake the tabs dock.\n\n## Acceptance\n\nTabs snap to edges.'
    )
  })

  it('extracts message body for thread message jobs', () => {
    const res = squadRouteInputs(
      makeJob({
        title: 'Audit button contrast',
        brief:
          '# Job brief\n\n## Playbook\n\nStuff.\n\n## The message\n\nCheck contrast on Settings buttons.\n\n## How this job runs',
        trigger: 'message',
        cardId: undefined
      }),
      makeFamiliar('nora', 'App QA and design.')
    )
    expect(res.hints).toEqual({ taskClass: 'review' })
    expect(res.prompt).toBe('Check contrast on Settings buttons.')
  })
})

describe('routeSquadJobModel (WS52-4)', () => {
  it('returns null without calling resolveDelegate when disabled', async () => {
    const resolveDelegate = vi.fn()
    const out = await routeSquadJobModel(makeJob(), makeFamiliar('pip', 'Dev'), {
      enabled: () => false,
      resolveDelegate
    })
    expect(out).toBeNull()
    expect(resolveDelegate).not.toHaveBeenCalled()
  })

  it('maps routed delegate id, tier effort, and reason for scheduled passes and cards', async () => {
    const seen: { prompt: string; hints: RouteHints; cwd?: string }[] = []
    const out = await routeSquadJobModel(
      makeJob({
        title: 'Monday hygiene',
        brief: '# Job brief\n\n## Scheduled: Monday hygiene (mon 09:00)\n\nCheck stale branches.',
        trigger: { schedule: 'mon 09:00', section: 'Monday hygiene' },
        cardId: undefined
      }),
      makeFamiliar('pip', 'Dev'),
      {
        enabled: () => true,
        spaceRoot: () => '/repo',
        resolveDelegate: async (opts) => {
          seen.push(opts)
          return routerPick('claude:haiku', 'cheap')
        }
      }
    )
    expect(seen).toHaveLength(1)
    expect(seen[0].hints).toEqual({ taskClass: 'read-digest', maxTier: 'standard' })
    expect(seen[0].cwd).toBe('/repo')
    expect(out).toEqual({
      agent: 'claude-haiku',
      effort: 'low',
      reason: 'Smart Routing (cheap)'
    })
  })

  it('ignores non-router fallbacks (defaultDelegate) so Squad falls through to Familiar/Squad defaults', async () => {
    const out = await routeSquadJobModel(makeJob(), makeFamiliar('pip', 'Dev'), {
      enabled: () => true,
      resolveDelegate: async () => ({ id: 'claude:haiku', source: 'default' })
    })
    expect(out).toBeNull()
  })

  it('falls through cleanly when Smart Routing returns an unmappable delegate id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const out = await routeSquadJobModel(makeJob(), makeFamiliar('pip', 'Dev'), {
        enabled: () => true,
        resolveDelegate: async () => routerPick('antigravity:gemini-4-neon-high', 'strong')
      })
      expect(out).toBeNull()
    } finally {
      warn.mockRestore()
    }
  })
})
