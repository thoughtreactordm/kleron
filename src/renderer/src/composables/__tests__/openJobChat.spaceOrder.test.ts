import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { computed, effectScope, ref, type EffectScope } from 'vue'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceGrid } from '@renderer/composables/spaceGrids'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { chatPanelId } from '@shared/panelId'
import type { ConversationSummary } from '@shared/chatDb'
import type { SpaceEntry, SpaceId } from '@shared/spaces'

// Regression tests for cross-space chat bleed via openJobChat and rapid space switching.

const A = { path: '/projects/space-a', name: 'space-a' }
const B = { path: '/projects/space-b', name: 'space-b' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

const REGISTRY: SpaceEntry[] = [
  {
    id: ID_A,
    kind: 'project',
    name: A.name,
    location: { type: 'local', path: A.path },
    pinned: false,
    lastOpened: '2026-12-07T00:00:00.000Z'
  },
  {
    id: ID_B,
    kind: 'project',
    name: B.name,
    location: { type: 'local', path: B.path },
    pinned: false,
    lastOpened: '2026-12-07T00:00:00.000Z'
  }
]

const summary = (id: string): ConversationSummary =>
  ({ id, title: id, pinned: false, updatedAt: 1, messageCount: 0 }) as ConversationSummary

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

function fakeApi(): { api: DockviewApi; panelIds: () => string[] } {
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
      view: { content: { element: {} }, tab: { element: {} } },
      api: { setActive: vi.fn(), close: vi.fn() }
    }
    panels.push(p)
    group.panels.push(p)
    return p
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
      const idx = panels.indexOf(panel)
      if (idx >= 0) panels.splice(idx, 1)
      const gIdx = group.panels.indexOf(panel)
      if (gIdx >= 0) group.panels.splice(gIdx, 1)
    },
    toJSON: () =>
      ({
        grid: { root: {}, width: 800, height: 600, orientation: 0 },
        panels: Object.fromEntries(panels.map((p) => [p.id, { id: p.id }]))
      }) as unknown as SerializedDockview,
    fromJSON(state: SerializedDockview) {
      panels.length = 0
      group.panels.length = 0
      for (const id of Object.keys(state.panels ?? {})) add(id)
    },
    clear() {
      panels.length = 0
      group.panels.length = 0
    },
    getEdgeGroup: () => undefined,
    removeEdgeGroup: () => undefined,
    addEdgeGroup: () => ({ id: 'edge-left', collapse: () => undefined, isCollapsed: () => false })
  } as unknown as DockviewApi
  return { api, panelIds: () => panels.map((p) => p.id) }
}

