import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { setupHarness } from './_harness'
import { useSettingsStore } from '../settings'
import { useLayoutStore, dockviewApi, isPanelDragging, workspaceMode } from '../layout'
import {
  LAYOUT_MODE_KEY,
  LEGACY_V2_KEY,
  modeKey,
  readSnapshot,
  readStoredMode,
  snapshotKey,
  writeSnapshot,
  writeStoredMode
} from '../layoutStorage'
import { useAppStore } from '../app'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { chatPanelId } from '@shared/panelId'

function installLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  const ls = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size
    }
  }
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true })
  return store
}

interface FakePanel {
  id: string
  params?: Record<string, unknown>
  group: {
    header: { hidden: boolean }
    panels: FakePanel[]
    api: { id: string; location: { type: 'grid' } }
  }
  api: { setActive: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }
}

function snapshotOf(ids: string[]): SerializedDockview {
  return {
    grid: { root: {}, width: 800, height: 600, orientation: 0 },
    panels: Object.fromEntries(ids.map((id) => [id, { id }])),
    activeGroup: undefined
  } as unknown as SerializedDockview
}

function fakeApi(initialIds: string[]): {
  api: DockviewApi
  panels: FakePanel[]
} {
  const group = {
    header: { hidden: false },
    panels: [] as FakePanel[],
    api: { id: 'g1', location: { type: 'grid' as const }, setConstraints: vi.fn() }
  }
  const panels: FakePanel[] = []
  function add(id: string, params?: Record<string, unknown>): FakePanel {
    const p: FakePanel = {
      id,
      params,
      group,
      api: { setActive: vi.fn(), close: vi.fn() }
    }
    panels.push(p)
    group.panels.push(p)
    return p
  }
  for (const id of initialIds) add(id)

  const api = {
    get panels() {
      return panels
    },
    get groups() {
      return [group]
    },
    get activePanel() {
      return panels[0]
    },
    getPanel(id: string) {
      return panels.find((p) => p.id === id)
    },
    addPanel(opts: { id: string; params?: Record<string, unknown> }) {
      const existing = panels.find((p) => p.id === opts.id)
      if (existing) return existing
      return add(opts.id, opts.params)
    },
    removePanel(panel: FakePanel) {
      const i = panels.findIndex((p) => p.id === panel.id)
      if (i !== -1) panels.splice(i, 1)
      const gi = group.panels.indexOf(panel)
      if (gi !== -1) group.panels.splice(gi, 1)
    },
    toJSON() {
      return snapshotOf(panels.map((p) => p.id))
    },
    fromJSON(state: SerializedDockview) {
      panels.length = 0
      group.panels.length = 0
      for (const id of Object.keys(state.panels ?? {})) add(id)
    },
    clear() {
      panels.length = 0
      group.panels.length = 0
    },
    getEdgeGroup() {
      return undefined
    },
    removeEdgeGroup() {
      return undefined
    },
    addEdgeGroup() {
      return {
        id: 'edge-left',
        collapse() {
          return undefined
        },
        isCollapsed: () => false
      }
    }
  } as unknown as DockviewApi
  return { api, panels }
}

