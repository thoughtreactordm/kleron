import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { DockviewApi, EdgeGroupPosition } from 'dockview-core'
import {
  cleanupEmptyEdgeGroups,
  restoreAutoHideEdges,
  serializeLayout,
  autoHideEdges,
  resolvePosition,
  chatZoneGroup,
  toEditorTopology,
  PRESET_TOPOLOGIES,
  presetsForMode,
  BUILT_IN_PRESETS,
  workspaceMode,
  runDockRebuild,
  isDockRebuilding
} from './layout'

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

  it('preserves a populated edge in an edge-only layout (no main grid)', () => {
    // An Agent-derived chat-only preset (e.g. Minimal) can leave only edge
    // rails and no main-grid group; cleanup must keep the populated rail and
    // still drop an emptied one.
    const { api, removed } = makeApi({
      left: { id: 'edge-left', panels: 1, collapsed: true },
      right: { id: 'edge-right', panels: 0, collapsed: true }
    })
    cleanupEmptyEdgeGroups(api)
    expect(removed).toEqual(['right'])
  })
})

describe('runDockRebuild', () => {
  it('flags the rebuild only while it runs, including nested rebuilds', () => {
    expect(isDockRebuilding()).toBe(false)
    runDockRebuild(() => {
      expect(isDockRebuilding()).toBe(true)
      runDockRebuild(() => expect(isDockRebuilding()).toBe(true))
      expect(isDockRebuilding()).toBe(true)
    })
    expect(isDockRebuilding()).toBe(false)
  })

  it('clears the flag when the rebuild throws, so the chat-zone safety net is not left disabled', () => {
    expect(() =>
      runDockRebuild(() => {
        throw new Error('Invalid grid element')
      })
    ).toThrow('Invalid grid element')
    expect(isDockRebuilding()).toBe(false)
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

describe('serializeLayout', () => {
  it('writes edge `collapsed` from the auto-hide set, not the live hover state', () => {
    // Left is auto-hide but hover-expanded at save time; right is pinned open
    // but reports collapsed. The snapshot must follow the auto-hide set.
    const api = {
      toJSON: () => ({
        edgeGroups: {
          left: { size: 280, visible: true },
          right: { size: 280, visible: true, collapsed: true }
        }
      })
    } as unknown as DockviewApi
    autoHideEdges.value = new Set<EdgeGroupPosition>(['left'])

    const state = serializeLayout(api)

    expect(state.edgeGroups?.left?.collapsed).toBe(true)
    expect(state.edgeGroups?.right?.collapsed).toBeUndefined()
  })
})

// A grid fake for the placement/role helpers, which read `groups`, `panels`,
// `activeGroup`, and group locations rather than the edge-only surface above.
function makeGridApi(config: {
  groups: { location?: 'grid' | 'edge' | 'floating' | 'popout'; panelIds: string[] }[]
  activeIndex?: number
}): { api: DockviewApi; groups: unknown[]; opened: unknown[] } {
  const groups = config.groups.map((g) => {
    const group = {
      api: { id: `g-${g.panelIds.join('-') || 'empty'}`, location: { type: g.location ?? 'grid' } },
      panels: [] as { id: string; group: unknown }[]
    }
    group.panels = g.panelIds.map((id) => ({ id, group }))
    return group
  })
  const panels = groups.flatMap((g) => g.panels)
  // Groups the ladder opened itself via `api.addGroup()` (step 4). Mirrors
  // Dockview: a bare addGroup() always lands in the main grid.
  const opened: (typeof groups)[number][] = []
  const api = {
    groups,
    panels,
    activeGroup: config.activeIndex != null ? groups[config.activeIndex] : undefined,
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addGroup: () => {
      const group = {
        api: { id: `g-opened-${opened.length}`, location: { type: 'grid' as const } },
        panels: []
      }
      groups.push(group)
      opened.push(group)
      return group
    }
  } as unknown as DockviewApi
  return { api, groups, opened }
}

describe('chatZoneGroup', () => {
  beforeEach(() => {
    workspaceMode.value = 'chat'
  })

  it('finds the group whose occupant is a chat-kind panel in Chat Mode', () => {
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['chat'] }, { panelIds: ['wiki'] }]
    })
    expect(chatZoneGroup(api)).toBe(groups[0])
  })

  it('has no chat zone in Editor Mode', () => {
    workspaceMode.value = 'editor'
    const { api } = makeGridApi({ groups: [{ panelIds: ['chat'] }] })
    expect(chatZoneGroup(api)).toBeUndefined()
  })

  it('keeps the zone when the chat shares its group with other tabs', () => {
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['chat:conv-a', 'prose'] }, { panelIds: ['wiki'] }]
    })
    expect(chatZoneGroup(api)).toBe(groups[0])
  })

  it('never hosts the zone in an edge rail, even when the rail holds the first chat', () => {
    const { api, groups } = makeGridApi({
      groups: [{ location: 'edge', panelIds: ['chat:conv-a'] }, { panelIds: ['chat:conv-b'] }]
    })
    expect(chatZoneGroup(api)).toBe(groups[1])
  })

  it('has no zone when the only chat sits in an edge rail', () => {
    const { api } = makeGridApi({
      groups: [{ location: 'edge', panelIds: ['chat:conv-a'] }, { panelIds: ['wiki'] }]
    })
    expect(chatZoneGroup(api)).toBeUndefined()
  })
})

