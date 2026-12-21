import { describe, expect, it } from 'vitest'
import { backgroundTaskIcon } from '../backgroundTaskIcon'

describe('backgroundTaskIcon', () => {
  it('maps delegate jobs to the delegation icon', () => {
    expect(backgroundTaskIcon('delegate')).toBe('i-tabler-users')
  })

  it('keeps the known local_bash + agent/task mappings', () => {
    expect(backgroundTaskIcon('local_bash')).toBe('i-tabler-terminal-2')
    expect(backgroundTaskIcon('some_agent')).toBe('i-tabler-robot')
    expect(backgroundTaskIcon('subtask')).toBe('i-tabler-robot')
  })

  it('falls back to the clock for unknown / missing types', () => {
    expect(backgroundTaskIcon()).toBe('i-tabler-clock')
    expect(backgroundTaskIcon('mystery')).toBe('i-tabler-clock')
  })
})
