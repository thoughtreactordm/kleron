import { describe, expect, it } from 'vitest'
import type { SquadFamiliarStatus, SquadSummary } from '@shared/familiar/squadThread'
import {
  familiarToneTextClass,
  presentFamiliarsOpsBanner,
  presentFamiliarStatus
} from '../presentFamiliarStatus'

function makeStoreStatus(overrides: Partial<SquadFamiliarStatus> = {}): SquadFamiliarStatus {
  return {
    familiar: 'vivi',
    state: 'idle',
    asks: [],
    job: null,
    nextUp: [],
    tally: { doneToday: 0, inReview: 0, nextUp: 0 },
    waitReason: null,
    paused: false,
    squadPaused: false,
    lastFinishedAt: null,
    ...overrides
  }
}

describe('presentFamiliarStatus', () => {
  it('maps idle, working, needs, asleep, and done expressions cleanly', () => {
    expect(presentFamiliarStatus({ status: 'idle' })).toMatchObject({
      label: 'Idle',
      tone: 'neutral',
      expression: 'idle',
      hasAsks: false,
      paused: false,
      badgeLabel: 'Idle',
      badgeColor: 'neutral'
    })

    expect(
      presentFamiliarStatus({ status: 'working', activeJobTitle: 'Audit wiki links' })
    ).toMatchObject({
      label: 'Audit wiki links',
      tone: 'primary',
      expression: 'working',
      hasAsks: false,
      paused: false,
      badgeLabel: 'Working',
      badgeColor: 'success'
    })

    expect(presentFamiliarStatus({ status: 'needs-you', asksCount: 2 })).toMatchObject({
      label: 'Needs you (2)',
      tone: 'warning',
      expression: 'needs',
      hasAsks: true,
      paused: false,
      badgeLabel: 'Needs you',
      badgeColor: 'warning'
    })

    expect(presentFamiliarStatus({ status: 'waiting', waitReason: 'Quota reserve' })).toMatchObject(
      {
        label: 'Quota reserve',
        tone: 'muted',
        expression: 'asleep',
        hasAsks: false,
        paused: false,
        badgeLabel: 'Waiting',
        banner: { icon: 'i-tabler-clock', text: 'Quota reserve' }
      }
    )

    expect(presentFamiliarStatus({ status: 'idle', done: true })).toMatchObject({
      label: 'Just finished',
      tone: 'primary',
      expression: 'done',
      badgeLabel: 'Just finished',
      badgeColor: 'success'
    })
  })

  it('prioritizes open asks above working, paused, and all-paused states', () => {
    const result = presentFamiliarStatus({
      status: makeStoreStatus({
        state: 'working',
        job: { id: 'j1', title: 'Fix CI', spaceId: 'sp1', chatId: 'c1', startedAt: 100 },
        asks: [{ id: 'a1', label: 'Approve deploy', createdAt: 100 }],
        paused: true,
        squadPaused: true
      })
    })

    expect(result).toMatchObject({
      label: 'Needs you (1)',
      tone: 'warning',
      expression: 'needs',
      hasAsks: true,
      paused: true,
      badgeLabel: 'Needs you',
      badgeColor: 'warning'
    })
  })

  it('distinguishes individual pause from global all-paused and keeps working jobs visible', () => {
    const selfPaused = presentFamiliarStatus({
      status: 'paused',
      paused: true,
      allPaused: false
    })
    expect(selfPaused).toMatchObject({
      label: 'Paused',
      tone: 'muted',
      expression: 'asleep',
      paused: true,
      banner: { icon: 'i-tabler-player-pause', text: 'Paused: nothing new starts.' }
    })

    const allPaused = presentFamiliarStatus({
      status: 'idle',
      paused: false,
      allPaused: true
    })
    expect(allPaused).toMatchObject({
      label: 'All paused',
      tone: 'muted',
      expression: 'asleep',
      paused: true,
      banner: { icon: 'i-tabler-player-pause', text: 'All Familiars are paused.' }
    })

    const workingWhilePaused = presentFamiliarStatus({
      status: makeStoreStatus({
        state: 'working',
        paused: true,
        job: { id: 'j2', title: 'Finish lint pass', spaceId: 'sp1', chatId: 'c2', startedAt: 100 }
      })
    })
    expect(workingWhilePaused).toMatchObject({
      label: 'Finish lint pass',
      tone: 'primary',
      expression: 'working',
      paused: true,
      banner: { icon: 'i-tabler-player-pause', text: 'Paused: nothing new starts.' }
    })
  })

  it('handles active job title vs lastNote fallback and store tally next-up copy', () => {
    expect(
      presentFamiliarStatus({
        status: 'working',
        activeJobTitle: 'Ship docs update',
        lastNote: 'Old note'
      }).label
    ).toBe('Ship docs update')

    expect(
      presentFamiliarStatus({
        status: 'working',
        activeJobTitle: '   ',
        lastNote: 'Checking PR feedback'
      }).label
    ).toBe('Checking PR feedback')

    expect(presentFamiliarStatus({ status: 'working' }).label).toBe('Working')

    expect(
      presentFamiliarStatus({
        status: makeStoreStatus({ state: 'idle', tally: { doneToday: 1, inReview: 0, nextUp: 3 } }),
        lastNote: 'Keep docs crisp'
      }).label
    ).toBe('Keep docs crisp')

    expect(
      presentFamiliarStatus({
        status: makeStoreStatus({ state: 'idle', tally: { doneToday: 1, inReview: 0, nextUp: 3 } })
      }).label
    ).toBe('Idle · 3 next up')
  })

  it('presents switched-off Familiars as asleep and muted', () => {
    const off = presentFamiliarStatus({
      status: makeStoreStatus({ state: 'idle' }),
      on: false
    })
    expect(off).toMatchObject({
      label: 'Switched off',
      tone: 'muted',
      expression: 'asleep',
      hasAsks: false,
      paused: false,
      badgeLabel: 'Switched off',
      banner: { icon: 'i-tabler-power', text: 'Switched off: takes no new work.' }
    })
  })

  it('maps status tones to semantic text classes', () => {
    expect(familiarToneTextClass('warning')).toBe('text-warning')
    expect(familiarToneTextClass('primary')).toBe('text-primary')
    expect(familiarToneTextClass('muted')).toBe('text-dimmed')
    expect(familiarToneTextClass('neutral')).toBe('text-muted')
  })
})

