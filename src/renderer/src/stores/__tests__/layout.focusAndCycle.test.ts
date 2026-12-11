import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi, EdgeGroupPosition } from 'dockview-core'
import { setupHarness } from './_harness'
import { dockviewApi, useLayoutStore } from '../layout'

interface FakePanel {
  id: string
  group: FakeGroup
  api: {
    isActive: boolean
    setActive: ReturnType<typeof vi.fn>
  }
}

interface FakeGroup {
  id: string
  api: {
    id: string
    location: { type: 'grid' | 'edge' | 'floating' | 'popout'; position?: EdgeGroupPosition }
    setActive: ReturnType<typeof vi.fn>
    setConstraints: ReturnType<typeof vi.fn>
  }
  model: {
    openPanel: ReturnType<typeof vi.fn>
  }
  panels: FakePanel[]
  activePanel: FakePanel | undefined
}

interface FakeEdgeApi {
  id: string
  isCollapsed: () => boolean
  collapse: () => void
  expand: () => void
}

function makeEdgeApi(id: string, initialCollapsed = false): FakeEdgeApi {
  let collapsed = initialCollapsed
  return {
    id,
    isCollapsed: () => collapsed,
    collapse: vi.fn(() => {
      collapsed = true
    }),
    expand: vi.fn(() => {
      collapsed = false
    })
  }
}

function createFakeDock(opts: {
  groups: Array<{
    id: string
    location: FakeGroup['api']['location']
    panelIds: string[]
    collapsed?: boolean
    activePanelId?: string
  }>
  activeGroupId?: string
}): {
  api: DockviewApi
  groups: FakeGroup[]
  edges: Map<EdgeGroupPosition, FakeEdgeApi>
  adds: Array<{ id: string }>
  removes: string[]
  setActiveGroup: (group: FakeGroup | undefined) => void
  getActiveGroup: () => FakeGroup | undefined
} {
  const groups: FakeGroup[] = []
  const edges = new Map<EdgeGroupPosition, FakeEdgeApi>()
  const adds: Array<{ id: string }> = []
  const removes: string[] = []
  let activeGroup: FakeGroup | undefined

  const makePanel = (id: string, group: FakeGroup): FakePanel => {
    const panel: FakePanel = {
      id,
      group,
      api: {
        isActive: false,
        setActive: vi.fn(() => {
          for (const g of groups) {
            for (const p of g.panels) p.api.isActive = false
          }
          panel.api.isActive = true
          group.activePanel = panel
          activeGroup = group
        })
      }
    }
    return panel
  }

  for (const spec of opts.groups) {
    const group: FakeGroup = {
      id: spec.id,
      api: {
        id: spec.id,
        location: spec.location,
        setActive: vi.fn(() => {
          activeGroup = group
        }),
        setConstraints: vi.fn()
      },
      model: {
        openPanel: vi.fn((p: FakePanel) => {
          group.activePanel = p
        })
      },
      panels: [],
      activePanel: undefined
    }
    group.panels = spec.panelIds.map((id) => makePanel(id, group))
    group.activePanel = group.panels.find((p) => p.id === spec.activePanelId) ?? group.panels[0]
    groups.push(group)
    if (spec.location.type === 'edge' && spec.location.position) {
      edges.set(spec.location.position, makeEdgeApi(spec.id, spec.collapsed ?? false))
    }
  }

  activeGroup = groups.find((g) => g.id === opts.activeGroupId) ?? groups[0]
  if (activeGroup?.activePanel) activeGroup.activePanel.api.isActive = true

  const allPanels = (): FakePanel[] => groups.flatMap((g) => g.panels)

  const api = {
    get groups() {
      return groups
    },
    get panels() {
      return allPanels()
    },
    get activeGroup() {
      return activeGroup
    },
    get activePanel() {
      return activeGroup?.activePanel
    },
    getPanel: (id: string) => allPanels().find((p) => p.id === id),
    getEdgeGroup: (pos: EdgeGroupPosition) => edges.get(pos),
    removeEdgeGroup: (pos: EdgeGroupPosition) => {
      const edge = edges.get(pos)
      if (!edge) return
      edges.delete(pos)
      const idx = groups.findIndex((g) => g.id === edge.id)
      if (idx !== -1) groups.splice(idx, 1)
    },
    addGroup: () => {
      const g: FakeGroup = {
        id: `grid-${groups.length + 1}`,
        api: {
          id: `grid-${groups.length + 1}`,
          location: { type: 'grid' },
          setActive: vi.fn(),
          setConstraints: vi.fn()
        },
        model: { openPanel: vi.fn() },
        panels: [],
        activePanel: undefined
      }
      groups.push(g)
      return g
    },
    addPanel: (call: { id: string; position?: { referenceGroup?: FakeGroup } }) => {
      adds.push({ id: call.id })
      const target =
        call.position?.referenceGroup ??
        groups.find((g) => g.api.location.type === 'grid') ??
        groups[0]
      const panel = makePanel(call.id, target)
      target.panels.push(panel)
      target.activePanel = panel
      return panel
    },
    removePanel: (panel: FakePanel) => {
      removes.push(panel.id)
      panel.group.panels = panel.group.panels.filter((p) => p.id !== panel.id)
      if (panel.group.activePanel === panel) panel.group.activePanel = panel.group.panels[0]
    },
    // Regression trap: Dockview 6's moveToNext / moveToPrevious throw this exact
    // error when activeGroup is an edge rail or detached from `.dv-grid-view`.
    moveToNext: vi.fn(() => {
      throw new TypeError("Cannot read properties of null (reading 'parentElement')")
    }),
    moveToPrevious: vi.fn(() => {
      throw new TypeError("Cannot read properties of null (reading 'parentElement')")
    })
  } as unknown as DockviewApi

  return {
    api,
    groups,
    edges,
    adds,
    removes,
    setActiveGroup: (g) => {
      activeGroup = g
    },
    getActiveGroup: () => activeGroup
  }
}

