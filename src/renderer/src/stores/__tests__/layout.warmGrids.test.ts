import { describe, expect, it, vi, type Mock } from 'vitest'
import { computed, ref } from 'vue'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useLayoutStore, dockviewApi } from '../layout'
import { useSettingsStore } from '../settings'
import { atHub } from '@renderer/composables/hubState'
import type { SpaceGrid } from '@renderer/composables/spaceGrids'
import type { SpaceId } from '@shared/spaces'

// WS35-12 (spec-hub H21): each warm space has its own grid and Dockview API.
// Switching shows the incoming grid (warm: no rebuild) and freezes the one
// left; an evicted grid is rebuilt when its space is shown again. One
// scenario: the space lifecycle's callbacks are module-level, so a second
// store in this file would answer the same switches.

const A = { path: '/projects/a', name: 'a' }
const B = { path: '/projects/b', name: 'b' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

function installLocalStorage(): void {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k)
  })
}

interface FakePanel {
  id: string
  params?: Record<string, unknown>
  group: unknown
  view: { content: { element: object }; tab: { element: object } }
  api: { setActive: Mock; close: Mock }
}

/** Enough of a Dockview API for a restore, counting rebuilds. */
function fakeApi(): {
  api: DockviewApi
  rebuilds: () => number
  /** A panel the user placed, outside the store's ladder. */
  place: (id: string) => void
} {
  const group = {
    header: { hidden: false },
    panels: [] as FakePanel[],
    api: { id: 'g1', location: { type: 'grid' as const }, setConstraints: vi.fn() }
  }
  const panels: FakePanel[] = []
  let rebuilds = 0
  function add(id: string, params?: Record<string, unknown>): FakePanel {
    const p: FakePanel = {
      id,
      params,
      group,
      view: { content: { element: {} }, tab: { element: {} } },
      api: { setActive: vi.fn(), close: vi.fn() }
    }
    panels.push(p)
    group.panels.push(p)
    return p
  }
  function reset(): void {
    rebuilds++
    panels.length = 0
    group.panels.length = 0
  }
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
    activeGroup: undefined,
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (opts: { id: string; params?: Record<string, unknown> }) =>
      panels.find((p) => p.id === opts.id) ?? add(opts.id, opts.params),
    removePanel(panel: FakePanel) {
      panels.splice(panels.indexOf(panel), 1)
      group.panels.splice(group.panels.indexOf(panel), 1)
    },
    toJSON: () =>
      ({
        grid: { root: {}, width: 800, height: 600, orientation: 0 },
        panels: Object.fromEntries(panels.map((p) => [p.id, { id: p.id }]))
      }) as unknown as SerializedDockview,
    fromJSON(state: SerializedDockview) {
      reset()
      for (const id of Object.keys(state.panels ?? {})) add(id)
    },
    clear: reset,
    getEdgeGroup: () => undefined,
    removeEdgeGroup: () => undefined,
    addEdgeGroup: () => ({ id: 'edge-left', collapse: () => undefined, isCollapsed: () => false })
  } as unknown as DockviewApi
  return { api, rebuilds: () => rebuilds, place: (id) => void add(id) }
}

function makeGrid(spaceId: SpaceId): SpaceGrid {
  const shown = ref(true)
  return { spaceId, shown, veiled: computed(() => !shown.value), tearingDown: false }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('layout store — a grid per warm space', () => {
  it('shows a warm grid without a rebuild, and rebuilds an evicted one', async () => {
    installLocalStorage()
    const h = setupHarness()
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    const layout = useLayoutStore()
    const app = useAppStore()

    await app.openProject(A)
    atHub.value = false
    await layout.hydrate()
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    layout.attachGrid(gridA, a.api, null)
    await settle()
    expect(dockviewApi.value).toBe(a.api)
    expect(a.api.panels.length).toBeGreaterThan(0)
    const aBuilt = a.rebuilds()

    // To B: A's grid is hidden and frozen; B's mounts and restores.
    await app.openProject(B)
    expect(gridA.shown.value).toBe(false)
    expect(dockviewApi.value).toBeNull()
    const gridB = makeGrid(ID_B)
    const b = fakeApi()
    layout.attachGrid(gridB, b.api, null)
    await settle()
    expect(dockviewApi.value).toBe(b.api)
    expect(b.api.panels.length).toBeGreaterThan(0)
    // Something only B's layout has, saved when B is left.
    b.place('editor-7')

    // Back to A: its warm grid is shown as it was left, not rebuilt.
    await app.openProject(A)
    await settle()
    expect(dockviewApi.value).toBe(a.api)
    expect(gridA.shown.value).toBe(true)
    expect(gridB.shown.value).toBe(false)
    expect(a.rebuilds()).toBe(aBuilt)

    // B is evicted while hidden: the shown grid is untouched.
    layout.detachGrid(ID_B, b.api)
    expect(dockviewApi.value).toBe(a.api)

    // A shown warm grid has nothing to wait for (WS35-13).
    expect(layout.hasGrid(ID_A)).toBe(true)
    let warmReady = false
    void layout.whenGridRestored(ID_A).then(() => (warmReady = true))
    await settle()
    expect(warmReady).toBe(true)

    // Back to B: a new grid mounts and is rebuilt from B's saved layout. The
    // cold-return veil waits for that restore, across the grid's attach.
    expect(layout.hasGrid(ID_B)).toBe(false)
    await app.openProject(B)
    let coldReady = false
    void layout.whenGridRestored(ID_B).then(() => (coldReady = true))
    await settle()
    expect(coldReady).toBe(false)
    const b2 = fakeApi()
    layout.attachGrid(makeGrid(ID_B), b2.api, null)
    await settle()
    expect(coldReady).toBe(true)
    expect(dockviewApi.value).toBe(b2.api)
    expect(b2.rebuilds()).toBeGreaterThan(0)
    // Chat panels re-pair to a live conversation, which this mock doesn't list.
    const nonChat = (api: DockviewApi): string[] =>
      api.panels
        .map((p) => p.id)
        .filter((id) => !id.startsWith('chat:'))
        .sort()
    expect(nonChat(b2.api)).toEqual(nonChat(b.api))
    expect(nonChat(b2.api)).toContain('editor-7')
    expect(nonChat(a.api)).not.toContain('editor-7')
    expect(a.rebuilds()).toBe(aBuilt)

    vi.unstubAllGlobals()
  })
})
