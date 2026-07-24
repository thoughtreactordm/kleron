import { describe, expect, it } from 'vitest'
import type { IterationRecord, LoopGraph, LoopRunEvent, RunState } from '@shared/loop'
import {
  gateFromPause,
  isAlarmGate,
  notifyAlertFromEvent,
  resolveNotifyDelivery
} from './checkpointUx'

function baseGraph(nodes: LoopGraph['nodes']): LoopGraph {
  return {
    version: 1,
    id: 'g1',
    name: 'Test',
    nodes,
    edges: [],
    defaults: { maxIterations: 3 }
  }
}

function paused(activeNodeId: string, pauseReason?: string): RunState {
  return {
    status: 'paused',
    iteration: 0,
    budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
    activeNodeId,
    pauseReason
  }
}

function iter(
  partial: Partial<IterationRecord> & Pick<IterationRecord, 'nodeId' | 'nodeKind'>
): IterationRecord {
  return {
    id: 'it1',
    runId: 'r1',
    iteration: 0,
    startedAt: '2026-07-24T00:00:00.000Z',
    status: 'done',
    ...partial
  }
}

function exited(iteration: IterationRecord): LoopRunEvent {
  return {
    type: 'node-exited',
    runId: 'r1',
    graphId: 'g1',
    at: '2026-07-24T00:00:01.000Z',
    state: {
      status: 'running',
      iteration: 0,
      budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
      activeNodeId: iteration.nodeId
    },
    iteration
  }
}

describe('gateFromPause', () => {
  it('builds a human checkpoint with allowed decisions', () => {
    const graph = baseGraph([
      {
        id: 'h1',
        kind: 'human',
        position: { x: 0, y: 0 },
        prompt: 'Ship it?',
        decisions: ['approve', 'reject']
      }
    ])
    const gate = gateFromPause(graph, paused('h1', 'Ship it?'))
    expect(gate).toMatchObject({
      kind: 'human',
      nodeId: 'h1',
      reason: 'Ship it?',
      decisions: ['approve', 'reject'],
      isAlarm: false
    })
  })

  it('marks a guard alarm pause and surfaces verdict + reason', () => {
    const graph = baseGraph([
      {
        id: 'g',
        kind: 'guard',
        position: { x: 0, y: 0 },
        guard: { deterministic: [], onTrigger: 'alarm', message: 'Budget blown' }
      }
    ])
    const gate = gateFromPause(
      graph,
      paused('g', 'Budget blown'),
      iter({ nodeId: 'g', nodeKind: 'guard', verdict: 'alarm', reason: 'Budget blown' })
    )
    expect(gate?.kind).toBe('alarm')
    expect(gate?.isAlarm).toBe(true)
    expect(gate?.verdict).toBe('alarm')
    expect(gate?.reason).toBe('Budget blown')
    expect(isAlarmGate(gate)).toBe(true)
  })

  it('treats notify+alarm nodes as alarm gates', () => {
    const graph = baseGraph([
      {
        id: 'n',
        kind: 'notify',
        position: { x: 0, y: 0 },
        message: 'Wake up',
        channel: 'alarm'
      }
    ])
    const gate = gateFromPause(graph, paused('n', 'Wake up'))
    expect(gate?.kind).toBe('alarm')
    expect(gate?.isAlarm).toBe(true)
  })

  it('returns null for soft pauses on non-gate nodes', () => {
    const graph = baseGraph([
      {
        id: 't',
        kind: 'task',
        position: { x: 0, y: 0 },
        prompt: 'do',
        executorId: 'local-agent'
      }
    ])
    expect(gateFromPause(graph, paused('t', 'manual'))).toBeNull()
  })

  it('returns null when not paused', () => {
    const graph = baseGraph([{ id: 'h1', kind: 'human', position: { x: 0, y: 0 }, prompt: 'x' }])
    expect(
      gateFromPause(graph, {
        status: 'running',
        iteration: 0,
        budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
        activeNodeId: 'h1'
      })
    ).toBeNull()
  })
})

describe('notifyAlertFromEvent', () => {
  it('detects guard notify actions', () => {
    const alert = notifyAlertFromEvent(
      exited(
        iter({
          nodeId: 'g',
          nodeKind: 'guard',
          verdict: 'notify',
          reason: 'lint warnings'
        })
      )
    )
    expect(alert).toMatchObject({
      message: 'lint warnings',
      channel: 'toast',
      nodeId: 'g'
    })
  })

  it('detects NotifyNode toast/push and ignores alarm', () => {
    expect(
      notifyAlertFromEvent(
        exited(
          iter({
            nodeId: 'n1',
            nodeKind: 'notify',
            reason: 'notify:toast',
            summary: 'Hello'
          })
        )
      )?.channel
    ).toBe('toast')

    expect(
      notifyAlertFromEvent(
        exited(
          iter({
            nodeId: 'n2',
            nodeKind: 'notify',
            reason: 'notify:push',
            summary: 'Ping'
          })
        )
      )?.channel
    ).toBe('push')

    expect(
      notifyAlertFromEvent(
        exited(
          iter({
            nodeId: 'n3',
            nodeKind: 'notify',
            reason: 'notify:alarm',
            summary: 'Siren'
          })
        )
      )
    ).toBeNull()
  })
})

describe('resolveNotifyDelivery', () => {
  it('respects enabled + settings channel', () => {
    expect(resolveNotifyDelivery('toast', 'toast', true)).toEqual({ toast: true, push: false })
    expect(resolveNotifyDelivery('toast', 'push', true)).toEqual({ toast: false, push: true })
    expect(resolveNotifyDelivery('toast', 'both', true)).toEqual({ toast: true, push: true })
    expect(resolveNotifyDelivery('toast', 'both', false)).toEqual({ toast: false, push: false })
  })

  it('honours explicit node push even when settings prefer toast', () => {
    expect(resolveNotifyDelivery('push', 'toast', true)).toEqual({ toast: false, push: true })
  })
})
