import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import { setupHarness } from './_harness'
import { PANEL_METADATA, type PanelMeta } from '@shared/panels'
import { chatPanelId } from '@shared/panelId'
import { useSettingsStore } from '../settings'
import { useWidgetStore } from '../widgets'
import { dockviewApi, useLayoutStore, workspaceMode } from '../layout'

// ---------------------------------------------------------------------------
// 2026-10-09 edge-rail placement rule: an edge rail holds only what a preset
// seeded there (Explorer, Agents, Git) plus what the user placed there
// deliberately — a rail's own `+` picker, or a drag. Every programmatic open
// must land in the main grid instead. This fixture mirrors the bug report
// exactly: an ACTIVE left rail seeded like a built-in preset, plus one
// ordinary main-grid group.
// ---------------------------------------------------------------------------

interface FakeGroup {
  api: {
    id: string
    location: { type: string; position?: string }
    setConstraints: ReturnType<typeof vi.fn>
  }
  panels: FakePanel[]
}

interface FakePanel {
  id: string
  group: FakeGroup
  api: { setActive: ReturnType<typeof vi.fn> }
}

interface RecordedAdd {
  id: string
  position: { referenceGroup?: FakeGroup; referencePanel?: string; direction?: string } | undefined
}

function makeGroup(id: string, location: { type: string; position?: string }): FakeGroup {
  return { api: { id, location, setConstraints: vi.fn() }, panels: [] }
}

function makePanel(id: string, group: FakeGroup): FakePanel {
  return { id, group, api: { setActive: vi.fn() } }
}

/**
 * An active left rail seeded like a preset would (Explorer, Agents, Git) plus
 * one main-grid group (Terminal) — the exact shape from the bug report. `omit`
 * drops whichever of those four occupants collides with the kind under test
 * and swaps in a neutral filler, so every kind in the catalog — including the
 * rail's own three occupants and the grid's — exercises the same "not yet
 * open" add path instead of the unrelated focus-if-open branch. `noGrid` drops
 * the main-grid group entirely, for the root-fallback case.
 */
function makeFakeApi(opts?: { omit?: string; noGrid?: boolean }): {
  api: DockviewApi
  rail: FakeGroup
  grid: FakeGroup | undefined
  adds: RecordedAdd[]
} {
  const rail = makeGroup('rail', { type: 'edge', position: 'left' })
  rail.panels = ['explorer', 'agents', 'git']
    .filter((id) => id !== opts?.omit)
    .map((id) => makePanel(id, rail))

  const groups: FakeGroup[] = [rail]
  let grid: FakeGroup | undefined
  if (!opts?.noGrid) {
    grid = makeGroup('grid', { type: 'grid' })
    grid.panels = [opts?.omit === 'terminal' ? 'grid-filler' : 'terminal'].map((id) =>
      makePanel(id, grid!)
    )
    groups.push(grid)
  }

  const adds: RecordedAdd[] = []
  const allPanels = (): FakePanel[] => groups.flatMap((g) => g.panels)

  const api = {
    get groups() {
      return groups
    },
    get panels() {
      return allPanels()
    },
    activeGroup: rail,
    getPanel: (id: string) => allPanels().find((p) => p.id === id),
    addPanel: (call: {
      id: string
      position?: { referenceGroup?: FakeGroup; referencePanel?: string }
    }) => {
      adds.push({ id: call.id, position: call.position })
      let target = call.position?.referenceGroup
      if (!target && call.position?.referencePanel) {
        target = allPanels().find((p) => p.id === call.position!.referencePanel)?.group
      }
      if (!target) {
        // Faithful to Dockview: an unpositioned add goes to the ACTIVE group,
        // which in this fixture is the rail. (This is what put Prose into the
        // rail on alpha13 when the main grid was empty.)
        target = rail
      } else if (!groups.includes(target)) {
        groups.push(target)
      }
      const panel = makePanel(call.id, target)
      target.panels.push(panel)
      return panel
    },
    addGroup: () => {
      // A bare addGroup() always lands in the main grid (location [0]).
      const opened = makeGroup(`opened-${groups.length}`, { type: 'grid' })
      groups.push(opened)
      return opened
    },
    removePanel: (panel: FakePanel) => {
      panel.group.panels = panel.group.panels.filter((p) => p !== panel)
    },
    getEdgeGroup: () => undefined,
    removeEdgeGroup: vi.fn(),
    toJSON: () => ({})
  } as unknown as DockviewApi

  return { api, rail, grid, adds }
}