describe('resolvePosition fallback ladder', () => {
  beforeEach(() => {
    workspaceMode.value = 'chat'
  })

  it('1. reuses a non-protected group already serving the slot (tab in)', () => {
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['chat'] }, { panelIds: ['kanban', 'wiki'] }]
    })
    // kanban + wiki both default to the right slot.
    expect(resolvePosition(api, 'right')).toEqual({
      referenceGroup: groups[1],
      direction: 'within'
    })
  })

  it('2. splits adjacent to the active non-edge group when no slot group exists', () => {
    const { api, groups } = makeGridApi({ groups: [{ panelIds: ['chat'] }], activeIndex: 0 })
    // Only the protected zone exists; the panel splits beside it, never into it.
    expect(resolvePosition(api, 'right')).toEqual({ referenceGroup: groups[0], direction: 'right' })
  })

  it('3. splits from the first non-edge group when the active group is an edge', () => {
    const { api, groups } = makeGridApi({
      groups: [{ location: 'edge', panelIds: ['explorer'] }, { panelIds: ['chat'] }],
      activeIndex: 0
    })
    expect(resolvePosition(api, 'right')).toEqual({ referenceGroup: groups[1], direction: 'right' })
  })

  it('4. opens a main-grid group when only edge groups exist, never an unpositioned add', () => {
    const { api, groups, opened } = makeGridApi({
      groups: [{ location: 'edge', panelIds: ['explorer'] }],
      activeIndex: 0
    })
    const position = resolvePosition(api, 'right')
    expect(opened).toHaveLength(1)
    expect(position).toEqual({ referenceGroup: opened[0], direction: 'within' })
    expect(groups).toContain(opened[0])
  })

  it('maps left/bottom slots to their split directions', () => {
    const { api, groups } = makeGridApi({ groups: [{ panelIds: ['chat'] }], activeIndex: 0 })
    expect(resolvePosition(api, 'left')).toEqual({ referenceGroup: groups[0], direction: 'left' })
    expect(resolvePosition(api, 'bottom')).toEqual({
      referenceGroup: groups[0],
      direction: 'below'
    })
  })
})