describe('layout store — programmatic panel lookup (multi-instance)', () => {
  beforeEach(() => {
    setupHarness()
  })

  afterEach(() => {
    dockviewApi.value = null
    vi.unstubAllGlobals()
  })

  it('ensurePanel("wiki") focuses an existing wiki-2 panel without spawning a duplicate', () => {
    const dock = createFakeDock({
      groups: [
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        {
          id: 'right-g',
          location: { type: 'grid' },
          panelIds: ['kanban', 'wiki-2'],
          activePanelId: 'kanban'
        }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensurePanel('wiki')

    expect(dock.adds).toEqual([])
    const wiki2 = dock.api.getPanel('wiki-2')!
    expect(wiki2.api.setActive).toHaveBeenCalledTimes(1)
  })

  it('ensurePanel("terminal") focuses an existing terminal-2 panel without spawning a duplicate', () => {
    const dock = createFakeDock({
      groups: [
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        { id: 'bottom-g', location: { type: 'grid' }, panelIds: ['terminal-2'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensurePanel('terminal')

    expect(dock.adds).toEqual([])
    const term2 = dock.api.getPanel('terminal-2')!
    expect(term2.api.setActive).toHaveBeenCalledTimes(1)
  })

  it('ensurePanel prefers the MRU instance when multiple numbered instances are open', () => {
    const dock = createFakeDock({
      groups: [
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        { id: 'g1', location: { type: 'grid' }, panelIds: ['wiki-2'] },
        { id: 'g2', location: { type: 'grid' }, panelIds: ['wiki-3'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()
    layout.setActivePanel('wiki-2')
    layout.setActivePanel('wiki-3')
    layout.setActivePanel('chat:c1')

    layout.ensurePanel('wiki')

    expect(dock.adds).toEqual([])
    expect(dock.api.getPanel('wiki-3')!.api.setActive).toHaveBeenCalledTimes(1)
    expect(dock.api.getPanel('wiki-2')!.api.setActive).not.toHaveBeenCalled()
  })

  it('ensurePanel("wiki-2") falls back to canonical "wiki" when wiki-2 is gone, and mounts "wiki" when none exist', () => {
    const dock = createFakeDock({
      groups: [{ id: 'g1', location: { type: 'grid' }, panelIds: ['chat:c1', 'wiki'] }],
      activeGroupId: 'g1'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensurePanel('wiki-2')
    expect(dock.adds).toEqual([])
    expect(dock.api.getPanel('wiki')!.api.setActive).toHaveBeenCalledTimes(1)

    // Remove the only wiki panel and request stale 'wiki-2' — mounts canonical 'wiki'.
    dock.api.removePanel(dock.api.getPanel('wiki')!)
    layout.ensurePanel('wiki-2')
    expect(dock.adds).toEqual([{ id: 'wiki' }])
  })

  it('ensurePanel and focusPanel expand a collapsed edge rail holding a numbered instance', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-left',
          location: { type: 'edge', position: 'left' },
          panelIds: ['wiki-2'],
          collapsed: true
        },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensurePanel('wiki')
    expect(dock.edges.get('left')!.expand).toHaveBeenCalledTimes(1)
    expect(dock.api.getPanel('wiki-2')!.api.setActive).toHaveBeenCalledTimes(1)

    dock.edges.get('left')!.collapse()
    layout.focusPanel('wiki')
    expect(dock.edges.get('left')!.expand).toHaveBeenCalledTimes(2)
    expect(dock.api.getPanel('wiki-2')!.api.setActive).toHaveBeenCalledTimes(2)
  })

  it('revealPanel("wiki") reveals an existing wiki-2 without spawning a duplicate', () => {
    vi.stubGlobal('document', { activeElement: null })
    const dock = createFakeDock({
      groups: [
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        {
          id: 'right-g',
          location: { type: 'grid' },
          panelIds: ['kanban', 'wiki-2'],
          activePanelId: 'kanban'
        }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.revealPanel('wiki')

    expect(dock.adds).toEqual([])
    const rightGroup = dock.groups[1]
    expect(rightGroup.model.openPanel).toHaveBeenCalledWith(dock.api.getPanel('wiki-2'), {
      skipSetGroupActive: true
    })
  })

  it('togglePanel and isPanelOpen recognize numbered instances', () => {
    const dock = createFakeDock({
      groups: [{ id: 'g1', location: { type: 'grid' }, panelIds: ['chat:c1', 'terminal-2'] }],
      activeGroupId: 'g1'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    expect(layout.isPanelOpen('terminal')).toBe(true)
    layout.togglePanel('terminal')
    expect(dock.removes).toEqual(['terminal-2'])
    expect(dock.adds).toEqual([])
    expect(layout.isPanelOpen('terminal')).toBe(false)
  })

  it('entity panels (widget:, kanbanCard:, chat:) never cross-match another entity', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'g1',
          location: { type: 'grid' },
          panelIds: ['chat:c1', 'widget:todo', 'kanbanCard:t1']
        }
      ],
      activeGroupId: 'g1'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    expect(layout.isPanelOpen('widget:todo')).toBe(true)
    expect(layout.isPanelOpen('widget:notes')).toBe(false)
    expect(layout.isPanelOpen('kanbanCard:t1')).toBe(true)
    expect(layout.isPanelOpen('kanbanCard:t2')).toBe(false)
    expect(layout.isPanelOpen('chat:c1')).toBe(true)
    expect(layout.isPanelOpen('chat:c2')).toBe(false)
    // Base kind 'chat' still matches any open chat panel.
    expect(layout.isPanelOpen('chat')).toBe(true)
  })
})

describe('layout store — ensureInstancePanel (store-backed Editor/Wiki instances)', () => {
  beforeEach(() => {
    setupHarness()
  })

  afterEach(() => {
    dockviewApi.value = null
    vi.unstubAllGlobals()
  })

  // The reported bug: the primary `wiki` panel left the layout while its store
  // instance kept the doc just opened. Focusing `wiki-2` instead showed an
  // empty state; the instance's own panel has to come back.
  it('mounts the primary panel under its own id rather than focusing a sibling instance', () => {
    const dock = createFakeDock({
      groups: [
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        { id: 'right-g', location: { type: 'grid' }, panelIds: ['kanban', 'wiki-2'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensureInstancePanel('wiki')

    expect(dock.adds).toEqual([{ id: 'wiki' }])
    expect(dock.api.getPanel('wiki-2')!.api.setActive).not.toHaveBeenCalled()
  })

  it('remounts a numbered instance whose panel is gone under that same id', () => {
    const dock = createFakeDock({
      groups: [{ id: 'g1', location: { type: 'grid' }, panelIds: ['chat:c1', 'editor'] }],
      activeGroupId: 'g1'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensureInstancePanel('editor-2')

    expect(dock.adds).toEqual([{ id: 'editor-2' }])
    expect(dock.api.getPanel('editor')!.api.setActive).not.toHaveBeenCalled()
  })

  it('focuses the exact mounted panel, expanding the collapsed rail that holds it', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-right',
          location: { type: 'edge', position: 'right' },
          panelIds: ['kanban', 'editor'],
          collapsed: true
        },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1', 'editor-2'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.ensureInstancePanel('editor')

    expect(dock.adds).toEqual([])
    expect(dock.edges.get('right')!.expand).toHaveBeenCalledTimes(1)
    expect(dock.api.getPanel('editor')!.api.setActive).toHaveBeenCalledTimes(1)
    expect(dock.api.getPanel('editor-2')!.api.setActive).not.toHaveBeenCalled()
  })
})

describe('layout store — cycleGroup', () => {
  beforeEach(() => {
    setupHarness()
  })

  afterEach(() => {
    dockviewApi.value = null
    vi.unstubAllGlobals()
  })

  it('cycles forward and backward across visible groups including expanded rails and wraps without throwing', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-left',
          location: { type: 'edge', position: 'left' },
          panelIds: ['explorer', 'agents'],
          collapsed: false
        },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        {
          id: 'right-g',
          location: { type: 'grid' },
          panelIds: ['kanban', 'wiki'],
          activePanelId: 'wiki'
        }
      ],
      activeGroupId: 'edge-left'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    // Forward from edge rail -> chat-g -> right-g -> wraps to edge-left
    expect(() => layout.cycleGroup(1)).not.toThrow()
    expect(dock.getActiveGroup()?.id).toBe('chat-g')

    layout.cycleGroup(1)
    expect(dock.getActiveGroup()?.id).toBe('right-g')
    // Preserves the target group's activePanel ('wiki'), not always panels[0]
    expect(dock.api.getPanel('wiki')!.api.setActive).toHaveBeenCalledTimes(1)

    layout.cycleGroup(1)
    expect(dock.getActiveGroup()?.id).toBe('edge-left')

    // Backward wraps to right-g
    layout.cycleGroup(-1)
    expect(dock.getActiveGroup()?.id).toBe('right-g')

    // Never invokes Dockview's throwing moveToNext/moveToPrevious
    expect(dock.api.moveToNext).not.toHaveBeenCalled()
    expect(dock.api.moveToPrevious).not.toHaveBeenCalled()
  })

  it('skips collapsed edge rails, empty groups, and popout groups', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-left',
          location: { type: 'edge', position: 'left' },
          panelIds: ['explorer'],
          collapsed: true
        },
        { id: 'empty-g', location: { type: 'grid' }, panelIds: [] },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        { id: 'pop-g', location: { type: 'popout' }, panelIds: ['terminal'] },
        { id: 'wiki-g', location: { type: 'grid' }, panelIds: ['wiki'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    layout.cycleGroup(1)
    expect(dock.getActiveGroup()?.id).toBe('wiki-g')

    layout.cycleGroup(1)
    expect(dock.getActiveGroup()?.id).toBe('chat-g')

    layout.cycleGroup(-1)
    expect(dock.getActiveGroup()?.id).toBe('wiki-g')
  })

  it('recovers cleanly when activeGroup is a collapsed edge rail or undefined', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-left',
          location: { type: 'edge', position: 'left' },
          panelIds: ['explorer'],
          collapsed: true
        },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] },
        { id: 'wiki-g', location: { type: 'grid' }, panelIds: ['wiki'] }
      ],
      activeGroupId: 'edge-left'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    // Forward from collapsed rail lands on first visible group
    expect(() => layout.cycleGroup(1)).not.toThrow()
    expect(dock.getActiveGroup()?.id).toBe('chat-g')

    // Backward when activeGroup is undefined lands on last visible group
    dock.setActiveGroup(undefined)
    expect(() => layout.cycleGroup(-1)).not.toThrow()
    expect(dock.getActiveGroup()?.id).toBe('wiki-g')
  })

  it('is a safe no-op when only one visible group exists (Minimal preset) or none exist', () => {
    const dock = createFakeDock({
      groups: [
        {
          id: 'edge-left',
          location: { type: 'edge', position: 'left' },
          panelIds: ['explorer'],
          collapsed: true
        },
        { id: 'chat-g', location: { type: 'grid' }, panelIds: ['chat:c1'] }
      ],
      activeGroupId: 'chat-g'
    })
    dockviewApi.value = dock.api
    const layout = useLayoutStore()

    expect(() => layout.cycleGroup(1)).not.toThrow()
    expect(() => layout.cycleGroup(-1)).not.toThrow()
    expect(dock.getActiveGroup()?.id).toBe('chat-g')

    const emptyDock = createFakeDock({ groups: [] })
    dockviewApi.value = emptyDock.api
    expect(() => layout.cycleGroup(1)).not.toThrow()
    expect(() => layout.cycleGroup(-1)).not.toThrow()
  })
})
