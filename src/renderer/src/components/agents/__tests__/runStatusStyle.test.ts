import { describe, it, expect } from 'vitest'
import type { AgentRunStatus } from '@shared/agents/run'
import { runAttention, statusDotClass } from '../runStatusStyle'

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

describe('runAttention', () => {
  it('pills only Needs input, Error and Timed out', () => {
    expect(runAttention('error', false)?.label).toBe('Error')
    expect(runAttention('timed-out', false)?.label).toBe('Timed out')
    for (const status of ['running', 'idle', 'done'] as const) {
      expect(runAttention(status, false)).toBeUndefined()
    }
  })

  it('lets Needs input win over any status', () => {
    expect(runAttention('running', true)?.label).toBe('Needs input')
    expect(runAttention('error', true)?.label).toBe('Needs input')
  })
})