/**
 * Assert that a recorded `addPanel` position lands in the main grid — whichever
 * shape won: tabbed/split directly off the grid group, split off a panel that
 * itself lives in the grid group, or tabbed into a grid group the ladder opened
 * itself when none existed. An unpositioned add is always a failure: Dockview
 * would send it to the active group, the rail.
 */
function expectLandsInGrid(
  api: DockviewApi,
  grid: FakeGroup | undefined,
  position: RecordedAdd['position']
): void {
  if (position === undefined) {
    throw new Error('unpositioned add: Dockview sends it to the active group, the rail')
  }
  if (position.referenceGroup) {
    if (grid) {
      expect(position.referenceGroup).toBe(grid)
    } else {
      // No grid group existed: the ladder must have opened one.
      expect(position.referenceGroup.api.location.type).toBe('grid')
      expect(api.groups as unknown[]).toContain(position.referenceGroup)
    }
  } else if (position.referencePanel) {
    expect(api.getPanel(position.referencePanel)?.group).toBe(grid)
  } else {
    throw new Error('recorded position has neither referenceGroup nor referencePanel')
  }
}

const KINDS = Object.values(PANEL_METADATA).filter((m) => !m.internal && m.id !== 'chat')
const MULTI_INSTANCE_KINDS = KINDS.filter((m) => m.multiInstance)

describe('edge-rail placement — programmatic opens stay in the main grid', () => {
  let layout: ReturnType<typeof useLayoutStore>
  let settings: ReturnType<typeof useSettingsStore>

  beforeEach(() => {
    setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    layout = useLayoutStore()
    settings = useSettingsStore()
    dockviewApi.value = null
  })

  /** Force the kind's feature flag on, regardless of the schema default. */
  function allow(meta: PanelMeta): void {
    // Every `featureKey` used by PANEL_METADATA is boolean-typed; the cast
    // sidesteps the generic-key write TS can't resolve against the full
    // (heterogeneous) SettingsSchema.
    if (meta.featureKey)
      (settings._data as unknown as Record<string, boolean>)[meta.featureKey] = true
  }

  it.each(KINDS.map((m) => m.id))('ensurePanel(%s) lands in the main grid, not the rail', (id) => {
    const meta = PANEL_METADATA[id]
    const { api, grid, adds } = makeFakeApi({ omit: id })
    dockviewApi.value = api
    allow(meta)

    layout.ensurePanel(id)

    expect(adds).toHaveLength(1)
    expectLandsInGrid(api, grid, adds[0].position)
  })

  it.each(KINDS.map((m) => m.id))('togglePanel(%s) lands in the main grid, not the rail', (id) => {
    const meta = PANEL_METADATA[id]
    const { api, grid, adds } = makeFakeApi({ omit: id })
    dockviewApi.value = api
    allow(meta)

    layout.togglePanel(id)

    expect(adds).toHaveLength(1)
    expectLandsInGrid(api, grid, adds[0].position)
  })

  it.each(MULTI_INSTANCE_KINDS.map((m) => m.id))(
    'addInstancePanel(%s) lands in the main grid, not the rail',
    (id) => {
      const meta = PANEL_METADATA[id]
      const { api, grid, adds } = makeFakeApi({ omit: id })
      dockviewApi.value = api
      allow(meta)

      expect(layout.addInstancePanel(id)).not.toBe('')

      expect(adds).toHaveLength(1)
      expectLandsInGrid(api, grid, adds[0].position)
    }
  )

  it('with the primary editor panel sitting in the rail, addInstancePanel("editor") still lands in the grid group', () => {
    const { api, rail, grid, adds } = makeFakeApi()
    rail.panels.push(makePanel('editor', rail))
    dockviewApi.value = api
    settings._data['panels.enabled.editor'] = true

    expect(layout.addInstancePanel('editor')).not.toBe('')

    expect(adds).toHaveLength(1)
    expectLandsInGrid(api, grid, adds[0].position)
  })

  it('a rail-only dock opens a fresh main-grid group for the panel, never the active rail (alpha13 Prose regression)', () => {
    // 2026-10-10 on alpha13: Editor Mode, every main-grid panel closed, a
    // markdown click from the Explorer rail put Prose INTO the rail. The old
    // step 4 returned no position and Dockview sent the add to the active
    // group, which was the rail.
    const { api, rail, adds } = makeFakeApi({ noGrid: true })
    dockviewApi.value = api
    allow(PANEL_METADATA.prose)

    layout.ensurePanel('prose')

    expect(adds).toHaveLength(1)
    const position = adds[0].position
    expect(position).toBeDefined()
    expect(position?.referenceGroup).toBeDefined()
    expect(position?.referenceGroup).not.toBe(rail)
    expect(position?.referenceGroup?.api.location.type).toBe('grid')
    expect(api.panels.find((p) => p.id === 'prose')?.group).not.toBe(rail)
    expect(rail.panels.map((p) => p.id)).toEqual(['explorer', 'agents', 'git'])
  })

  it('openTimerPanel lands in the main grid, not the rail', () => {
    const { api, grid, adds } = makeFakeApi()
    dockviewApi.value = api

    const id = layout.openTimerPanel('t1', 'Focus')

    expect(id).toBe('timer-t1')
    expect(adds).toHaveLength(1)
    expectLandsInGrid(api, grid, adds[0].position)
  })

  // Cheap to stub: `widgets` is a plain settable ref record, and a `panel`
  // block with no explicit `surfaces` already opts into the panel surface.
  it('openWidgetPanel lands in the main grid, not the rail', () => {
    const { api, grid, adds } = makeFakeApi()
    dockviewApi.value = api
    useWidgetStore().widgets.w1 = {
      manifest: {
        id: 'w1',
        name: 'Widget One',
        author: 'test',
        type: 'thin',
        icon: 'i-lucide-blocks',
        trigger: {},
        panel: { title: 'Widget One' }
      },
      data: {},
      status: 'active',
      source: 'builtin'
    }

    const id = layout.openWidgetPanel('w1')

    expect(id).toBe('widget:w1')
    expect(adds).toHaveLength(1)
    expectLandsInGrid(api, grid, adds[0].position)
  })
})