describe('presentFamiliarsOpsBanner', () => {
  const helpers = {
    nameOf: (id: string) => (id === 'vivi' ? 'Vivi' : id),
    brandName: (brand: string) => (brand === 'claude' ? 'Claude' : brand),
    formatClock: () => '09:30'
  }

  it('returns null for null summary or healthy running state', () => {
    expect(presentFamiliarsOpsBanner(null, helpers)).toBeNull()
    const clean: SquadSummary = {
      paused: null,
      allowance: { spentUsd: 2.5, capUsd: 10, resetsAt: Date.now() + 86_400_000, holding: 0 },
      quota: null,
      next: null,
      brief: null
    }
    expect(presentFamiliarsOpsBanner(clean, helpers)).toBeNull()
  })

  it('prioritizes global pause over allowance holding and quota wait', () => {
    const summary: SquadSummary = {
      paused: { since: 1000, parked: 2 },
      allowance: { spentUsd: 10, capUsd: 10, resetsAt: Date.now() + 86_400_000, holding: 1 },
      quota: {
        brand: 'claude',
        label: '5h window',
        percentUsed: 95,
        resetsAt: null,
        reservePercent: 85,
        waiting: ['vivi']
      },
      next: null,
      brief: null
    }

    expect(presentFamiliarsOpsBanner(summary, helpers)).toMatchObject({
      text: 'Paused since 09:30',
      warning: true,
      parked: true
    })
  })

  it('formats allowance spent and quota waiting banners', () => {
    const allowanceHeld: SquadSummary = {
      paused: null,
      allowance: { spentUsd: 10, capUsd: 10, resetsAt: Date.UTC(2026, 11, 28, 12), holding: 2 },
      quota: null,
      next: null,
      brief: null
    }
    expect(presentFamiliarsOpsBanner(allowanceHeld, helpers)).toMatchObject({
      warning: true,
      raise: true
    })
    expect(presentFamiliarsOpsBanner(allowanceHeld, helpers)?.text).toContain(
      'Allowance spent · 2 jobs waiting'
    )

    const quotaWait: SquadSummary = {
      paused: null,
      allowance: { spentUsd: 1, capUsd: 10, resetsAt: Date.now(), holding: 0 },
      quota: {
        brand: 'claude',
        label: '5h window',
        percentUsed: 92,
        resetsAt: null,
        reservePercent: 85,
        waiting: ['vivi']
      },
      next: null,
      brief: null
    }
    expect(presentFamiliarsOpsBanner(quotaWait, helpers)).toMatchObject({
      text: 'Vivi waiting for the Claude 5h window',
      warning: false
    })
  })
})
