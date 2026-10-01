import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { DockviewApi } from 'dockview-core'
import { setupHarness } from './_harness'
import { useSettingsStore } from '../settings'
import {
  PRESET_TOPOLOGIES,
  dockviewApi,
  dropUnavailablePanels,
  filterTopology,
  toEditorTopology,
  useLayoutStore,
  workspaceMode
} from '../layout'

// ---------------------------------------------------------------------------
// WS24-2: a panel whose flag is off can't open, isn't seeded by a preset or a
// restored snapshot, and closes when its flag flips off.
// ---------------------------------------------------------------------------

const CHAT_SEED = 'currentConversation'
const without =
  (...ids: string[]) =>
  (id: string): boolean =>
    !ids.includes(id)

describe('filterTopology', () => {
  it('drops unavailable ids from groups and edges', () => {
    const t = filterTopology(PRESET_TOPOLOGIES.Agentic, without('terminal', 'git'))
    expect(t.groups.map((g) => g.ids)).toEqual([[CHAT_SEED], ['editor', 'kanban']])
    expect(t.groups[1]).toMatchObject({ relativeTo: CHAT_SEED, direction: 'right' })
    expect(t.edges).toEqual([{ position: 'left', ids: ['explorer', 'agents'], collapsed: false }])
  })

  it('removes emptied groups and edges — no orphans', () => {
    const t = filterTopology(
      PRESET_TOPOLOGIES.Orchestration,
      without('kanban', 'wiki', 'explorer', 'agents')
    )
    expect(t.groups).toEqual([{ ids: [CHAT_SEED], relativeTo: null }])
    expect(t.edges).toEqual([])
  })

  it('re-anchors onto the surviving anchor of a group that lost its first id', () => {
    const t = filterTopology(PRESET_TOPOLOGIES.Designer, without('preview'))
    expect(t.groups.map((g) => g.ids)).toEqual([[CHAT_SEED], ['editor', 'terminal'], ['insights']])
    expect(t.groups[2]).toMatchObject({ relativeTo: 'editor', direction: 'below' })
  })

  it('re-anchors onto where an emptied group would have gone', () => {
    const t = filterTopology(PRESET_TOPOLOGIES.Designer, without('preview', 'editor', 'terminal'))
    expect(t.groups.map((g) => g.ids)).toEqual([[CHAT_SEED], ['insights']])
    expect(t.groups[1]).toMatchObject({ relativeTo: CHAT_SEED, direction: 'below' })
  })

  it('promotes the next group when an Editor Mode root empties', () => {
    const editor = toEditorTopology(PRESET_TOPOLOGIES.Designer)
    const t = filterTopology(editor, without('preview', 'editor', 'terminal'))
    expect(t.groups).toEqual([{ ids: ['insights'], relativeTo: null }])
  })

  it('always keeps the chat seed', () => {
    const t = filterTopology(PRESET_TOPOLOGIES.Minimal, () => false)
    expect(t.groups).toEqual([{ ids: [CHAT_SEED], relativeTo: null }])
    expect(t.edges).toEqual([])
  })
})

// ── Live dock ──────────────────────────────────────────────────────────────

interface FakePanel {
  id: string
  group: { api: { location: { type: string }; setConstraints: () => void }; panels: FakePanel[] }
  api: { setActive: ReturnType<typeof vi.fn> }
}

function fakeApi(ids: string[]): { api: DockviewApi; added: string[] } {
  const group = {
    api: { location: { type: 'grid' }, setConstraints: vi.fn() },
    panels: [] as FakePanel[]
  }
  const panels: FakePanel[] = ids.map((id) => ({ id, group, api: { setActive: vi.fn() } }))
  group.panels.push(...panels)
  const added: string[] = []
  const api = {
    get panels() {
      return panels
    },
    groups: [group],
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (opts: { id: string }) => {
      added.push(opts.id)
      const p = { id: opts.id, group, api: { setActive: vi.fn() } }
      panels.push(p)
      return p
    },
    removePanel: (panel: FakePanel) => {
      panels.splice(panels.indexOf(panel), 1)
    },
    toJSON: () => ({}),
    getEdgeGroup: () => undefined,
    removeEdgeGroup: vi.fn()
  } as unknown as DockviewApi
  return { api, added }
}

describe('layout — panel availability', () => {
  let settings: ReturnType<typeof useSettingsStore>
  let layout: ReturnType<typeof useLayoutStore>
  let toast: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setupHarness()
    toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    settings = useSettingsStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  it('snapshot restore drops unavailable panels', () => {
    settings._data['panels.enabled.git'] = false
    const { api } = fakeApi(['chat:a', 'git', 'explorer', 'editor-2'])
    expect(dropUnavailablePanels(api)).toEqual(['git'])
    expect(api.panels.map((p) => p.id)).toEqual(['chat:a', 'explorer', 'editor-2'])
  })

  it('refuses to open an unavailable panel and says why', () => {
    settings._data['panels.enabled.git'] = false
    const { api, added } = fakeApi([])
    dockviewApi.value = api

    layout.togglePanel('git')
    layout.ensurePanel('git')
    expect(layout.addInstancePanel('editor')).not.toBe('')
    settings._data['panels.enabled.editor'] = false
    expect(layout.addInstancePanel('editor')).toBe('')

    expect(added).toEqual(['editor-2'])
    expect(toast).toHaveBeenCalledTimes(3)
    expect(toast.mock.calls[0][0].title).toBe('Git is turned off in this mode')
  })

  it('closes open panels of a kind when its flag flips off', async () => {
    const { api } = fakeApi(['chat:a', 'editor', 'editor-2', 'git'])
    dockviewApi.value = api

    settings._data['panels.enabled.editor'] = false
    await nextTick()
    expect(api.panels.map((p) => p.id)).toEqual(['chat:a', 'git'])

    settings._data['panels.enabled.editor'] = true
    await nextTick()
    expect(layout.isPanelAvailable('editor-3')).toBe(true)
  })
})
