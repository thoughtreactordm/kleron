import { describe, expect, it } from 'vitest'
import type { LoopRunEvent, RunState } from '@shared/loop'
import {
  applyRunEventToNodeStatuses,
  budgetRatio,
  formatTokens,
  formatUsd,
  nodeStatusFromIteration,
  nodeStatusFromRun,
  traceFromEvent
} from './runOverlay'

function baseState(over: Partial<RunState> = {}): RunState {
  return {
    status: 'running',
    iteration: 0,
    budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
    activeNodeId: 'n1',
    ...over
  }
}

function evt(over: Partial<LoopRunEvent> & Pick<LoopRunEvent, 'type'>): LoopRunEvent {
  return {
    runId: 'run1',
    graphId: 'g1',
    state: baseState(),
    at: '2026-07-24T12:00:00.000Z',
    ...over
  }
}

describe('runOverlay helpers', () => {
  it('maps run + iteration statuses onto node paint states', () => {
    expect(nodeStatusFromRun('awaiting-remote')).toBe('awaiting-remote')
    expect(nodeStatusFromRun('paused')).toBe('paused')
    expect(nodeStatusFromIteration('failed')).toBe('failed')
    expect(nodeStatusFromIteration('done')).toBe('done')
  })

  it('paints nodes on enter/exit and pause', () => {
    let map = applyRunEventToNodeStatuses(
      {},
      evt({
        type: 'node-entered',
        iteration: {
          id: 'i1',
          runId: 'run1',
          iteration: 0,
          nodeId: 'n1',
          nodeKind: 'task',
          startedAt: '2026-07-24T12:00:00.000Z',
          status: 'running'
        }
      })
    )
    expect(map.n1).toBe('running')

    map = applyRunEventToNodeStatuses(
      map,
      evt({
        type: 'run-paused',
        state: baseState({ status: 'paused', activeNodeId: 'n1', pauseReason: 'guard' })
      })
    )
    expect(map.n1).toBe('paused')

    map = applyRunEventToNodeStatuses(
      map,
      evt({
        type: 'node-exited',
        iteration: {
          id: 'i1',
          runId: 'run1',
          iteration: 0,
          nodeId: 'n1',
          nodeKind: 'task',
          startedAt: '2026-07-24T12:00:00.000Z',
          endedAt: '2026-07-24T12:00:01.000Z',
          status: 'done'
        }
      })
    )
    expect(map.n1).toBe('done')
  })

  it('settles in-flight nodes when the run finishes', () => {
    let map = applyRunEventToNodeStatuses(
      {},
      evt({
        type: 'node-entered',
        iteration: {
          id: 'i1',
          runId: 'run1',
          iteration: 0,
          nodeId: 'n1',
          nodeKind: 'task',
          startedAt: '2026-07-24T12:00:00.000Z',
          status: 'running'
        }
      })
    )
    map = applyRunEventToNodeStatuses(
      map,
      evt({
        type: 'node-entered',
        state: baseState({ activeNodeId: 'n2' }),
        iteration: {
          id: 'i2',
          runId: 'run1',
          iteration: 1,
          nodeId: 'n2',
          nodeKind: 'loop-back',
          startedAt: '2026-07-24T12:00:01.000Z',
          status: 'running'
        }
      })
    )
    expect(map.n1).toBe('running')
    expect(map.n2).toBe('running')

    map = applyRunEventToNodeStatuses(
      map,
      evt({
        type: 'run-done',
        state: baseState({ status: 'done', activeNodeId: 'n2', iteration: 3 })
      })
    )
    expect(map.n1).toBe('done')
    expect(map.n2).toBe('done')

    map = applyRunEventToNodeStatuses(
      { a: 'running', b: 'done', c: 'paused' },
      evt({
        type: 'run-killed',
        state: baseState({ status: 'killed', activeNodeId: 'a' }),
        reason: 'user'
      })
    )
    expect(map.a).toBe('failed')
    expect(map.b).toBe('done')
    expect(map.c).toBe('failed')
  })

  it('computes budget ratios and formats spend', () => {
    expect(budgetRatio(25, 100)).toBe(0.25)
    expect(budgetRatio(50, 0)).toBeNull()
    expect(formatTokens(12_500)).toBe('13k')
    expect(formatTokens(1_250)).toBe('1.3k')
    expect(formatUsd(0.042)).toBe('$0.042')
  })

  it('builds a readable trace row from events', () => {
    const row = traceFromEvent(
      evt({
        type: 'run-killed',
        reason: 'user',
        state: baseState({ status: 'killed' })
      })
    )
    expect(row.label).toBe('Killed')
    expect(row.detail).toBe('user')
    expect(row.tone).toBe('error')
  })
})
