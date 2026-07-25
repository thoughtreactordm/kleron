import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { LOOP_GRAPH_VERSION, LOOP_EXECUTOR_IDS } from '../../../../shared/loop'
import {
  loopGraphCreateShape,
  loopGraphSummary,
  loopGraphUpdateShape,
  loopNodeSchema,
  loopRunSummary
} from './ouroToolSchemas'

describe('ouroToolSchemas', () => {
  const position = { x: 0, y: 0 }

  it('accepts every v1 node discriminator', () => {
    const nodes = [
      {
        id: 't1',
        kind: 'task' as const,
        position,
        prompt: 'do work',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT,
        effort: 'high' as const
      },
      {
        id: 'g1',
        kind: 'guard' as const,
        position,
        guard: {
          deterministic: [
            { kind: 'iterations' as const, max: 3 },
            { kind: 'regex' as const, pattern: 'FAIL', source: 'output' as const }
          ],
          judge: { model: 'ollama:qwen', rubric: 'stop if red' },
          onTrigger: 'pause' as const
        }
      },
      {
        id: 'b1',
        kind: 'branch' as const,
        position,
        routes: { continue: 't1', stop: 'h1' },
        defaultTargetId: 't1'
      },
      {
        id: 'lb1',
        kind: 'loop-back' as const,
        position,
        targetNodeId: 't1',
        until: { kind: 'iterations' as const, max: 5 },
        maxIterations: 5
      },
      {
        id: 'bs1',
        kind: 'board-source' as const,
        position,
        sourceStatus: 'todo',
        stageStatuses: ['in-progress', 'in-review']
      },
      {
        id: 'h1',
        kind: 'human' as const,
        position,
        prompt: 'Approve?',
        decisions: ['approve', 'reject'] as const
      },
      {
        id: 'n1',
        kind: 'notify' as const,
        position,
        message: 'done',
        channel: 'toast' as const
      }
    ]

    for (const node of nodes) {
      expect(loopNodeSchema.parse(node).kind).toBe(node.kind)
    }
  })

  it('round-trips create + update shapes for a full graph payload', () => {
    const create = z.object(loopGraphCreateShape).parse({
      name: 'Full graph',
      id: 'full-graph',
      description: 'all kinds',
      version: LOOP_GRAPH_VERSION,
      defaults: { maxIterations: 4 },
      entryNodeId: 't1',
      nodes: [
        {
          id: 't1',
          kind: 'task',
          position,
          prompt: 'x',
          executorId: LOOP_EXECUTOR_IDS.DELEGATE
        },
        {
          id: 'h1',
          kind: 'human',
          position,
          prompt: 'gate'
        }
      ],
      edges: [{ id: 'e1', source: 't1', target: 'h1', kind: 'flow' }]
    })
    expect(create.nodes).toHaveLength(2)

    const update = z.object(loopGraphUpdateShape).parse({
      loopId: 'full-graph',
      name: 'Full graph v2',
      description: null,
      nodes: create.nodes,
      edges: create.edges,
      entryNodeId: null
    })
    expect(update.loopId).toBe('full-graph')
    expect(update.description).toBeNull()
  })

  it('builds compact list summaries without dumping bodies', () => {
    expect(
      loopGraphSummary({
        id: 'a',
        name: 'A',
        nodes: [1, 2, 3],
        edges: [1],
        defaults: { maxIterations: 2 },
        createdAt: 't0',
        updatedAt: 't1'
      })
    ).toEqual({
      id: 'a',
      name: 'A',
      description: null,
      nodeCount: 3,
      edgeCount: 1,
      defaults: { maxIterations: 2 },
      createdAt: 't0',
      updatedAt: 't1'
    })

    expect(
      loopRunSummary({
        id: 'r1',
        graphId: 'a',
        state: { status: 'paused', iteration: 1, activeNodeId: 'h1', pauseReason: 'gate' },
        createdAt: 't0',
        updatedAt: 't1'
      })
    ).toMatchObject({
      id: 'r1',
      loopId: 'a',
      status: 'paused',
      pauseReason: 'gate'
    })
  })
})
