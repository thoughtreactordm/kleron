// ---------------------------------------------------------------------------
// Ouro canvas — LoopGraph ⇄ Vue Flow element mapping (LM-13)
// ---------------------------------------------------------------------------

import { toRaw } from 'vue'
import { MarkerType, type Edge, type Node } from '@vue-flow/core'
import type { BranchNode, LoopEdge, LoopGraph, LoopNode, LoopNodeKind } from '@shared/loop'
import { pickHandleIds } from './handleRouting'
import { kindMeta } from './nodeKinds'

/** Vue Flow node data payload — the full {@link LoopNode}. */
export type OuroNodeData = {
  loop: LoopNode
}

export type OuroFlowNode = Node<OuroNodeData>
export type OuroFlowEdge = Edge<{ kind?: LoopEdge['kind'] }>

/**
 * Plain JSON clone. Vue Flow wraps `data` in reactive proxies that
 * `structuredClone` and Electron IPC both reject ("could not be cloned"),
 * which made Save silently fail while "Unsaved" stayed visible.
 */
export function toPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(toRaw(value as object))) as T
}

export function toFlowNodes(nodes: LoopNode[]): OuroFlowNode[] {
  return nodes.map((loop) => ({
    id: loop.id,
    type: loop.kind,
    position: { ...loop.position },
    label: loop.label ?? kindMeta(loop.kind).label,
    data: { loop: toPlain(loop) }
  }))
}

export function toFlowEdges(edges: LoopEdge[], nodes: LoopNode[] = []): OuroFlowEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return edges.map((edge) => {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    const handles =
      source && target
        ? pickHandleIds(source.position, target.position)
        : { sourceHandle: 'h-right' as const, targetHandle: 'h-left' as const }
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
      label: edge.label,
      data: { kind: edge.kind ?? 'flow' },
      animated: edge.kind === 'branch',
      markerEnd: MarkerType.ArrowClosed
    }
  })
}

export function fromFlowNodes(nodes: Array<Node<OuroNodeData>>): LoopNode[] {
  return nodes.map((n) => {
    const kind = (n.type as LoopNodeKind | undefined) ?? n.data?.loop?.kind ?? 'task'
    const source =
      n.data?.loop ??
      ({
        id: n.id,
        kind,
        position: { x: n.position.x, y: n.position.y }
      } as LoopNode)
    const loop = toPlain(source)
    loop.id = n.id
    loop.position = { x: n.position.x, y: n.position.y }
    if (typeof n.label === 'string' && n.label.trim()) {
      loop.label = n.label
    }
    return loop
  })
}

export function fromFlowEdges(edges: Edge[]): LoopEdge[] {
  return edges.map((e) => {
    const kind = (e.data as { kind?: LoopEdge['kind'] } | undefined)?.kind ?? 'flow'
    const label =
      typeof e.label === 'string' && e.label.trim()
        ? (e.label.trim() as LoopEdge['label'])
        : undefined
    const out: LoopEdge = {
      id: e.id,
      source: e.source,
      target: e.target
    }
    if (kind && kind !== 'flow') out.kind = kind
    else if (label) out.kind = 'branch'
    if (label) out.label = label
    return out
  })
}

/**
 * Keep {@link BranchNode.routes} in sync with labeled outbound edges.
 * Runtime resolves next nodes from `routes`; edges are the canvas mirror.
 */
export function syncBranchRoutes(nodes: LoopNode[], edges: LoopEdge[]): LoopNode[] {
  const outbound = new Map<string, LoopEdge[]>()
  for (const edge of edges) {
    const list = outbound.get(edge.source) ?? []
    list.push(edge)
    outbound.set(edge.source, list)
  }

  return nodes.map((node) => {
    if (node.kind !== 'branch') return node
    const routes: BranchNode['routes'] = { ...node.routes }
    for (const key of Object.keys(routes)) {
      const still = (outbound.get(node.id) ?? []).some(
        (e) => e.label === key && e.target === routes[key as keyof typeof routes]
      )
      if (!still) delete routes[key as keyof typeof routes]
    }
    for (const edge of outbound.get(node.id) ?? []) {
      if (edge.label) routes[edge.label] = edge.target
    }
    return { ...node, routes }
  })
}

/** Build a full {@link LoopGraph} patch payload from the live canvas. */
export function serializeCanvas(
  graph: LoopGraph,
  nodes: Array<Node<OuroNodeData>>,
  edges: Edge[]
): Pick<LoopGraph, 'nodes' | 'edges' | 'name' | 'description' | 'defaults' | 'entryNodeId'> {
  const loopEdges = fromFlowEdges(edges)
  const loopNodes = syncBranchRoutes(fromFlowNodes(nodes), loopEdges)
  // Ensure the whole patch is IPC-safe (no reactive proxies on defaults/name).
  return toPlain({
    name: graph.name,
    description: graph.description,
    defaults: graph.defaults,
    entryNodeId: graph.entryNodeId,
    nodes: loopNodes,
    edges: loopEdges
  })
}
