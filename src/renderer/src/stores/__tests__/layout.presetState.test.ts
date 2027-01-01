import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ref } from 'vue'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { openSpace, setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { useTerminalStore } from '../terminal'
import { useLayoutStore, dockviewApi, workspaceMode } from '../layout'
import {
  hasPresetState,
  presetStateKey,
  readPresetState,
  readProjectPreset,
  readSnapshot,
  writePresetState,
  writeSnapshot,
  writeStoredPreset
} from '../layoutStorage'
import type { SpaceGrid } from '@renderer/composables/spaceGrids'
import { chatPanelId } from '@shared/panelId'
import type { ConversationSummary } from '@shared/chatDb'

const A = '/projects/a'
const B = '/projects/b'
const C1 = chatPanelId('c1')
const C2 = chatPanelId('c2')

function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size
    }
  })
  return store
}

function summary(id: string): ConversationSummary {
  return {
    id,
    title: id,
    pinned: false,
    agentIcon: '',
    createdAt: 1,
    updatedAt: 1,
    messageCount: 0,
    lastMessagePreview: null,
    titleManuallySet: false
  }
}

function snapshotOf(ids: string[], extra: object = {}): SerializedDockview {
  return {
    grid: { root: {}, width: 800, height: 600, orientation: 0 },
    panels: Object.fromEntries(ids.map((id) => [id, { id }])),
    ...extra
  } as unknown as SerializedDockview
}

interface FakePanel {
  id: string
  params?: Record<string, unknown>
  group: unknown
  view: { content: { element: object }; tab: { element: object } }
  api: { setActive: Mock; close: Mock; updateParameters: Mock }
}

/** One group is enough: these tests compare which panels a preset holds. */
function fakeApi(): {
  api: DockviewApi
  ids: () => string[]
  place: (id: string) => void
  remove: (id: string) => void
  rebuilds: () => number
} {
  const panels: FakePanel[] = []
  let rebuilds = 0
  // Tracks rails without listing them in `groups`, the state a rejected `fromJSON` leaves.
  const rails = new Set<string>()
  const group = {
    header: { hidden: false },
    panels,
    activePanel: undefined,
    api: { id: 'g1', location: { type: 'grid' as const }, setConstraints: vi.fn() }
  }
  function add(id: string, params?: Record<string, unknown>): FakePanel {
    const p: FakePanel = {
      id,
      params,
      group,
      view: { content: { element: {} }, tab: { element: {} } },
      api: { setActive: vi.fn(), close: vi.fn(), updateParameters: vi.fn() }
    }
    panels.push(p)
    return p
  }
  const remove = (id: string): void => {
    const i = panels.findIndex((p) => p.id === id)
    if (i !== -1) panels.splice(i, 1)
  }
  const api = {
    panels,
    groups: [group],
    get activePanel() {
      return panels[0]
    },
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (o: { id: string; params?: Record<string, unknown> }) =>
      panels.find((p) => p.id === o.id) ?? add(o.id, o.params),
    removePanel: (p: FakePanel) => remove(p.id),
    toJSON: () => snapshotOf(panels.map((p) => p.id)),
    fromJSON(state: SerializedDockview) {
      rebuilds++
      panels.length = 0
      if ((state as { broken?: boolean }).broken) {
        rails.add('left')
        throw new Error('Invalid grid element')
      }
      for (const id of Object.keys(state.panels)) add(id)
    },
    clear() {
      rebuilds++
      panels.length = 0
    },
    getEdgeGroup: (pos: string) =>
      rails.has(pos) ? { id: `edge-${pos}`, isCollapsed: () => false } : undefined,
    removeEdgeGroup: (pos: string) => void rails.delete(pos),
    addEdgeGroup(pos: string) {
      if (rails.has(pos)) throw new Error(`edge group already exists at position '${pos}'`)
      rails.add(pos)
      return { id: `edge-${pos}`, collapse: () => undefined, isCollapsed: () => false }
    }
  } as unknown as DockviewApi
  return {
    api,
    ids: () => panels.map((p) => p.id).sort(),
    place: (id) => void add(id),
    remove,
    rebuilds: () => rebuilds
  }
}