// ---------------------------------------------------------------------------
// mountConversationPanel's referenceId fallback, reached via
// openConversationPanel: a referenceId naming a panel that sits in a rail is
// not a valid split anchor, same rule as addInstancePanel's check above.
// ---------------------------------------------------------------------------
describe('openConversationPanel referenceId fallback', () => {
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  afterEach(() => {
    workspaceMode.value = 'chat'
  })

  it('a chat opened beside a rail-resident chat lands in the main grid, not the rail', async () => {
    const { api, rail, grid, adds } = makeFakeApi()
    rail.panels.push(makePanel(chatPanelId('c0'), rail))
    dockviewApi.value = api

    await layout.openConversationPanel('c1', { referenceId: chatPanelId('c0') })

    expect(adds).toHaveLength(1)
    expect(adds[0].id).toBe(chatPanelId('c1'))
    // chat:c0 living in the rail makes the rail chatZoneGroup's occupied
    // zone, so this falls through to resolvePosition(api, 'center') — the
    // same main-grid fallback used when there is no reference at all.
    expect(adds[0].position).not.toEqual({
      referencePanel: chatPanelId('c0'),
      direction: 'right'
    })
    expect(adds[0].position).toEqual({ referenceGroup: grid, direction: 'right' })
  })

  it('control: a chat opened beside a grid-resident chat splits off that panel directly', async () => {
    const { api, grid, adds } = makeFakeApi()
    grid!.panels.push(makePanel(chatPanelId('c0'), grid!))
    dockviewApi.value = api

    await layout.openConversationPanel('c1', { referenceId: chatPanelId('c0') })

    expect(adds).toHaveLength(1)
    expect(adds[0].id).toBe(chatPanelId('c1'))
    expect(adds[0].position).toEqual({
      referencePanel: chatPanelId('c0'),
      direction: 'right'
    })
  })
})