// Product rule (2026-10-09): a rail holds only what a preset seeded there
// (Explorer, Agents, Git) plus what the user placed there via a rail's own
// `+` or a drag. These exercise `resolvePosition` against the full range of
// non-grid locations Dockview reports (edge, floating, popout), not just
// edge, since a programmatic open must never land in any of them.
describe('resolvePosition', () => {
  beforeEach(() => {
    workspaceMode.value = 'chat'
  })

  afterEach(() => {
    workspaceMode.value = 'chat'
  })

  it('a rail holding agents and git is never chosen for slot right even when it comes first in api.groups', () => {
    // Before the fix, step 1 scanned every group including edge rails: Agents
    // and Git both default to 'right', so the rail "served" the slot and a
    // right-slot panel would tab into it instead of the main grid.
    const { api, groups } = makeGridApi({
      groups: [{ location: 'edge', panelIds: ['agents', 'git'] }, { panelIds: ['terminal'] }],
      activeIndex: 1
    })
    expect(resolvePosition(api, 'right')).toEqual({ referenceGroup: groups[1], direction: 'right' })
  })

  it('an active rail is skipped and the first grid group is split instead', () => {
    const { api, groups } = makeGridApi({
      groups: [
        { location: 'edge', panelIds: ['explorer', 'agents', 'git'] },
        { panelIds: ['terminal'] }
      ],
      activeIndex: 0
    })
    expect(resolvePosition(api, 'right')).toEqual({ referenceGroup: groups[1], direction: 'right' })
  })

  it('a floating group and a popout group are never chosen, even when each serves the slot', () => {
    // Before the fix, step 1 only excluded edge groups — a floating window or a
    // popped-out panel "serving" the slot could still be tabbed into.
    const { api, groups } = makeGridApi({
      groups: [
        { location: 'floating', panelIds: ['wiki'] },
        { location: 'popout', panelIds: ['editor'] },
        { panelIds: ['kanban'] }
      ]
    })
    expect(resolvePosition(api, 'right')).toEqual({
      referenceGroup: groups[2],
      direction: 'within'
    })
  })

  it('a rail-only dock opens a fresh main-grid group instead of an unpositioned add', () => {
    // Dockview resolves a position-less addPanel against the active group, and
    // with only rails on screen the active group IS a rail (2026-10-10,
    // alpha13: Editor Mode, empty grid, a markdown click put Prose into the
    // rail). The ladder has to open the grid group itself.
    const { api, groups, opened } = makeGridApi({
      groups: [
        { location: 'edge', panelIds: ['explorer'] },
        { location: 'edge', panelIds: ['agents', 'git'] }
      ],
      activeIndex: 0
    })
    const position = resolvePosition(api, 'right')
    expect(opened).toHaveLength(1)
    expect(position).toEqual({ referenceGroup: opened[0], direction: 'within' })
    expect(opened[0]).not.toBe(groups[0])
    expect(opened[0]).not.toBe(groups[1])
    expect((opened[0] as { api: { location: { type: string } } }).api.location.type).toBe('grid')
  })

  it('in Chat Mode a grid group holding a chat panel is still skipped as the zone, even when it also serves the slot', () => {
    // The zone's own occupant never serves a non-center slot, but a foreign tab
    // stacked into it hypothetically could — the explicit zone check in step 1
    // has to hold independently of the new main-grid check.
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['chat:a', 'kanban'] }, { panelIds: ['terminal'] }],
      activeIndex: 1
    })
    expect(resolvePosition(api, 'right')).toEqual({ referenceGroup: groups[1], direction: 'right' })
  })

  it('0. chat-group affinity tabs into a main-grid group holding a sibling chat from the same group', () => {
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['editor'] }, { panelIds: ['chat:c1'] }],
      activeIndex: 0
    })
    const groupMap: Record<string, string | null> = { c1: 'grp-1', c2: 'grp-1' }
    expect(
      resolvePosition(api, 'center', {
        chatGroupId: 'grp-1',
        groupOfConversation: (id) => groupMap[id] ?? null
      })
    ).toEqual({ referenceGroup: groups[1], direction: 'within' })
  })

  it('0. chat-group affinity ignores siblings in edge rails, floating windows, and popouts', () => {
    const { api, groups } = makeGridApi({
      groups: [
        { location: 'edge', panelIds: ['chat:c-rail'] },
        { location: 'floating', panelIds: ['chat:c-float'] },
        { location: 'popout', panelIds: ['chat:c-pop'] },
        { panelIds: ['editor'] }
      ],
      activeIndex: 3
    })
    const groupMap: Record<string, string | null> = {
      'c-rail': 'grp-1',
      'c-float': 'grp-1',
      'c-pop': 'grp-1'
    }
    expect(
      resolvePosition(api, 'center', {
        chatGroupId: 'grp-1',
        groupOfConversation: (id) => groupMap[id] ?? null
      })
    ).toEqual({ referenceGroup: groups[3], direction: 'right' })
  })

  it('0. chat-group affinity ignores chats from other groups and falls through to normal resolution', () => {
    const { api, groups } = makeGridApi({
      groups: [{ panelIds: ['chat:c-other'] }, { panelIds: ['editor'] }],
      activeIndex: 1
    })
    const groupMap: Record<string, string | null> = { 'c-other': 'grp-other' }
    expect(
      resolvePosition(api, 'center', {
        chatGroupId: 'grp-1',
        groupOfConversation: (id) => groupMap[id] ?? null
      })
    ).toEqual({ referenceGroup: groups[1], direction: 'right' })
  })
})

