import { describe, expect, it } from 'vitest'
import type { FamiliarNotice } from '../../../shared/familiar/types'
import { PUSH_EVENT_TYPES, pushContent, waitingLine } from '../push'

const approval: FamiliarNotice = {
  kind: 'approval',
  title: 'Pip needs your approval',
  body: 'Push wt/fix to origin: src/secret/path.ts changed',
  itemId: 'approval:a1',
  push: 'approval',
  accessId: 'mA',
  waiting: { approvals: 1, parked: 0 }
}

describe("Familiar's push content (spec-familiar-p3 P9)", () => {
  it('sends the title and a count line, never the body, at high priority for an approval', () => {
    expect(pushContent(approval)).toEqual({
      title: 'Pip needs your approval',
      message: '1 approval waits on you.',
      priority: 4,
      tags: ['raised_hand']
    })
    const finished = pushContent({
      ...approval,
      kind: 'report',
      push: 'finished',
      waiting: { approvals: 2, parked: 1 }
    })
    expect(finished).toMatchObject({
      message: '2 approvals and 1 parked run wait on you.',
      priority: 3
    })
    expect(JSON.stringify(finished)).not.toContain('secret')
  })

  it('has no push content for a notice with no away event', () => {
    const { push: _push, ...plain } = approval
    void _push
    expect(pushContent(plain)).toBeNull()
  })

  it('says when nothing waits', () => {
    expect(waitingLine(undefined)).toBe('Nothing waits on you.')
    expect(waitingLine({ approvals: 0, parked: 2 })).toBe('2 parked runs wait on you.')
  })

  it('pushes approvals and parked runs as attention, finished and brief as familiar', () => {
    expect(PUSH_EVENT_TYPES).toEqual({
      approval: 'attention',
      parked: 'attention',
      finished: 'familiar',
      brief: 'familiar'
    })
  })
})
