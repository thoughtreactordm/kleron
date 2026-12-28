import { describe, expect, it } from 'vitest'
import {
  parsePlacement,
  placementChangeNote,
  placementChangeText,
  placementLabel,
  type ChatPlacement
} from '../chatPlacement'

const checkout: ChatPlacement = { cwd: '/proj', reason: 'fafo', at: 1 }
const worktree: ChatPlacement = {
  cwd: '/proj/.claude/worktrees/wt-1',
  reason: 'worktree-created',
  worktreeId: 'wt-1',
  branch: 'wt/1',
  at: 2
}

describe('chatPlacement', () => {
  it('reads back what was stored', () => {
    expect(parsePlacement(JSON.stringify(worktree))).toEqual(worktree)
    expect(parsePlacement(JSON.stringify(checkout))).toEqual(checkout)
  })

  it('treats a missing, broken or unknown record as none', () => {
    for (const raw of [null, undefined, '', '{', 'null', '{"cwd":"/p"}']) {
      expect(parsePlacement(raw)).toBeNull()
    }
    expect(parsePlacement('{"cwd":"/p","reason":"someday"}')).toBeNull()
  })

  it('names the place, not the path', () => {
    expect(placementLabel(checkout)).toBe('your checkout')
    expect(placementLabel(worktree)).toBe('worktree wt-1')
    expect(placementLabel({ cwd: '/notes', reason: 'no-git', at: 0 })).toBe('notes')
  })

  it('says where a chat moved, to the user and to the agent', () => {
    expect(placementChangeText(checkout, worktree)).toBe(
      'Now working in worktree wt-1, on wt/1. Before: your checkout.'
    )
    expect(placementChangeText(worktree, checkout)).toBe(
      'Now working in your checkout. Before: worktree wt-1.'
    )
    expect(placementChangeNote(checkout, worktree)).toContain(
      'changed from /proj to /proj/.claude/worktrees/wt-1'
    )
  })
})
