import { describe, expect, it } from 'vitest'
import { spaceContextualSubline } from '../spaceSubline'

describe('spaceContextualSubline (WS73-2 / HB8)', () => {
  it('prioritizes waiting action text over running agents and ready-to-review', () => {
    const res = spaceContextualSubline({
      attention: [{ label: 'Choose mission storage format' }],
      agents: [{ name: 'Build Hub', step: 'Running vitest' }],
      readyToReview: true
    })

    expect(res).toEqual({
      text: 'Choose mission storage format',
      tone: 'warning',
      textClass: 'text-warning'
    })
  })

  it('prefers richer contextual waiting detail over a bare generic "Waiting" label', () => {
    const res = spaceContextualSubline({
      attention: [{ label: 'Waiting' }, { label: 'Allow firmware upload' }],
      agents: []
    })

    expect(res).toEqual({
      text: 'Allow firmware upload',
      tone: 'warning',
      textClass: 'text-warning'
    })
  })

  it('returns the running agent title (and informative step) in text-muted when nothing waits', () => {
    expect(
      spaceContextualSubline({
        attention: [],
        agents: [{ name: 'Refactor auth', step: 'Running vitest' }],
        readyToReview: true
      })
    ).toEqual({
      text: 'Refactor auth · Running vitest',
      tone: 'muted',
      textClass: 'text-muted'
    })

    expect(
      spaceContextualSubline({
        attention: [],
        agents: [{ name: 'Build landing page', step: 'Working' }]
      })
    ).toEqual({
      text: 'Build landing page',
      tone: 'muted',
      textClass: 'text-muted'
    })
  })

  it('returns "Ready to review" in text-success when a completed reviewable run exists and nothing waits or runs', () => {
    expect(
      spaceContextualSubline({
        attention: [],
        agents: [],
        readyToReview: true
      })
    ).toEqual({
      text: 'Ready to review',
      tone: 'success',
      textClass: 'text-success'
    })
  })

  it('returns null when idle instead of generic "Live", "Idle", or "Nothing running" filler', () => {
    const res = spaceContextualSubline({
      attention: [],
      agents: [],
      readyToReview: false
    })

    expect(res).toBeNull()
  })
})