describe('layout — presets keep their own state', () => {
  let h: ReturnType<typeof setupHarness>
  let layout: ReturnType<typeof useLayoutStore>
  let chat: ReturnType<typeof useChatStore>
  let store: Map<string, string>
  let toast: Mock
  let dock: ReturnType<typeof fakeApi>

  function setProject(path: string): void {
    useAppStore().currentProject = { path, name: path } as never
  }

  beforeEach(async () => {
    store = installLocalStorage()
    toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    h = setupHarness()
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({})
    ;(h.api.chatListConversationSummaries as Mock).mockResolvedValue([summary('c1'), summary('c2')])
    openSpace()
    setProject(A)
    await useSettingsStore().hydrate()
    chat = useChatStore()
    await chat.loadConversations()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
    await layout.hydrate()
    dock = fakeApi()
    dockviewApi.value = dock.api
    await layout.applyPreset('Agentic')
  })

  it('brings back both presets as they were left, with their chats', async () => {
    chat.setCurrentConversation('c1')
    dock.remove('kanban')
    dock.remove(C1)
    dock.remove(C2)
    dock.place('wiki')
    dock.place(C1)
    const agentic = dock.ids()

    await layout.applyPreset('Standard')
    expect(dock.ids()).not.toEqual(agentic)
    dock.remove(C1)
    dock.place(C2)
    dock.place('git')
    chat.setCurrentConversation('c2')
    const standard = dock.ids()

    await layout.applyPreset('Agentic')
    expect(dock.ids()).toEqual(agentic)
    expect(layout.chatZoneConvId).toBe('c1')
    expect(chat.spaceConversationId).toBe('c1')
    expect(Object.keys(readSnapshot('chat', A)?.panels ?? {}).sort()).toEqual(agentic)

    await layout.applyPreset('Standard')
    expect(dock.ids()).toEqual(standard)
    expect(layout.chatZoneConvId).toBe('c2')
  })

  it('logs each switch with where it started', async () => {
    const report = vi.fn()
    h.api.diagReport = report
    dock.place('wiki')
    const panels = dock.ids().length
    await layout.applyPreset('Minimal')
    await layout.applyPreset('Agentic')
    const lines = report.mock.calls.map(([r]) => r).filter((r) => r.msg === 'switching preset')
    expect(lines.map((r) => r.data)).toEqual([
      expect.objectContaining({ from: 'Agentic', to: 'Minimal', resuming: false, panels }),
      expect.objectContaining({ from: 'Minimal', to: 'Agentic', resuming: true, reset: false })
    ])
  })

  it('reports which presets hold state, and never the active one', async () => {
    expect(layout.keptPresets).toEqual([])
    await layout.applyPreset('Minimal')
    expect(layout.keptPresets).toEqual(['Agentic'])
    await layout.applyPreset('Agentic')
    expect(layout.keptPresets).toEqual(['Minimal'])
    expect(hasPresetState('chat', 'Agentic', A)).toBe(false)
  })

  it('re-picking the active preset changes nothing, unless the dock is empty', async () => {
    dock.place('wiki')
    const before = dock.ids()
    const built = dock.rebuilds()
    await layout.applyPreset('Agentic')
    expect(dock.ids()).toEqual(before)
    expect(dock.rebuilds()).toBe(built)

    for (const id of dock.ids()) dock.remove(id)
    await layout.applyPreset('Agentic')
    expect(dock.ids().length).toBeGreaterThan(0)
  })

  it('reset rebuilds the active template and leaves other presets alone', async () => {
    const template = dock.ids()
    await layout.applyPreset('Minimal')
    dock.place('wiki')
    await layout.applyPreset('Agentic')
    dock.place('git-2')
    await layout.resetActivePreset()
    expect(dock.ids()).toEqual(template)
    expect(layout.activePreset).toBe('Agentic')
    expect(layout.keptPresets).toEqual(['Minimal'])
    await layout.applyPreset('Minimal')
    expect(dock.ids()).toContain('wiki')
  })

  it('a custom preset has a working state over a baseline that only saving changes', async () => {
    dock.place('wiki')
    const arranged = dock.ids()
    await layout.saveCustomPreset('Mine')
    expect(layout.activePreset).toBe('Mine')
    // Saving under a new name leaves the preset it was arranged in, which keeps it too.
    expect(layout.keptPresets).toEqual(['Agentic'])

    dock.place('git-2')
    await layout.applyPreset('Minimal')
    await layout.applyCustomPreset('Mine')
    expect(dock.ids()).toContain('git-2')

    await layout.resetActivePreset()
    expect(dock.ids()).toEqual(arranged)

    dock.place('git-3')
    await layout.saveCustomPreset('Mine')
    dock.remove('git-3')
    await layout.resetActivePreset()
    expect(dock.ids()).toContain('git-3')
  })

  it("deleting a custom preset drops every project's state for it", async () => {
    await layout.saveCustomPreset('Mine: v2')
    await layout.applyPreset('Minimal')
    writePresetState('chat', 'Mine: v2', snapshotOf(['wiki']), B)
    writePresetState('chat', 'Mine', snapshotOf(['wiki']), B)
    await layout.deleteCustomPreset('Mine: v2')
    expect(hasPresetState('chat', 'Mine: v2', A)).toBe(false)
    expect(hasPresetState('chat', 'Mine: v2', B)).toBe(false)
    expect(hasPresetState('chat', 'Mine', B)).toBe(true)
  })

  describe('extra terminals', () => {
    const groupIds = (): string[] => useTerminalStore().groups.map((g) => g.id)

    beforeEach(() => {
      useTerminalStore().ensureGroup('terminal-2')
      dock.place('terminal-2')
    })

    it('stay open while a kept preset holds them', async () => {
      await layout.applyPreset('Minimal')
      expect(dock.ids()).not.toContain('terminal-2')
      expect(groupIds()).toContain('terminal-2')
      await layout.applyPreset('Agentic')
      expect(dock.ids()).toContain('terminal-2')
      expect(groupIds()).toContain('terminal-2')
    })

    it('do not lend their id to a new terminal while put away', async () => {
      await layout.applyPreset('Minimal')
      expect(layout.addTerminalGroupPanel({ openInitialTab: false })).toBe('terminal-3')
    })

    it('keep their id reserved after a restart, when only the layout remembers it', async () => {
      await layout.applyPreset('Minimal')
      useTerminalStore().removeGroup('terminal-2')
      expect(layout.addTerminalGroupPanel({ openInitialTab: false })).toBe('terminal-3')
    })

    it('are the panel that opens when one of their tabs is asked for', async () => {
      await layout.applyPreset('Minimal')
      useTerminalStore().putAwayGroup('terminal-2')
      dock.place('terminal-3')
      layout.ensurePanel('terminal-2')
      expect(dock.ids()).toContain('terminal-2')
    })

    it('are left alone while the dock still belongs to the space being left', async () => {
      await layout.saveCustomPreset('Mine')
      await layout.applyPreset('Minimal')
      const leaving = { spaceId: `space:${B}`, shown: ref(true) } as unknown as SpaceGrid
      layout.attachGrid(leaving, dock.api, null)
      useTerminalStore().ensureGroup('terminal-5')
      await layout.deleteCustomPreset('Mine')
      expect(groupIds()).toContain('terminal-5')
    })

    it('close when a preset saved over drops them', async () => {
      await layout.saveCustomPreset('Mine')
      await layout.applyPreset('Agentic')
      dock.remove('terminal-2')
      await layout.applyPreset('Minimal')
      expect(groupIds()).toContain('terminal-2')
      await layout.saveCustomPreset('Mine')
      expect(groupIds()).not.toContain('terminal-2')
    })

    it('close when a reset drops them', async () => {
      await layout.resetActivePreset()
      expect(groupIds()).not.toContain('terminal-2')
    })

    it('close when the custom preset holding them is deleted', async () => {
      await layout.saveCustomPreset('Mine')
      await layout.applyPreset('Agentic')
      dock.remove('terminal-2')
      await layout.applyPreset('Minimal')
      expect(groupIds()).toContain('terminal-2')
      await layout.deleteCustomPreset('Mine')
      expect(groupIds()).not.toContain('terminal-2')
    })

    it('stay open while the other mode holds them', async () => {
      await layout.setWorkspaceMode('editor')
      await layout.applyPreset('Designer')
      expect(groupIds()).toContain('terminal-2')
      await layout.setWorkspaceMode('chat')
      expect(dock.ids()).toContain('terminal-2')
    })
  })

  it.each([
    ['corrupt JSON', '{nope'],
    ['a layout Dockview rejects', JSON.stringify(snapshotOf(['wiki'], { broken: true }))],
    ['a retired panel type', JSON.stringify(snapshotOf(['wiki', 'retiredThing']))],
    ['no panels', JSON.stringify(snapshotOf([]))]
  ])('falls back to the template on %s', async (_label, raw) => {
    const template = dock.ids()
    await layout.applyPreset('Minimal')
    store.set(presetStateKey('chat', 'Agentic', A), raw)
    await layout.applyPreset('Agentic')
    expect(dock.ids()).toEqual(template)
    expect(hasPresetState('chat', 'Agentic', A)).toBe(false)
  })

  it('reseeds the chat zone when its conversation was deleted meanwhile', async () => {
    await layout.applyPreset('Minimal')
    writePresetState('chat', 'Agentic', snapshotOf([chatPanelId('gone'), 'wiki']), A)
    await layout.applyPreset('Agentic')
    expect(dock.ids()).not.toContain(chatPanelId('gone'))
    expect(dock.ids()).toContain('wiki')
    expect(['c1', 'c2']).toContain(layout.chatZoneConvId)
  })

  it('cancels the switch when the layout being left cannot be saved', async () => {
    dock.place('wiki')
    const before = dock.ids()
    const real = localStorage.setItem
    localStorage.setItem = (k: string, v: string) => {
      if (k.startsWith('layout-preset-state-v1')) throw new Error('quota')
      real(k, v)
    }
    await layout.applyPreset('Minimal')
    expect(layout.activePreset).toBe('Agentic')
    expect(dock.ids()).toEqual(before)
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Preset switch cancelled.' })
    )
  })

  it('docks pop-outs back into the layout being left', async () => {
    dock.remove('wiki')
    layout.poppedOutPanels.add('wiki')
    await layout.applyPreset('Minimal')
    expect(Object.keys(readPresetState('chat', 'Agentic', A)?.panels ?? {})).toContain('wiki')
    expect(layout.poppedOutPanels.size).toBe(0)
  })

  it.each(['media-2', 'artifact-2', 'timer-3f2b'])(
    'keeps %s docked: a pop-out cannot show it',
    async (id) => {
      await layout.setWorkspaceMode('editor')
      dock.place(id)
      await layout.popOutPanel(id)
      expect(dock.ids()).toContain(id)
      expect(h.api.popoutCreate).not.toHaveBeenCalled()
    }
  )

  it('keeps Chat and Editor Mode state apart', async () => {
    dock.place('wiki')
    await layout.applyPreset('Standard')
    await layout.setWorkspaceMode('editor')
    expect(layout.activePreset).toBe('Agentic')
    expect(layout.keptPresets).toEqual([])
    await layout.applyPreset('Designer')
    expect(hasPresetState('editor', 'Agentic', A)).toBe(true)
    await layout.setWorkspaceMode('chat')
    expect(layout.activePreset).toBe('Standard')
    await layout.applyPreset('Agentic')
    expect(dock.ids()).toContain('wiki')
  })

  it('adopts the single snapshot of an older build as the active preset, per project', async () => {
    store.clear()
    writeStoredPreset('chat', 'Agentic')
    writeSnapshot('chat', snapshotOf([C1, 'wiki']), A)
    writeSnapshot('chat', snapshotOf([C2, 'git']), B)

    await layout.hydrate()
    await layout.restoreLiveLayout()
    expect(dock.ids()).toEqual([C1, 'wiki'].sort())
    await layout.applyPreset('Minimal')
    expect(readProjectPreset('chat', A)).toBe('Minimal')
    await layout.applyPreset('Agentic')
    expect(dock.ids()).toEqual([C1, 'wiki'].sort())

    // Another project's pick must not rename the preset this one has open.
    setProject(B)
    await layout.hydrate()
    await layout.restoreLiveLayout()
    await layout.applyPreset('Writing')
    setProject(A)
    await layout.hydrate()
    expect(layout.activePreset).toBe('Agentic')
    await layout.restoreLiveLayout()
    expect(dock.ids()).toEqual([C1, 'wiki'].sort())
  })

  it('survives a restart: the inactive preset is still as it was left', async () => {
    dock.place('wiki')
    const agentic = dock.ids()
    await layout.applyPreset('Minimal')

    const stored = new Map(store)
    h = setupHarness()
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({})
    ;(h.api.chatListConversationSummaries as Mock).mockResolvedValue([summary('c1'), summary('c2')])
    openSpace()
    setProject(A)
    await useSettingsStore().hydrate()
    expect(new Map(store)).toEqual(stored)
    layout = useLayoutStore()
    dock = fakeApi()
    dockviewApi.value = dock.api
    await layout.hydrate()
    await layout.restoreLiveLayout()
    expect(layout.activePreset).toBe('Minimal')
    await layout.applyPreset('Agentic')
    expect(dock.ids()).toEqual(agentic)
  })

  it('restores a layout that holds a wellbeing timer', async () => {
    const saved = snapshotOf(['wiki', 'timer-3f2b-77'])
    writeSnapshot('chat', saved, A)
    await layout.hydrate()
    expect(Object.keys(layout.savedState?.panels ?? {})).toEqual(['wiki', 'timer-3f2b-77'])
  })

  it('never stops or starts a session', async () => {
    await layout.applyPreset('Minimal')
    await layout.applyPreset('Agentic')
    await layout.resetActivePreset()
    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamInterrupt).not.toHaveBeenCalled()
    expect(h.api.chatCreateConversation).not.toHaveBeenCalled()
  })

  it('applies a new preset when layout.activePreset changes externally (e.g. kleron_change_settings) without looping', async () => {
    const settings = useSettingsStore()
    ;(h.api.settingsSet as Mock).mockClear()

    settings._applyChanged({ ...settings._data, 'layout.activePreset': 'Minimal' })
    await Promise.resolve()
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))

    expect(layout.activePreset).toBe('Minimal')
    // Must not bounce back into a redundant settingsSet IPC write.
    expect(h.api.settingsSet).not.toHaveBeenCalled()
  })
})
