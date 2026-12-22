import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  nextTick,
  provide,
  ref,
  type RendererOptions
} from 'vue'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { SPACE_GRID, type SpaceGrid } from '../spaceGrids'
import { usePreviewRoot } from '../usePreviewRoot'
import { useNativeViewOverlay } from '../useNativeViewOverlay'
import { useArtifactView } from '../useArtifactView'
import { atHub } from '../hubState'
import { shownSpaceId } from '../spaceScope'
import { clearSpaceFade, SPACE_FADE_MS, spaceFading } from '../spaceVeil'
import type { PreviewSession } from '@shared/preview/preview'
import type { SpaceId } from '@shared/spaces'

// Regression tests for WS53-3 (Bug 2: renderer warm-space switching guards for
// PreviewPanel & ArtifactPanel native views).

interface FakeNode {
  tag: string
  children: FakeNode[]
  parent: FakeNode | null
}
const mkNode = (tag: string): FakeNode => ({ tag, children: [], parent: null })
const ops: RendererOptions<FakeNode, FakeNode> = {
  createElement: (tag) => mkNode(tag),
  createText: () => mkNode('#text'),
  createComment: () => mkNode('#comment'),
  setText: () => {},
  setElementText: () => {},
  insert: (child, parent) => {
    child.parent = parent
    parent.children.push(child)
  },
  remove: (child) => {
    const p = child.parent
    if (!p) return
    const i = p.children.indexOf(child)
    if (i >= 0) p.children.splice(i, 1)
    child.parent = null
  },
  patchProp: () => {},
  parentNode: (n) => n.parent,
  nextSibling: () => null
}
const { render: renderFake } = createRenderer(ops)

