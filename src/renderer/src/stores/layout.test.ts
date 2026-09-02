import { describe, it, expect, beforeEach } from 'vitest'
import type { DockviewApi, EdgeGroupPosition } from 'dockview-core'
import { cleanupEmptyEdgeGroups, restoreAutoHideEdges, autoHideEdges } from './layout'

// Minimal fake of the slice of DockviewApi that the edge-group helpers touch.
// Each edge position maps to a group with a panel count and a collapsed flag,
// mirroring how dockview reports edge groups after an api.fromJSON() restore.
interface FakeEdge {
  id: string
  panels: number
  collapsed: boolean
}

function makeApi(edges: Partial<Record<EdgeGroupPosition, FakeEdge>>): {
  api: DockviewApi
  removed: EdgeGroupPosition[]
} {
  const removed: EdgeGroupPosition[] = []
  const api = {
    getEdgeGroup(pos: EdgeGroupPosition) {
      const e = edges[pos]
      if (!e) return undefined
      return { id: e.id, isCollapsed: () => e.collapsed }
    },
    get groups() {
      return Object.values(edges)
        .filter((e): e is FakeEdge => !!e)
        .map((e) => ({ api: { id: e.id }, panels: new Array(e.panels).fill(null) }))
    },
    removeEdgeGroup(pos: EdgeGroupPosition) {
      removed.push(pos)
      delete edges[pos]
    }
  } as unknown as DockviewApi
  return { api, removed }
}

beforeEach(() => {
  autoHideEdges.value = new Set()
})

describe('cleanupEmptyEdgeGroups', () => {
  it('removes panel-less edge groups so they cannot re-serialize as orphan containers', () => {
    const { api, removed } = makeApi({
      left: { id: 'edge-left', panels: 0, collapsed: true },
      right: { id: 'edge-right', panels: 2, collapsed: false }
    })
    autoHideEdges.value = new Set<EdgeGroupPosition>(['left', 'right'])

    cleanupEmptyEdgeGroups(api)

    expect(removed).toEqual(['left'])
    // The emptied position is also dropped from the auto-hide set.
    expect(autoHideEdges.value.has('left')).toBe(false)
    expect(autoHideEdges.value.has('right')).toBe(true)
  })

  it('is a no-op when every edge group still holds panels', () => {
    const { api, removed } = makeApi({
      bottom: { id: 'edge-bottom', panels: 1, collapsed: true }
    })
    cleanupEmptyEdgeGroups(api)
    expect(removed).toEqual([])
  })
})

describe('restoreAutoHideEdges', () => {
  it('rebuilds the auto-hide set from collapsed, non-empty edge groups only', () => {
    const { api } = makeApi({
      // collapsed + populated → genuinely auto-hidden
      left: { id: 'edge-left', panels: 1, collapsed: true },
      // collapsed but empty → orphan, must NOT be treated as auto-hidden
      top: { id: 'edge-top', panels: 0, collapsed: true },
      // expanded + populated → pinned open, not auto-hidden
      right: { id: 'edge-right', panels: 1, collapsed: false }
    })

    restoreAutoHideEdges(api)

    expect([...autoHideEdges.value].sort()).toEqual(['left'])
  })
})
