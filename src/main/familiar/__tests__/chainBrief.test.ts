import { describe, expect, it } from 'vitest'
import type { KanbanCard } from '../../../shared/kanban'
import type {
  Approval,
  Chain,
  ChainPlan,
  ChainStep,
  WorkstreamOwnership
} from '../../../shared/familiar/types'
import { chainBriefContributor, type ChainBriefDeps } from '../chainBrief'
import type { BriefWindow } from '../brief'

const WINDOW: BriefWindow = { since: 100, until: 200, day: '2026-10-28' }

function ownership(over: Partial<WorkstreamOwnership> = {}): WorkstreamOwnership {
  return {
    id: 'o1',
    mandateId: 'm1',
    projectRoot: '/repo',
    workstream: 'WS31',
    runWindow: 'any',
    status: 'active',
    createdAt: 1,
    ...over
  }
}

function chain(over: Partial<Chain> = {}): Chain {
  return {
    id: 'c1',
    ownershipId: 'o1',
    base: { branch: 'main', sha: 'base' },
    phaseBranch: 'familiar/ws31-1',
    baseline: null,
    status: 'running',
    steps: [],
    coordinatorTurns: 0,
    createdAt: 50,
    ...over
  }
}

function step(taskId: string, over: Partial<ChainStep> = {}): ChainStep {
  return { taskId, runIds: [`run-${taskId}`], outcome: 'pending', startedAt: 60, ...over }
}

const CARDS: Record<string, Pick<KanbanCard, 'title' | 'workstreamId' | 'status'>> = {
  T1: { title: 'Chain model', workstreamId: 'WS31-39', status: 'in-review' },
  T2: { title: 'Scheduler', workstreamId: 'WS31-40', status: 'in-review' },
  T3: { title: 'Host checks', workstreamId: 'WS31-41', status: 'in-progress' },
  T9: { title: 'Acceptance', workstreamId: 'WS31-47', status: 'todo' }
}

function sections(
  ownerships: WorkstreamOwnership[],
  chains: Chain[],
  over: Partial<ChainBriefDeps> = {}
): string {
  const plan: ChainPlan = { order: [], blocked: [], humanOnly: [] }
  const contributor = chainBriefContributor({
    store: {
      listOwnerships: () => ownerships,
      listChains: (q = {}) =>
        chains.filter((c) => !q.ownershipId || c.ownershipId === q.ownershipId),
      listApprovals: () => []
    },
    readCard: (_root, taskId) => CARDS[taskId] ?? null,
    plan: () => plan,
    ...over
  })
  const out = contributor.sections(WINDOW) as { title: string; markdown: string }[]
  expect(out.length).toBeLessThanOrEqual(1)
  return out[0]?.markdown ?? ''
}

describe('chainBriefContributor', () => {
  it('lists steps merged in the window and the step a running chain is on', () => {
    const md = sections(
      [ownership()],
      [
        chain({
          steps: [
            step('T1', { outcome: 'merged', mergedSha: 'aaaaaaa111', endedAt: 90 }),
            step('T2', { outcome: 'merged', mergedSha: 'bbbbbbb222', endedAt: 150 }),
            step('T3')
          ]
        })
      ]
    )
    expect(md).toContain('### WS31 · episode 1')
    expect(md).toContain('`familiar/ws31-1` → `main` · running')
    // T1 merged before the window opened.
    expect(md).not.toContain('WS31-39')
    expect(md).toContain('- WS31-40 Scheduler · `bbbbbbb`')
    expect(md).toContain('**Working on:** WS31-41 Host checks')
  })

  it('says what a chain waits or parked on', () => {
    const waiting = sections(
      [ownership()],
      [chain({ status: 'waiting', waitReason: 'Quota at 80%' })]
    )
    expect(waiting).toContain('**Waiting:** Quota at 80%')

    const parked = sections(
      [ownership()],
      [
        chain({
          status: 'parked',
          steps: [step('T3', { outcome: 'failed', reason: 'made no commits on wt/familiar-T3' })]
        })
      ]
    )
    expect(parked).toContain(
      '**Parked on** WS31-41 Host checks: made no commits on wt/familiar-T3.'
    )

    const landing = sections(
      [ownership()],
      [
        chain({
          status: 'parked',
          landing: {
            baseSha: 'b',
            tip: 't',
            title: 'WS31: episode 1',
            body: '',
            summary: '',
            runIds: [],
            failure: { kind: 'conflict', output: 'src/a.ts', files: ['src/a.ts'] }
          }
        })
      ]
    )
    expect(landing).toContain('**Landing parked:** the base branch conflicts with it.')
  })

  it('collects what waits on you: the next-episode merge and human-only cards', () => {
    const full = sections(
      [ownership()],
      [
        chain({
          status: 'landed',
          waitReason: 'Merge or pull episode 1 into main to continue',
          steps: [step('T1', { outcome: 'merged', mergedSha: 'aaaaaaa', endedAt: 120 })],
          landing: {
            baseSha: 'b',
            tip: 't',
            title: 'WS31: episode 1',
            body: '',
            summary: '',
            runIds: ['land-1'],
            pr: { number: 7, url: 'https://github.com/o/r/pull/7' }
          }
        })
      ],
      {
        plan: () => ({
          order: [],
          blocked: [],
          humanOnly: [{ taskId: 'T9', ref: 'WS31-47', title: 'Acceptance' }]
        })
      }
    )
    expect(full).toContain('**Waiting on you**')
    expect(full).toContain(
      '- [PR #7](https://github.com/o/r/pull/7): Merge or pull episode 1 into main to continue.'
    )
    expect(full).toContain('- Only you can take: WS31-47 Acceptance')
  })

  it('counts pending approvals on the episode runs only', () => {
    const approvals = [
      { id: 'a1', runId: 'run-T3', summary: 'gh pr create', status: 'pending' },
      { id: 'a2', runId: 'elsewhere', summary: 'git push', status: 'pending' }
    ] as Approval[]
    const ownerships = [ownership()]
    const chains = [chain({ steps: [step('T3')] })]
    const md = sections(ownerships, chains, {
      store: {
        listOwnerships: () => ownerships,
        listChains: () => chains,
        listApprovals: () => approvals
      }
    })
    expect(md).toContain('- 1 approval: gh pr create')
  })

  it('asks a landed episode to mark its cards Done once the PR merges, with no gate to explain', () => {
    const md = sections(
      [ownership()],
      [
        chain({
          status: 'landed',
          steps: [
            step('T1', { outcome: 'merged', mergedSha: 'a', endedAt: 120 }),
            step('T9', { outcome: 'skipped', reason: 'discarded' })
          ],
          landing: {
            baseSha: 'b',
            tip: 't',
            title: '',
            body: '',
            summary: '',
            runIds: [],
            pr: { number: 7, url: 'https://github.com/o/r/pull/7' }
          }
        })
      ]
    )
    expect(md).toContain(
      '- [PR #7](https://github.com/o/r/pull/7): once it merges, mark WS31-39 Chain model Done.'
    )
  })

  it('leaves out a released ownership with nothing merged, and adds nothing with no ownerships', () => {
    expect(sections([], [])).toBe('')
    expect(sections([ownership({ status: 'released' })], [chain({ status: 'stopped' })])).toBe('')
    const released = sections(
      [ownership({ status: 'released' })],
      [chain({ status: 'stopped', steps: [step('T2', { outcome: 'merged', endedAt: 150 })] })]
    )
    expect(released).toContain('Released.')
    expect(released).toContain('- WS31-40 Scheduler')
    expect(sections([ownership()], [])).toContain('No episode has started yet')
  })
})
