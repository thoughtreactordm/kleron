import { describe, expect, it } from 'vitest'
import { buildMissionWorktreeBranch } from '../missions'

describe('buildMissionWorktreeBranch', () => {
  it('builds a clean mission/<mission-slug>/<milestone-slug> branch name', () => {
    expect(buildMissionWorktreeBranch('Ship Hub 2.0', 'Persistence & Dispatch')).toBe(
      'mission/ship-hub-2-0/persistence-dispatch'
    )
  })

  it('sanitizes git-unsafe characters, slashes, dots, .lock suffixes, and diacritics', () => {
    expect(
      buildMissionWorktreeBranch('Café/Auth..Fix~1^2:3?4*5[6]\\ref.lock', '  Add @tests!  ')
    ).toBe('mission/cafe-auth-fix-1-2-3-4-5-6-ref/add-tests')
  })

  it('falls back to default segments when inputs sanitize to empty', () => {
    expect(buildMissionWorktreeBranch('   ///...   ', '!!!')).toBe('mission/mission/milestone')
  })

  it('caps overly long segments cleanly without trailing hyphens', () => {
    const longMission = 'a'.repeat(45) + '-overflow-segment-here'
    const longMilestone = 'b'.repeat(60)
    const branch = buildMissionWorktreeBranch(longMission, longMilestone)
    const parts = branch.split('/')
    expect(parts).toHaveLength(3)
    expect(parts[0]).toBe('mission')
    expect(parts[1].length).toBeLessThanOrEqual(48)
    expect(parts[2].length).toBeLessThanOrEqual(48)
    expect(parts[1].endsWith('-')).toBe(false)
    expect(parts[2].endsWith('-')).toBe(false)
  })
})