describe('layout — mode flip + dual persistence', () => {
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    installLocalStorage()
    setupHarness()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    isPanelDragging.value = false
    dockviewApi.value = null
  })

  it('persistLayout writes the current mode snapshot through the storage module', () => {
    const { api } = fakeApi(['explorer', chatPanelId('c1')])
    dockviewApi.value = api
    expect(layout.persistLayout()).toBe(true)
    expect(Object.keys(readSnapshot('chat')?.panels ?? {}).sort()).toEqual(
      ['explorer', chatPanelId('c1')].sort()
    )
    expect(readSnapshot('editor')).toBeNull()
  })

  it('a successful flip saves outgoing and restores incoming exactly', async () => {
    writeSnapshot('editor', snapshotOf(['terminal', 'editor']))
    const { api, panels } = fakeApi(['explorer', chatPanelId('c1')])
    dockviewApi.value = api

    const ok = await layout.setWorkspaceMode('editor')
    expect(ok).toBe(true)
    expect(workspaceMode.value).toBe('editor')
    expect(Object.keys(readSnapshot('chat')?.panels ?? {}).sort()).toEqual(
      ['explorer', chatPanelId('c1')].sort()
    )
    expect(panels.map((p) => p.id).sort()).toEqual(['editor', 'terminal'].sort())
  })

  it('a failed outgoing save cancels the flip and leaves the layout mounted', async () => {
    const { api, panels } = fakeApi(['explorer'])
    dockviewApi.value = api
    const originalSet = localStorage.setItem.bind(localStorage)
    localStorage.setItem = ((key: string, value: string) => {
      if (String(key).startsWith('layout-state-v3:')) throw new Error('quota')
      originalSet(key, value)
    }) as typeof localStorage.setItem

    const ok = await layout.setWorkspaceMode('editor')
    expect(ok).toBe(false)
    expect(workspaceMode.value).toBe('chat')
    expect(panels.map((p) => p.id)).toEqual(['explorer'])
  })

  it('refuses Editor Mode when it is not allowed', async () => {
    const toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    useSettingsStore()._data['layout.allowEditorMode'] = false
    const { api, panels } = fakeApi(['explorer'])
    dockviewApi.value = api

    expect(await layout.setWorkspaceMode('editor')).toBe(false)
    expect(await layout.toggleWorkspaceMode()).toBe(false)
    expect(workspaceMode.value).toBe('chat')
    expect(panels.map((p) => p.id)).toEqual(['explorer'])
    expect(toast.mock.calls[0][0].title).toBe('Editor Mode is turned off in this mode')
    expect(layout.isCommandOffered('layout:toggle-mode')).toBe(false)
    vi.unstubAllGlobals()
  })

  it('falls back to Chat Mode, saving Editor, when Editor Mode is turned off', async () => {
    writeSnapshot('chat', snapshotOf(['explorer', chatPanelId('c1')]))
    workspaceMode.value = 'editor'
    const { api, panels } = fakeApi(['terminal', 'editor'])
    dockviewApi.value = api

    useSettingsStore()._data['layout.allowEditorMode'] = false
    await vi.waitFor(() => expect(workspaceMode.value).toBe('chat'))
    expect(Object.keys(readSnapshot('editor')?.panels ?? {}).sort()).toEqual(
      ['editor', 'terminal'].sort()
    )
    expect(panels.some((p) => p.id === 'explorer')).toBe(true)
    expect(panels.some((p) => p.id.startsWith('chat:'))).toBe(true)
  })

  it('defers the flip while a Dockview drag is active, then applies it', async () => {
    writeSnapshot('editor', snapshotOf(['kanban']))
    const { api } = fakeApi(['explorer'])
    dockviewApi.value = api
    isPanelDragging.value = true

    const ok = await layout.setWorkspaceMode('editor')
    expect(ok).toBe(true)
    expect(workspaceMode.value).toBe('chat')

    isPanelDragging.value = false
    layout.flushPendingModeFlip()
    await vi.waitFor(() => expect(workspaceMode.value).toBe('editor'))
    expect(api.panels.map((p) => p.id)).toEqual(['kanban'])
  })

  it('Editor Mode restore is valid with zero chat panels', async () => {
    writeSnapshot('editor', snapshotOf(['explorer', 'terminal']))
    const { api } = fakeApi([chatPanelId('c1')])
    dockviewApi.value = api
    await layout.setWorkspaceMode('editor')
    expect(api.panels.some((p) => p.id.startsWith('chat:'))).toBe(false)
    expect(api.panels.map((p) => p.id).sort()).toEqual(['explorer', 'terminal'].sort())
  })

  it('keeps the active chat beside the editor when chatToEditKeepChat is on (Q7)', async () => {
    useSettingsStore()._data['workspace.chatToEditKeepChat'] = true
    writeSnapshot('editor', snapshotOf(['explorer', 'terminal']))
    const { api } = fakeApi([chatPanelId('c1')])
    dockviewApi.value = api
    await layout.setWorkspaceMode('editor')
    expect(api.panels.map((p) => p.id).sort()).toEqual(
      ['explorer', 'terminal', chatPanelId('c1')].sort()
    )
  })

  it('puts the chat used in Editor Mode into the chat zone on return (Q7 default)', async () => {
    writeSnapshot('chat', snapshotOf([chatPanelId('old')]))
    workspaceMode.value = 'editor'
    const { api } = fakeApi(['editor', chatPanelId('recent')])
    dockviewApi.value = api
    await layout.setWorkspaceMode('chat')
    const ids = api.panels.map((p) => p.id)
    expect(ids).toContain(chatPanelId('recent'))
    expect(ids).not.toContain(chatPanelId('old'))
  })

  it('leaves the Chat Mode chat in place when editToChatFocusLatest is off (Q7)', async () => {
    useSettingsStore()._data['workspace.editToChatFocusLatest'] = false
    writeSnapshot('chat', snapshotOf([chatPanelId('old')]))
    workspaceMode.value = 'editor'
    const { api } = fakeApi(['editor', chatPanelId('recent')])
    dockviewApi.value = api
    await layout.setWorkspaceMode('chat')
    // The harness knows no conversations, so restore repairs `old` into a fresh
    // chat; what matters is that the Editor Mode chat was not promoted.
    expect(api.panels.map((p) => p.id)).not.toContain(chatPanelId('recent'))
  })

  it('does not inspect legacy keys when a v3 Chat Mode snapshot exists', async () => {
    writeSnapshot('chat', snapshotOf([chatPanelId('canon')]))
    localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(snapshotOf(['chat', 'wiki'])))
    const { api } = fakeApi(['explorer'])
    dockviewApi.value = api
    await layout.hydrate()
    await layout.restoreLiveLayout()
    expect(api.panels.some((p) => p.id === 'wiki' || p.id === 'chat')).toBe(false)
    expect(localStorage.getItem(LEGACY_V2_KEY)).not.toBeNull()
  })

  it('layout.ts never touches layout-state localStorage directly', () => {
    const src = readFileSync(resolve(__dirname, '../layout.ts'), 'utf8')
    expect(src).not.toMatch(/localStorage/)
    expect(src).toContain('writeSnapshot')
    expect(src).toContain('readSnapshot')
    expect(snapshotKey('chat')).toBe('layout-state-v3:chat')
  })

  it('migrates a v2 layout into v3 Chat Mode and removes legacy keys after a successful write', async () => {
    localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(snapshotOf(['chat', 'explorer'])))
    const { api } = fakeApi([])
    dockviewApi.value = api
    await layout.hydrate()
    expect(workspaceMode.value).toBe('chat')
    await layout.restoreLiveLayout()
    expect(readSnapshot('chat')).not.toBeNull()
    expect(localStorage.getItem(LEGACY_V2_KEY)).toBeNull()
    expect(api.panels.some((p) => p.id === 'chat')).toBe(false)
    expect(api.panels.some((p) => p.id.startsWith('chat:'))).toBe(true)
    expect(api.panels.some((p) => p.id === 'explorer')).toBe(true)
  })

  it('keeps an Editor-only space in Editor Mode despite a leftover legacy key', async () => {
    const app = useAppStore()
    await app.openProject({ path: '/projects/editor-only', name: 'editor-only' })
    const spaceId = shownSpaceId.value!
    writeSnapshot('editor', snapshotOf(['terminal', 'editor']), '/projects/editor-only')
    writeStoredMode('editor', spaceId)
    localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(snapshotOf(['chat', 'wiki'])))

    const setItemSpy = vi.spyOn(localStorage, 'setItem')
    await layout.hydrate()

    expect(workspaceMode.value).toBe('editor')
    expect(readSnapshot('chat', '/projects/editor-only')).toBeNull()
    expect(setItemSpy).not.toHaveBeenCalledWith(modeKey(spaceId), expect.anything())
    expect(setItemSpy).not.toHaveBeenCalledWith(LAYOUT_MODE_KEY, expect.anything())
    expect(localStorage.getItem(modeKey(spaceId))).toBe('editor')
    expect(localStorage.getItem(LEGACY_V2_KEY)).not.toBeNull()
  })

  it('does not trigger legacy migration or overwrite saved mode when booting at Hub', async () => {
    shownSpaceId.value = null
    writeStoredMode('editor')
    localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(snapshotOf(['chat', 'wiki'])))

    const setItemSpy = vi.spyOn(localStorage, 'setItem')
    await layout.hydrate()

    expect(workspaceMode.value).toBe('editor')
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAYOUT_MODE_KEY)).toBe('editor')
    expect(localStorage.getItem(LEGACY_V2_KEY)).not.toBeNull()
  })

  it('clamps to Chat Mode in memory when allowEditorMode is off without overwriting saved Editor Mode and restores when re-enabled', async () => {
    const app = useAppStore()
    await app.openProject({ path: '/projects/roundtrip', name: 'roundtrip' })
    const spaceId = shownSpaceId.value!
    writeSnapshot('chat', snapshotOf(['explorer', chatPanelId('c1')]), '/projects/roundtrip')
    writeSnapshot('editor', snapshotOf(['terminal', 'editor']), '/projects/roundtrip')
    writeStoredMode('editor', spaceId)

    // Boot with layout.allowEditorMode = false: clamps in memory, leaves saved mode intact.
    useSettingsStore()._data['layout.allowEditorMode'] = false
    await layout.hydrate()
    expect(workspaceMode.value).toBe('chat')
    expect(readStoredMode(spaceId)).toBe('editor')
    expect(localStorage.getItem(modeKey(spaceId))).toBe('editor')

    // Re-enable in-session: restores saved Editor Mode.
    const { api } = fakeApi(['explorer', chatPanelId('c1')])
    dockviewApi.value = api
    useSettingsStore()._data['layout.allowEditorMode'] = true
    await vi.waitFor(() => expect(workspaceMode.value).toBe('editor'))
    expect(readStoredMode(spaceId)).toBe('editor')

    // Turn off again in-session: clamps to Chat, still preserves saved Editor Mode.
    useSettingsStore()._data['layout.allowEditorMode'] = false
    await vi.waitFor(() => expect(workspaceMode.value).toBe('chat'))
    expect(readStoredMode(spaceId)).toBe('editor')

    // Re-hydrate with allowEditorMode on (simulated restart): restores Editor Mode.
    useSettingsStore()._data['layout.allowEditorMode'] = true
    await layout.hydrate()
    expect(workspaceMode.value).toBe('editor')
  })
})
