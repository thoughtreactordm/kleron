import { describe, expect, it } from 'vitest'
import { backgroundTaskIcon } from '../backgroundTaskIcon'

describe('backgroundTaskIcon', () => {
  it('maps delegate jobs to the delegation icon', () => {
    expect(backgroundTaskIcon('delegate')).toBe('i-lucide-users')
  })

  it('keeps the known local_bash + agent/task mappings', () => {
    expect(backgroundTaskIcon('local_bash')).toBe('i-lucide-terminal')
    expect(backgroundTaskIcon('some_agent')).toBe('i-lucide-bot')
    expect(backgroundTaskIcon('subtask')).toBe('i-lucide-bot')
  })

  it('falls back to the clock for unknown / missing types', () => {
    expect(backgroundTaskIcon()).toBe('i-lucide-clock')
    expect(backgroundTaskIcon('mystery')).toBe('i-lucide-clock')
  })
})
