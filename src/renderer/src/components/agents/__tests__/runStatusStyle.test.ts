import { describe, it, expect } from 'vitest'
import type { AgentRunStatus } from '@shared/agents/run'
import { statusDotClass } from '../runStatusStyle'

// Every AgentRunStatus must map to a stable, distinct class so the sidebar badge
// (C6) and AgentRunRow read identically. These lock the exact semantics shared
// across both surfaces.

describe('statusDotClass', () => {
  const cases: Array<[AgentRunStatus, string]> = [
    ['running', 'bg-primary animate-pulse'],
    ['idle', 'bg-info'],
    ['done', 'bg-success'],
    ['error', 'bg-error'],
    ['timed-out', 'bg-warning']
  ]

  it.each(cases)('maps %s → %s', (status, expected) => {
    expect(statusDotClass(status)).toBe(expected)
  })
})