const A = { path: '/projects/warm-a', name: 'warm-a' }
const B = { path: '/projects/warm-b', name: 'warm-b' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

function makeSession(
  id: string,
  projectRoot: string,
  status: PreviewSession['status'] = 'ready'
): PreviewSession {
  return {
    id,
    kind: 'dev-server',
    worktreeId: projectRoot,
    projectRoot,
    projectSupport: {
      framework: 'unknown',
      previewable: 'web',
      reason: 'ok',
      devCommand: 'npm run dev'
    },
    status,
    tabs: [],
    activeTabId: null,
    devServerPtyId: null,
    url: 'http://localhost:5173',
    staticUrl: null,
    debuggerAttached: true,
    zoomFactor: 1,
    lastErrorLog: null,
    lastActiveAt: Date.now(),
    createdAt: Date.now()
  }
}

function fakeAreaEl(): HTMLElement {
  return {
    getBoundingClientRect: () =>
      ({ left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600 }) as DOMRect
  } as unknown as HTMLElement
}

describe('warm-space native view & preview/artifact switch guards (WS53-3)', () => {
  let hMock: ApiMock
  let rafQueue: Map<number, () => void>
  let nextRafId: number

  beforeEach(async () => {
    rafQueue = new Map()
    nextRafId = 1
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue.delete(id)
    })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
      }
    )
    vi.stubGlobal('document', {
      querySelector: () => null,
      querySelectorAll: () => [],
      body: {}
    })
    vi.stubGlobal(
      'MutationObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
      }
    )
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    })

    hMock = setupHarness()
    Object.assign(window, {
      location: { search: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setInterval: (cb: () => void, ms: number) => setInterval(cb, ms),
      clearInterval: (id: number) => clearInterval(id),
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
      clearTimeout: (id: number) => clearTimeout(id)
    })
    hMock.api.previewSetBounds = vi.fn()
    hMock.api.previewSetVisible = vi.fn()
    hMock.api.previewCapturePage = vi.fn(async () => 'data:image/png;base64,ZmFrZQ==')
    hMock.api.artifactsOpenView = vi.fn()
    hMock.api.artifactsCloseView = vi.fn(async () => undefined)
    hMock.api.onPreviewEvent = vi.fn(() => () => {})
    hMock.api.onArtifactBlockedRequest = vi.fn(() => () => {})
    ;(hMock.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    atHub.value = false
  })

  afterEach(() => {
    clearSpaceFade()
    shownSpaceId.value = null
    atHub.value = true
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('pins usePreviewRoot to each warm grid and avoids CDP screenshot storms on warm-space switches', async () => {
    const app = useAppStore()
    await app.openProject(A)
    await app.openProject(B)
    await app.openProject(A)
    // Start resting on space A (initial fade already settled).
    clearSpaceFade()

    const shownA = ref(true)
    const shownB = ref(false)
    const gridA: SpaceGrid = {
      spaceId: ID_A,
      shown: shownA,
      veiled: computed(() => !shownA.value),
      tearingDown: false
    }
    const gridB: SpaceGrid = {
      spaceId: ID_B,
      shown: shownB,
      veiled: computed(() => !shownB.value),
      tearingDown: false
    }

    const rootA = ref<string | null>(null)
    const rootB = ref<string | null>(null)

    const makeHost = (
      grid: SpaceGrid,
      sessionId: string,
      outRoot: typeof rootA
    ): ReturnType<typeof defineComponent> => {
      const Child = defineComponent({
        setup() {
          const { previewRoot } = usePreviewRoot()
          outRoot.value = previewRoot.value
          const session = computed(() =>
            previewRoot.value ? makeSession(sessionId, previewRoot.value) : null
          )
          useNativeViewOverlay({
            session,
            areaRef: ref(fakeAreaEl()),
            panelVisible: ref(true)
          })
          return () => {
            outRoot.value = previewRoot.value
            return h('div')
          }
        }
      })
      return defineComponent({
        setup() {
          provide(SPACE_GRID, grid)
          return () => h(Child)
        }
      })
    }

    const containerA = mkNode('rootA')
    const containerB = mkNode('rootB')
    renderFake(h(makeHost(gridA, 'sess-a', rootA)), containerA)
    renderFake(h(makeHost(gridB, 'sess-b', rootB)), containerB)
    await nextTick()

    // Each warm panel is pinned to its own space's root.
    expect(rootA.value).toBe(A.path)
    expect(rootB.value).toBe(B.path)

    // Rapidly bounce A -> B -> A -> B (3 hops ending on B).
    ;(hMock.api.previewSetVisible as Mock).mockClear()
    ;(hMock.api.previewCapturePage as Mock).mockClear()

    for (let i = 0; i < 3; i++) {
      const toB = i % 2 === 0
      await app.showSpace(toB ? ID_B : ID_A)
      shownA.value = !toB
      shownB.value = toB
      await nextTick()
      // Roots must NEVER cross-bind during switches!
      expect(rootA.value).toBe(A.path)
      expect(rootB.value).toBe(B.path)
    }

    // Warm space switches must NOT fire CDP capturePage storms on hidden grids.
    expect(hMock.api.previewCapturePage).not.toHaveBeenCalled()

    // While the 120ms warm-switch fade runs, the incoming native view stays
    // hidden so it never flashes over the fading grid.
    expect(spaceFading.value).toBe(true)
    const callsDuringFade = (hMock.api.previewSetVisible as Mock).mock.calls as Array<
      [string, boolean]
    >
    const lastFor = (calls: Array<[string, boolean]>, id: string): boolean | undefined =>
      [...calls].reverse().find(([sid]) => sid === id)?.[1]
    expect(callsDuringFade.some(([sid, vis]) => sid === 'sess-b' && vis)).toBe(false)

    // Once the fade finishes, A stays hidden and B reveals cleanly.
    await new Promise((resolve) => setTimeout(resolve, SPACE_FADE_MS + 25))
    await nextTick()
    expect(spaceFading.value).toBe(false)
    expect(hMock.api.previewCapturePage).not.toHaveBeenCalled()

    const calls = (hMock.api.previewSetVisible as Mock).mock.calls as Array<[string, boolean]>
    expect(lastFor(calls, 'sess-a')).toBe(false)
    expect(lastFor(calls, 'sess-b')).toBe(true)

    renderFake(null, containerA)
    renderFake(null, containerB)
  })

  it('reveals the incoming native view immediately on a warm switch under prefers-reduced-motion', async () => {
    ;(window as unknown as Record<string, unknown>).matchMedia = () => ({ matches: true })

    const app = useAppStore()
    await app.openProject(A)
    await app.openProject(B)
    await app.openProject(A)
    // Start resting on space A (initial fade already settled).
    clearSpaceFade()

    const shownA = ref(true)
    const shownB = ref(false)
    const gridA: SpaceGrid = {
      spaceId: ID_A,
      shown: shownA,
      veiled: computed(() => !shownA.value),
      tearingDown: false
    }
    const gridB: SpaceGrid = {
      spaceId: ID_B,
      shown: shownB,
      veiled: computed(() => !shownB.value),
      tearingDown: false
    }

    const makeHost = (grid: SpaceGrid, sessionId: string): ReturnType<typeof defineComponent> => {
      const Child = defineComponent({
        setup() {
          const { previewRoot } = usePreviewRoot()
          const session = computed(() =>
            previewRoot.value ? makeSession(sessionId, previewRoot.value) : null
          )
          useNativeViewOverlay({
            session,
            areaRef: ref(fakeAreaEl()),
            panelVisible: ref(true)
          })
          return () => h('div')
        }
      })
      return defineComponent({
        setup() {
          provide(SPACE_GRID, grid)
          return () => h(Child)
        }
      })
    }

    const containerA = mkNode('rootA')
    const containerB = mkNode('rootB')
    renderFake(h(makeHost(gridA, 'sess-a')), containerA)
    renderFake(h(makeHost(gridB, 'sess-b')), containerB)
    await nextTick()

    ;(hMock.api.previewSetVisible as Mock).mockClear()
    ;(hMock.api.previewCapturePage as Mock).mockClear()

    await app.showSpace(ID_B)
    shownA.value = false
    shownB.value = true
    await nextTick()

    expect(spaceFading.value).toBe(false)
    expect(hMock.api.previewCapturePage).not.toHaveBeenCalled()
    const calls = (hMock.api.previewSetVisible as Mock).mock.calls as Array<[string, boolean]>
    const lastFor = (id: string): boolean | undefined =>
      [...calls].reverse().find(([sid]) => sid === id)?.[1]
    expect(lastFor('sess-a')).toBe(false)
    expect(lastFor('sess-b')).toBe(true)

    renderFake(null, containerA)
    renderFake(null, containerB)
  })

  it('useArtifactView cancels stale mounts on unmount and defers dead-view recovery while veiled', async () => {
    let resolveOpen!: (s: PreviewSession) => void
    ;(hMock.api.artifactsOpenView as Mock).mockImplementation(
      () => new Promise<PreviewSession>((r) => (resolveOpen = r))
    )

    const shown = ref(true)
    const grid: SpaceGrid = {
      spaceId: ID_A as SpaceId,
      shown,
      veiled: computed(() => !shown.value),
      tearingDown: false
    }

    let ctrl!: ReturnType<typeof useArtifactView>
    const Child = defineComponent({
      setup() {
        ctrl = useArtifactView({
          artifactId: ref('01aaaaaaaaaaaaaaaaaaaaaaaa-arta'),
          version: ref(1),
          areaRef: ref(fakeAreaEl()),
          panelVisible: ref(true)
        })
        return () => h('div')
      }
    })
    const Host = defineComponent({
      setup() {
        provide(SPACE_GRID, grid)
        return () => h(Child)
      }
    })

    const container = mkNode('art')
    renderFake(h(Host), container)
    await nextTick()
    expect(ctrl.mounting.value).toBe(true)

    // Unmount while artifactsOpenView is still in flight.
    renderFake(null, container)
    await nextTick()

    // Late resolution must close the orphaned view instead of binding it.
    ;(hMock.api.artifactsCloseView as Mock).mockClear()
    resolveOpen(makeSession('sess-art-1', A.path, 'ready'))
    await nextTick()
    await Promise.resolve()

    expect(ctrl.session.value).toBeNull()
    expect(hMock.api.artifactsCloseView).toHaveBeenCalledWith('01aaaaaaaaaaaaaaaaaaaaaaaa-arta')
  })

  it('hides the native view synchronously when suspendView flips true before capture resolves', async () => {
    const shown = ref(true)
    const suspendView = ref(false)
    const areaEl = fakeAreaEl()
    let resolveCapture!: (uri: string | null) => void
    ;(hMock.api.previewCapturePage as Mock).mockImplementation(
      () => new Promise<string | null>((r) => (resolveCapture = r))
    )
    const grid: SpaceGrid = {
      spaceId: ID_A as SpaceId,
      shown,
      veiled: computed(() => !shown.value),
      tearingDown: false
    }
    let overlay!: ReturnType<typeof useNativeViewOverlay>
    const Child = defineComponent({
      setup() {
        overlay = useNativeViewOverlay({
          session: ref(makeSession('sess-suspend', A.path, 'ready')),
          areaRef: ref(areaEl),
          panelVisible: ref(true),
          suspendView
        })
        return () => h('div')
      }
    })
    const Host = defineComponent({
      setup() {
        provide(SPACE_GRID, grid)
        return () => h(Child)
      }
    })

    const container = mkNode('suspend')
    renderFake(h(Host), container)
    await nextTick()
    overlay.forceSync()
    expect(hMock.api.previewSetVisible).toHaveBeenCalledWith('sess-suspend', true)

    ;(hMock.api.previewSetVisible as Mock).mockClear()
    ;(hMock.api.previewSetBounds as Mock).mockClear()
    const syncSpy = vi.fn(() => true)
    ;(hMock.api as Record<string, unknown>).previewSetVisibleSync = syncSpy

    // Synchronous hide on pointerdown — before async previewCapturePage resolves.
    suspendView.value = true
    expect(syncSpy).toHaveBeenCalledWith('sess-suspend', false)
    await nextTick()

    // Resolving the capture after release must not wedge the view hidden.
    areaEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 600, bottom: 320, width: 600, height: 320 }) as DOMRect
    suspendView.value = false
    resolveCapture?.('data:image/png;base64,frame')
    await nextTick()
    await Promise.resolve()

    expect(hMock.api.previewSetBounds).toHaveBeenCalledWith('sess-suspend', {
      x: 0,
      y: 0,
      width: 600,
      height: 320
    })
    expect(hMock.api.previewSetVisible).toHaveBeenLastCalledWith('sess-suspend', true)
  })
})
