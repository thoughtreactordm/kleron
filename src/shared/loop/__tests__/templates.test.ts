/**
 * LM-21 — starter template catalog is electron-free and instantiable.
 */
import { describe, expect, it } from 'vitest'
import {
  LOOP_EXECUTOR_IDS,
  LOOP_GRAPH_VERSION,
  OURO_TEMPLATES,
  instantiateOuroTemplate,
  ouroTemplateMeta,
  shippedOuroTemplateGraph,
  type LoopGraph
} from '../index'

describe('shared/loop templates (LM-21)', () => {
  it('exports three starter templates with picker metadata', () => {
    expect(OURO_TEMPLATES.map((t) => t.id)).toEqual([
      'fix-until-green',
      'card-pipeline',
      'review-loop'
    ])
    expect(ouroTemplateMeta('fix-until-green')?.name).toBe('Fix until green')
    expect(ouroTemplateMeta('nope')).toBeUndefined()
  })

  it('ships fix-until-green with Task→Guard→Branch→LoopBack entry', () => {
    const create = shippedOuroTemplateGraph('fix-until-green')
    expect(create.id).toBe('fix-until-green')
    expect(create.entryNodeId).toBe('task-fix')
    expect(create.nodes?.map((n) => n.kind)).toEqual([
      'task',
      'guard',
      'branch',
      'loop-back',
      'notify',
      'notify'
    ])
    const loop = create.nodes?.find((n) => n.kind === 'loop-back')
    expect(loop?.kind === 'loop-back' && loop.targetNodeId).toBe('task-fix')
  })

  it('ships card-pipeline with BoardSource entry and stages', () => {
    const create = shippedOuroTemplateGraph('card-pipeline')
    expect(create.entryNodeId).toBe('board')
    const board = create.nodes?.find((n) => n.kind === 'board-source')
    expect(board?.kind === 'board-source' && board.sourceStatus).toBe('todo')
    expect(board?.kind === 'board-source' && board.stageStatuses).toEqual([
      'in-progress',
      'in-review',
      'done'
    ])
  })

  it('ships review-loop with Human checkpoint decisions', () => {
    const create = shippedOuroTemplateGraph('review-loop')
    const human = create.nodes?.find((n) => n.kind === 'human')
    expect(human?.kind === 'human' && human.decisions).toEqual([
      'approve',
      'reject',
      'edit-and-continue'
    ])
  })

  it('remints node ids when instantiating a clone', () => {
    let n = 0
    const create = instantiateOuroTemplate('fix-until-green', {
      name: 'My green loop',
      mintId: () => `uuid-${++n}`
    })
    expect(create.name).toBe('My green loop')
    expect(create.id).toBeUndefined()
    expect(create.entryNodeId).toBe('uuid-1')
    const ids = new Set(create.nodes?.map((node) => node.id))
    expect(ids.size).toBe(create.nodes?.length)
    expect([...ids].every((id) => id.startsWith('uuid-'))).toBe(true)

    const loop = create.nodes?.find((node) => node.kind === 'loop-back')
    expect(loop?.kind === 'loop-back' && loop.targetNodeId).toBe(create.entryNodeId)
  })

  it('builds a LoopGraph-shaped payload with versionable fields', () => {
    const create = shippedOuroTemplateGraph('card-pipeline')
    const graph: LoopGraph = {
      version: LOOP_GRAPH_VERSION,
      id: create.id!,
      name: create.name,
      description: create.description,
      nodes: create.nodes!,
      edges: create.edges!,
      defaults: { maxIterations: create.defaults!.maxIterations!, ...create.defaults },
      entryNodeId: create.entryNodeId
    }
    expect(graph.defaults.executorId).toBe(LOOP_EXECUTOR_IDS.LOCAL_AGENT)
    expect(graph.edges.length).toBeGreaterThan(0)
  })

  it('throws on unknown template id', () => {
    expect(() => instantiateOuroTemplate('nope')).toThrow(/Unknown Ouro template/)
  })
})
