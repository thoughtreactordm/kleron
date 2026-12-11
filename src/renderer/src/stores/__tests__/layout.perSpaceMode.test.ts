import { describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useLayoutStore, dockviewApi, workspaceMode } from '../layout'
import { useSettingsStore } from '../settings'
import {
  LAYOUT_MODE_KEY,
  LEGACY_V2_KEY,
  modeKey,
  readStoredMode,
  writeSnapshot,
  writeStoredMode
} from '../layoutStorage'
import type { SerializedDockview } from 'dockview-core'

// Per-space workspace mode persistence (WS56-4, spec-0-29-0-qol-and-fixes §3.7).
// Kept in its own file because `useProjectLifecycle` callbacks are module-level.

const A = { path: '/projects/space-a', name: 'space-a' }
const B = { path: '/projects/space-b', name: 'space-b' }
const C = { path: '/projects/space-c', name: 'space-c' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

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

function snapshotOf(ids: string[]): SerializedDockview {
  return {
    grid: { root: {}, width: 800, height: 600, orientation: 0 },
    panels: Object.fromEntries(ids.map((id) => [id, { id }])),
    activeGroup: undefined
  } as unknown as SerializedDockview
}

describe('layout store — per-space workspace mode persistence', () => {
  it('persists workspace mode per space and restores each space across restarts', async () => {
    const ls = installLocalStorage()
    const h1 = setupHarness()
    ;(h1.api.settingsGetAll as Mock).mockResolvedValue({
      'experience.mode': 'advanced',
      'layout.defaultMode': 'chat'
    })
    await useSettingsStore().hydrate()
    const app1 = useAppStore()
    const layout1 = useLayoutStore()
    dockviewApi.value = null

    // Open Space A, hydrate, and explicitly switch it to Editor Mode.
    await app1.openProject(A)
    await layout1.hydrate()
    expect(workspaceMode.value).toBe('chat')
    expect(await layout1.setWorkspaceMode('editor')).toBe(true)
    expect(ls.get(modeKey(ID_A))).toBe('editor')

    // Open Space B: has no saved mode yet, so it resolves to layout.defaultMode ('chat'),
    // not Space A's 'editor' mode.
    await app1.openProject(B)
    expect(workspaceMode.value).toBe('chat')
    expect(ls.has(modeKey(ID_B))).toBe(false)

    // Explicitly switch Space B to Editor then back to Chat so B has its own saved 'chat' key.
    await layout1.setWorkspaceMode('editor')
    await layout1.setWorkspaceMode('chat')
    expect(ls.get(modeKey(ID_B))).toBe('chat')
    expect(ls.get(modeKey(ID_A))).toBe('editor')

    // Simulate a full app restart (fresh Pinia stores, same localStorage).
    const h2 = setupHarness()
    ;(h2.api.settingsGetAll as Mock).mockResolvedValue({
      'experience.mode': 'advanced',
      'layout.defaultMode': 'chat'
    })
    await useSettingsStore().hydrate()
    const app2 = useAppStore()
    const layout2 = useLayoutStore()
    dockviewApi.value = null

    // Boot into Space A: restores 'editor' from layout-mode-v2:space:/projects/space-a.
    await app2.openProject(A)
    await layout2.hydrate()
    expect(workspaceMode.value).toBe('editor')

    // Switch to Space B: restores 'chat' from layout-mode-v2:space:/projects/space-b.
    await app2.openProject(B)
    expect(workspaceMode.value).toBe('chat')

    // Switch to Space C (no v2 key) with a legacy global layout-mode-v1 = 'editor':
    // falls back to layout-mode-v1.
    writeStoredMode('editor')
    expect(ls.get(LAYOUT_MODE_KEY)).toBe('editor')
    await app2.openProject(C)
    expect(workspaceMode.value).toBe('editor')
    expect(readStoredMode(ID_B)).toBe('chat')
    expect(readStoredMode(ID_A)).toBe('editor')

    // Editor-only space with no stored mode + defaultMode='editor' + leftover legacy key:
    // Editor v3 snapshot suppresses legacy migration, so it opens in Editor Mode.
    ls.delete(LAYOUT_MODE_KEY)
    ls.set(LEGACY_V2_KEY, JSON.stringify(snapshotOf(['chat', 'wiki'])))
    const D = { path: '/projects/space-d', name: 'space-d' }
    writeSnapshot('editor', snapshotOf(['terminal', 'editor']), D.path)
    useSettingsStore()._data['layout.defaultMode'] = 'editor'
    await app2.openProject(D)
    expect(workspaceMode.value).toBe('editor')
    expect(ls.has(modeKey(`space:${D.path}`))).toBe(false)

    vi.unstubAllGlobals()
  })
})