function makeGrid(spaceId: SpaceId): SpaceGrid {
  const shown = ref(true)
  return { spaceId, shown, veiled: computed(() => !shown.value), tearingDown: false }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('openJobChat & cross-space chat guards (WS53-3)', () => {
  let h: ApiMock
  let visible: SpaceId | null = null
  let app: ReturnType<typeof useAppStore>
  let chat: ReturnType<typeof useChatStore>
  let layout: ReturnType<typeof useLayoutStore>
  let scope: EffectScope | null = null
  let spacesChangedCb: () => void = () => {}

  beforeEach(async () => {
    installLocalStorage()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    h = setupHarness()
    Object.assign(window, {
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
      clearTimeout: (id: number) => clearTimeout(id)
    })
    visible = null
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    h.api.spacesList = vi.fn(async () => REGISTRY)
    h.api.onSpacesChanged = vi.fn((cb: () => void) => {
      spacesChangedCb = cb
      return () => {}
    })
    h.api.spacesFamiliarsSkip = vi.fn(async () => null)
    h.api.projectSpaceIcon = vi.fn(async () => null)
    h.api.gitIsRepo = vi.fn(async () => true)
    h.api.gitStatus = vi.fn(async () => ({
      ok: false,
      failure: { kind: 'no-active-repo', message: 'test' }
    }))
    h.api.popoutList = vi.fn(async () => [])
    h.api.squadJobs = vi.fn(async () => [])
    h.api.onSquadThreadLine = vi.fn(() => () => {})
    h.api.onSquadDeliver = vi.fn(() => () => {})
    h.api.onSquadAskRespond = vi.fn(() => () => {})
    ;(h.api.spaceShow as Mock).mockImplementation(async (id: SpaceId) => {
      visible = id
      return { ok: true }
    })
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) => {
      if (scope === 'hub') return [summary('hub-thread-1')]
      if (visible === ID_A) return [summary('conv-a')]
      if (visible === ID_B) return [summary('conv-b-job')]
      return []
    })
    await useSettingsStore().hydrate()
    app = useAppStore()
    chat = useChatStore()
    layout = useLayoutStore()
    await layout.hydrate()
    spacesChangedCb()
    await settle()
  })

  const attachedGrids: Array<[SpaceId, DockviewApi]> = []
  function attach(grid: SpaceGrid, api: DockviewApi): void {
    attachedGrids.push([grid.spaceId, api])
    layout.attachGrid(grid, api, null)
  }

  afterEach(() => {
    for (const [id, api] of attachedGrids.splice(0)) layout.detachGrid(id, api)
    scope?.stop()
    scope = null
    vi.unstubAllGlobals()
  })

  function mountStripAndSquad(): {
    strip: ReturnType<typeof useSpacesStrip>
    squad: ReturnType<typeof useSquadThreads>
  } {
    scope?.stop()
    scope = effectScope()
    return scope.run(() => ({
      strip: useSpacesStrip(),
      squad: useSquadThreads()
    }))!
  }

  it('switches to the target space and waits for its grid to restore before opening the job chat', async () => {
    const { strip, squad } = mountStripAndSquad()
    await settle()

    await app.openProject(A)
    atHub.value = false
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    attach(gridA, a.api)
    await settle()

    // B is not warm yet; attach its grid once `shownSpaceId` moves to B.
    const gridB = makeGrid(ID_B)
    const b = fakeApi()
    const openPromise = squad.openJobChat(ID_B, 'conv-b-job')

    // Wait past VEIL_IN_MS for `present(ID_B)` to flip `shownSpaceId` to ID_B.
    await new Promise((r) => setTimeout(r, 150))
    expect(shownSpaceId.value).toBe(ID_B)
    // Before B's grid attaches, A's grid must NOT have received B's job chat.
    expect(a.panelIds()).not.toContain(chatPanelId('conv-b-job'))

    attach(gridB, b.api)
    await openPromise

    expect(shownSpaceId.value).toBe(ID_B)
    expect(dockviewApi.value).toBe(b.api)
    expect(b.panelIds()).toContain(chatPanelId('conv-b-job'))
    expect(a.panelIds()).not.toContain(chatPanelId('conv-b-job'))
    expect(strip.atHub.value).toBe(false)
  })

  it('aborts opening the job chat when a newer space switch supersedes enterSpace', async () => {
    const { strip, squad } = mountStripAndSquad()
    await settle()

    await app.openProject(A)
    atHub.value = false
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    attach(gridA, a.api)
    await settle()

    // Start opening a job chat in cold Space B, then immediately switch back to warm Space A.
    const openPromise = squad.openJobChat(ID_B, 'conv-b-job')
    const backOk = await strip.enterSpace(ID_A)
    await openPromise

    expect(backOk).toBe(true)
    expect(shownSpaceId.value).toBe(ID_A)
    expect(dockviewApi.value).toBe(a.api)
    expect(a.panelIds()).not.toContain(chatPanelId('conv-b-job'))
  })

  it('refuses to mount another space or hub conversation inside the active space grid', async () => {
    await app.openProject(A)
    atHub.value = false
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    attach(gridA, a.api)
    await settle()

    // Open B so conv-b-job is recorded under ID_B, then return to A.
    await app.openProject(B)
    const gridB = makeGrid(ID_B)
    const b = fakeApi()
    attach(gridB, b.api)
    await chat.loadConversations()
    await settle()

    await app.openProject(A)
    await chat.loadConversations()
    await settle()

    expect(await layout.openConversationPanel('conv-b-job', { spaceId: ID_B })).toBe('')
    // Implicit ownership guard via chat.spaceOfConversation
    expect(await layout.openConversationPanel('conv-b-job')).toBe('')
    expect(await layout.openConversationPanel('hub-thread-1')).toBe('')
    expect(a.panelIds()).not.toContain(chatPanelId('conv-b-job'))
    expect(a.panelIds()).not.toContain(chatPanelId('hub-thread-1'))
  })

  it('shows a space again when the user returns while it is still being left', async () => {
    await app.openProject(B)
    const gridB = makeGrid(ID_B)
    attach(gridB, fakeApi().api)
    await app.openProject(A)
    atHub.value = false
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    attach(gridA, a.api)
    await settle()

    let answerWorkspace!: (workspace: null) => void
    ;(h.api.workspaceGet as Mock).mockReturnValueOnce(
      new Promise((resolve) => (answerWorkspace = resolve))
    )
    const away = app.showSpace(ID_B)
    await vi.waitFor(() => expect(gridA.shown.value).toBe(false))
    const back = app.showSpace(ID_A)
    answerWorkspace(null)
    await Promise.all([away, back])

    expect(shownSpaceId.value).toBe(ID_A)
    expect(gridA.shown.value).toBe(true)
    expect(gridB.shown.value).toBe(false)
    expect(dockviewApi.value).toBe(a.api)
  })

  it('opens a space on its next show when a newer switch overtook its first one', async () => {
    const opened: string[] = []
    useProjectLifecycle().onSpaceOpen((_project, id) => void opened.push(id))
    await app.openProject(A)
    let answerWorkspace!: (workspace: null) => void
    ;(h.api.workspaceGet as Mock).mockReturnValueOnce(
      new Promise((resolve) => (answerWorkspace = resolve))
    )
    const calls = (h.api.workspaceGet as Mock).mock.calls.length
    const first = app.openProject(B)
    await vi.waitFor(() =>
      expect((h.api.workspaceGet as Mock).mock.calls.length).toBeGreaterThan(calls)
    )
    const back = app.showSpace(ID_A)
    answerWorkspace(null)
    await Promise.all([first, back])
    expect(shownSpaceId.value).toBe(ID_A)
    expect(opened).toEqual([ID_A])

    await app.showSpace(ID_B)
    expect(opened).toEqual([ID_A, ID_B])
  })

  it('serializes rapid warm-space toggles without leaving the final shown grid frozen', async () => {
    await app.openProject(A)
    atHub.value = false
    const gridA = makeGrid(ID_A)
    const a = fakeApi()
    attach(gridA, a.api)
    await settle()

    await app.openProject(B)
    const gridB = makeGrid(ID_B)
    const b = fakeApi()
    attach(gridB, b.api)
    await settle()

    // Introduce small async jitter in spaceShow so rapid calls overlap.
    ;(h.api.spaceShow as Mock).mockImplementation(async (id: SpaceId) => {
      await new Promise((r) => setTimeout(r, 15))
      visible = id
      return { ok: true }
    })

    const { strip } = mountStripAndSquad()
    await settle()

    // Rapidly bounce B -> A -> B -> A -> B without awaiting between clicks.
    const r1 = strip.enterSpace(ID_A)
    const r2 = strip.enterSpace(ID_B)
    const r3 = strip.enterSpace(ID_A)
    const r4 = strip.enterSpace(ID_B)

    const results = await Promise.all([r1, r2, r3, r4])
    await settle()

    expect(results[3]).toBe(true)
    expect(shownSpaceId.value).toBe(ID_B)
    expect(dockviewApi.value).toBe(b.api)
    expect(gridB.shown.value).toBe(true)
    expect(gridA.shown.value).toBe(false)
    expect(layout.isGridActive(ID_B)).toBe(true)
  })
})
