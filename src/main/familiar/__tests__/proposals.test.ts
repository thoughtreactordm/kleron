import { describe, expect, it } from 'vitest'
import type { FamiliarProposal, Mandate } from '../../../shared/familiar/types'
import { describeProposal, proposalRows } from '../../../shared/familiar/proposals'
import {
  classifyProposal,
  isCurrent,
  proposalRevision,
  proposalSides,
  targetMandate,
  type ProposalChange
} from '../proposals'

const JOB = {
  id: 'job1',
  kind: 'upkeep' as const,
  templateId: 'stale-branches',
  weekdays: [1, 3, 5] as (0 | 1 | 2 | 3 | 4 | 5 | 6)[],
  times: ['09:00', '17:00'],
  enabled: true
}

function mandate(over: Partial<Mandate> = {}): Mandate {
  return {
    id: 'mA',
    name: 'Kleron',
    kind: 'project',
    projectRoot: '/projA',
    status: 'active',
    body: 'Keep CI green.',
    schedule: {
      timezone: 'UTC',
      workingHours: null,
      quietPeriods: [],
      offerCatchUp: false,
      jobs: [JOB]
    },
    allowance: { runsPerDay: 5, runTimeoutMinutes: 30, dailyCapUsd: 2, claudeBilling: 'overflow' },
    agent: null,
    routingProfile: null,
    tierOverrides: { push: 'auto' },
    channels: ['desktop'],
    checks: [],
    approvedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

const MANDATE = { kind: 'mandate', id: 'mA' } as const
const UPKEEP = { kind: 'upkeep', id: 'job1' } as const
const POLICY = { kind: 'policy', id: 'mA' } as const

function effect(
  target: typeof MANDATE | typeof UPKEEP | typeof POLICY,
  change: ProposalChange
): FamiliarProposal['effect'] {
  const { before, after } = proposalSides(target, change, mandate())
  return classifyProposal(before, after)
}

describe('classifyProposal', () => {
  it('mandate: lower limits and a pause tighten; higher limits and a resume loosen', () => {
    expect(effect(MANDATE, { dailyCapUsd: 1 })).toBe('tighten')
    expect(effect(MANDATE, { runsPerDay: 2, runTimeoutMinutes: 10 })).toBe('tighten')
    expect(effect(MANDATE, { paused: true })).toBe('tighten')
    expect(effect(MANDATE, { dailyCapUsd: 5 })).toBe('loosen')
    expect(effect(MANDATE, { runTimeoutMinutes: 60 })).toBe('loosen')
    const paused = proposalSides(MANDATE, { paused: false }, mandate({ status: 'paused' }))
    expect(classifyProposal(paused.before, paused.after)).toBe('loosen')
  })

  it('mandate: instruction text always loosens, however small', () => {
    expect(effect(MANDATE, { instructions: 'Keep CI green!' })).toBe('loosen')
    expect(effect(MANDATE, { instructions: '' })).toBe('loosen')
  })

  it('upkeep: pausing, removing and narrowing tighten; the reverse loosens', () => {
    expect(effect(UPKEEP, { enabled: false })).toBe('tighten')
    expect(effect(UPKEEP, { remove: true })).toBe('tighten')
    expect(effect(UPKEEP, { weekdays: [1] })).toBe('tighten')
    expect(effect(UPKEEP, { times: ['09:00'] })).toBe('tighten')
    expect(effect(UPKEEP, { weekdays: [1, 2, 3, 5] })).toBe('loosen')
    // Moving a slot isn't narrower, so it waits.
    expect(effect(UPKEEP, { times: ['10:00', '17:00'] })).toBe('loosen')
    const off = mandate({
      schedule: { ...mandate().schedule!, jobs: [{ ...JOB, enabled: false }] }
    })
    const on = proposalSides(UPKEEP, { enabled: true }, off)
    expect(classifyProposal(on.before, on.after)).toBe('loosen')
  })

  it('policy: a stricter tier tightens, a laxer one loosens, against the default when unset', () => {
    expect(effect(POLICY, { tiers: { push: 'ask' } })).toBe('tighten')
    expect(effect(POLICY, { tiers: { comment: 'never' } })).toBe('tighten')
    expect(effect(POLICY, { tiers: { comment: 'auto' } })).toBe('loosen')
    expect(effect(POLICY, { tiers: { 'worktree-write': 'ask', push: 'never' } })).toBe('tighten')
  })

  it('a mix of tighten and loosen counts as loosen', () => {
    expect(effect(MANDATE, { dailyCapUsd: 1, runsPerDay: 10 })).toBe('loosen')
    expect(effect(MANDATE, { dailyCapUsd: 1, instructions: 'Only docs.' })).toBe('loosen')
    expect(effect(UPKEEP, { enabled: false, weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe('loosen')
    expect(effect(POLICY, { tiers: { push: 'never', comment: 'auto' } })).toBe('loosen')
  })
})

describe('proposalSides', () => {
  it('keeps only what changes, before and after', () => {
    expect(proposalSides(MANDATE, { dailyCapUsd: 1, runsPerDay: 5 }, mandate())).toEqual({
      before: { dailyCapUsd: 2 },
      after: { dailyCapUsd: 1 }
    })
    expect(proposalSides(POLICY, { tiers: { push: 'auto', merge: 'never' } }, mandate())).toEqual({
      before: { tiers: { merge: 'ask' } },
      after: { tiers: { merge: 'never' } }
    })
  })

  it('refuses fields the target does not take, fixed tiers, and no-ops', () => {
    expect(() => proposalSides(UPKEEP, { dailyCapUsd: 1 }, mandate())).toThrow(
      /upkeep proposal can't change dailyCapUsd/
    )
    expect(() => proposalSides(POLICY, { tiers: { money: 'auto' } }, mandate())).toThrow(/fixed/)
    expect(() => proposalSides(MANDATE, { dailyCapUsd: 2 }, mandate())).toThrow(/changes nothing/)
    expect(() => proposalSides(UPKEEP, { times: ['9am'] }, mandate())).toThrow(/HH:MM/)
    expect(() => proposalSides(MANDATE, { paused: true }, mandate({ status: 'draft' }))).toThrow(
      /draft/
    )
  })

  it('finds the mandate a job belongs to', () => {
    const other = mandate({ id: 'mB', schedule: null })
    expect(targetMandate(UPKEEP, [other, mandate()]).id).toBe('mA')
    expect(() => targetMandate({ kind: 'upkeep', id: 'gone' }, [other])).toThrow(/No upkeep job/)
  })

  it('knows when the target has moved on since', () => {
    const { before } = proposalSides(MANDATE, { dailyCapUsd: 5 }, mandate())
    expect(isCurrent(MANDATE, mandate(), before)).toBe(true)
    const raised = mandate({ allowance: { ...mandate().allowance, dailyCapUsd: 3 } })
    expect(isCurrent(MANDATE, raised, before)).toBe(false)
  })
})

describe('proposalRevision', () => {
  it('writes a job edit or removal into the schedule, and tiers over the overrides', () => {
    const m = mandate()
    const narrowed = proposalRevision(UPKEEP, m, { weekdays: [1], enabled: false })
    expect(narrowed.revision!.schedule!.jobs[0]).toMatchObject({ weekdays: [1], enabled: false })
    expect(proposalRevision(UPKEEP, m, { removed: true }).revision!.schedule!.jobs).toEqual([])
    expect(proposalRevision(POLICY, m, { tiers: { merge: 'never' } }).revision).toEqual({
      tierOverrides: { push: 'auto', merge: 'never' }
    })
    expect(proposalRevision(MANDATE, m, { status: 'paused' })).toEqual({
      revision: null,
      status: 'paused'
    })
  })
})

describe('proposal words', () => {
  it('reads each value as the feed shows it', () => {
    const before = {
      dailyCapUsd: 2,
      weekdays: [1, 3] as (1 | 3)[],
      tiers: { merge: 'ask' as const }
    }
    const after = { dailyCapUsd: 5, weekdays: [1] as 1[], tiers: { merge: 'never' as const } }
    expect(proposalRows(before, after)).toEqual([
      { key: 'dailyCapUsd', label: 'Daily paid cap', before: '$2.00', after: '$5.00' },
      { key: 'weekdays', label: 'Weekdays', before: 'Mon Wed', after: 'Mon' },
      { key: 'tier:merge', label: 'merge tier', before: 'ask', after: 'never' }
    ])
    expect(
      describeProposal({ instructions: 'a', runsPerDay: 5 }, { instructions: 'b', runsPerDay: 1 })
    ).toBe('new instructions, Runs per day 5 → 1')
  })
})
