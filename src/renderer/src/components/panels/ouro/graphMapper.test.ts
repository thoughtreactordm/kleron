import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import {
  fromFlowEdges,
  fromFlowNodes,
  serializeCanvas,
  syncBranchRoutes,
  toFlowEdges,
  toFlowNodes,
  toPlain
} from './graphMapper'
import type { LoopGraph, LoopNode } from '@shared/loop'
import { LOOP_EXECUTOR_IDS, LOOP_GRAPH_VERSION } from '@shared/loop'

function sampleNodes(): LoopNode[] {
  return [
    {
      id: 't1',
      kind: 'task',
      label: 'Do work',
      position: { x: 10, y: 20 },
      prompt: 'hello',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    {
      id: 'b1',
      kind: 'branch',
      label: 'Route',
      position: { x: 200, y: 20 },
      routes: { continue: 't1' }
    }
  ]
}

describe('ouro graphMapper', () => {
  it('round-trips nodes and edges through Vue Flow shapes', () => {
    const nodes = sampleNodes()
    const edges = [
      { id: 'e1', source: 'b1', target: 't1', kind: 'branch' as const, label: 'continue' as const }
    ]

    const flowNodes = toFlowNodes(nodes)
    const flowEdges = toFlowEdges(edges, nodes)
    expect(flowEdges[0]?.sourceHandle).toBe('h-left')
    expect(flowEdges[0]?.targetHandle).toBe('h-right')
    expect(flowEdges[0]?.markerEnd).toBeDefined()
    const backNodes = fromFlowNodes(flowNodes)
    const backEdges = fromFlowEdges(flowEdges)

    expect(backNodes).toEqual(nodes)
    expect(backEdges).toEqual(edges)
  })

  it('syncs branch routes from labeled edges', () => {
    const nodes: LoopNode[] = [
      {
        id: 'b1',
        kind: 'branch',
        position: { x: 0, y: 0 },
        routes: { stale: 'gone' }
      },
      {
        id: 't1',
        kind: 'task',
        position: { x: 1, y: 1 },
        prompt: '',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
      }
    ]
    const edges = [{ id: 'e1', source: 'b1', target: 't1', label: 'approve' as const }]
    const synced = syncBranchRoutes(nodes, edges)
    const branch = synced.find((n) => n.id === 'b1')
    expect(branch?.kind).toBe('branch')
    if (branch?.kind === 'branch') {
      expect(branch.routes).toEqual({ approve: 't1' })
    }
  })

  it('serializeCanvas preserves graph metadata and synced routes', () => {
    const graph: LoopGraph = {
      version: LOOP_GRAPH_VERSION,
      id: 'demo',
      name: 'Demo',
      nodes: sampleNodes(),
      edges: [],
      defaults: { maxIterations: 5 },
      entryNodeId: 't1'
    }
    const flowNodes = toFlowNodes(graph.nodes)
    const flowEdges = toFlowEdges([
      { id: 'e1', source: 'b1', target: 't1', kind: 'branch', label: 'continue' }
    ])
    const payload = serializeCanvas(graph, flowNodes, flowEdges)
    expect(payload.name).toBe('Demo')
    expect(payload.entryNodeId).toBe('t1')
    expect(payload.defaults.maxIterations).toBe(5)
    const branch = payload.nodes.find((n) => n.id === 'b1')
    expect(branch?.kind).toBe('branch')
    if (branch?.kind === 'branch') {
      expect(branch.routes.continue).toBe('t1')
    }
  })

  it('clones Vue reactive node data for IPC-safe saves', () => {
    const plain = sampleNodes()[0]!
    const proxied = reactive({
      id: plain.id,
      type: plain.kind,
      position: { ...plain.position },
      data: { loop: reactive(plain) }
    })

    expect(() => structuredClone(proxied.data.loop)).toThrow()
    const cloned = toPlain(proxied.data.loop)
    expect(cloned.kind).toBe('task')
    expect(cloned).not.toBe(proxied.data.loop)

    const [roundTrip] = fromFlowNodes([proxied as never])
    expect(roundTrip?.id).toBe(plain.id)
    expect(() => structuredClone(roundTrip)).not.toThrow()
  })
})
