import { describe, it, expect } from 'vitest'
import type { AgentRunStatus } from '@shared/agents/run'
import { statusDotClass, statusChipClass } from '../runStatusStyle'

// Every AgentRunStatus must map to a stable, distinct class so the sidebar badge
// (C6) and AgentRunCard read identically. These lock the exact semantics shared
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

describe('statusChipClass', () => {
  const cases: Array<[AgentRunStatus, string]> = [
    ['running', '@2xs:bg-primary/10 text-primary'],
    ['idle', '@2xs:bg-info/10 text-info'],
    ['done', '@2xs:bg-success/10 text-success'],
    ['error', '@2xs:bg-error/10 text-error'],
    ['timed-out', '@2xs:bg-warning/10 text-warning']
  ]

  it.each(cases)('maps %s → %s', (status, expected) => {
    expect(statusChipClass(status)).toBe(expected)
  })
})