describe('toEditorTopology', () => {
  const CHAT_SEED = 'currentConversation'

  it('drops the chat seed and promotes the first secondary group to root (Designer)', () => {
    const editor = toEditorTopology(PRESET_TOPOLOGIES.Designer)
    // Root becomes the promoted split; no group still references the chat seed.
    expect(editor.groups[0]).toEqual({ ids: ['preview', 'editor', 'terminal'], relativeTo: null })
    expect(editor.groups.some((g) => g.ids.includes(CHAT_SEED))).toBe(false)
    // Insights kept its own anchor ('preview'), so it rides along unchanged.
    expect(editor.groups[1]).toEqual({
      ids: ['insights'],
      relativeTo: 'preview',
      direction: 'below'
    })
    // Edge rails are untouched.
    expect(editor.edges).toEqual(PRESET_TOPOLOGIES.Designer.edges)
  })

  it('re-anchors a dependent that referenced the dropped chat group (Orchestration)', () => {
    const editor = toEditorTopology(PRESET_TOPOLOGIES.Orchestration)
    expect(editor.groups[0]).toEqual({ ids: ['kanban', 'wiki'], relativeTo: null })
    expect(editor.groups.some((g) => g.ids.includes(CHAT_SEED))).toBe(false)
  })

  it('derives a chat-only preset to edges only (Minimal)', () => {
    const editor = toEditorTopology(PRESET_TOPOLOGIES.Minimal)
    expect(editor.groups).toEqual([])
    expect(editor.edges).toEqual(PRESET_TOPOLOGIES.Minimal.edges)
  })

  it('omits chat-only presets from the Editor Mode selector (Minimal)', () => {
    expect(presetsForMode('chat')).toEqual(BUILT_IN_PRESETS)
    expect(presetsForMode('editor')).not.toContain('Minimal')
    expect(presetsForMode('editor')).toContain('Agentic')
    expect(presetsForMode('editor')).toContain('Designer')
  })

  it('every built-in preset derives to a chat-free topology', () => {
    for (const topology of Object.values(PRESET_TOPOLOGIES)) {
      const editor = toEditorTopology(topology)
      expect(editor.groups.some((g) => g.ids.includes(CHAT_SEED))).toBe(false)
      // A promoted root, if any, has no position (it is the new anchor).
      if (editor.groups.length) expect(editor.groups[0].relativeTo).toBeNull()
    }
  })
})
