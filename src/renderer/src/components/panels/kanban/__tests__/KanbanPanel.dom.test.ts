import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import type { KanbanBoardSnapshot, KanbanCard, KanbanColumn } from '@shared/kanban'
import KanbanPanel from '@renderer/components/panels/kanban/KanbanPanel.vue'
import type { PanelVisibilityApi } from '@renderer/composables/usePanelFirstShown'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'in-progress', title: 'In Progress', order: 1 }
]

function makeCard(taskId: string, status: string, order: number): KanbanCard {
  return {
    taskId,
    title: `Card ${taskId}`,
    status,
    priority: 'medium',
    labels: [],
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-01T00:00:00.000Z',
    order,
    body: '',
    extra: {}
  }
}

const SNAPSHOT: KanbanBoardSnapshot = {
  board: { version: 1, columns: COLUMNS },
  cards: [makeCard('c1', 'todo', 0), makeCard('c2', 'in-progress', 0)],
  checks: { status: 'ok', checks: [] }
}

function createFakeDockviewApi(initialVisible = true): {
  api: PanelVisibilityApi
  setVisible: (next: boolean) => void
} {
  let visible = initialVisible
  const listeners = new Set<(e: { isVisible: boolean }) => void>()
  const api: PanelVisibilityApi = {
    get isVisible() {
      return visible
    },
    onDidVisibilityChange: (listener) => {
      listeners.add(listener)
      return {
        dispose: () => {
          listeners.delete(listener)
        }
      }
    }
  }
  return {
    api,
    setVisible(next: boolean) {
      visible = next
      for (const l of [...listeners]) l({ isVisible: next })
    }
  }
}

describe('KanbanPanel first-visibility gating (WS25-22)', () => {
  let wrapper: VueWrapper | null = null
  let kanbanGetBoard: ReturnType<typeof vi.fn>

  beforeEach(() => {
    kanbanGetBoard = vi.fn(async () => SNAPSHOT)
    stubWindowApi({
      kanbanGetBoard,
      kanbanListWorkstreams: vi.fn(async () => ({
        config: { nextNumber: 1 },
        workstreams: []
      })),
      trackerListSnapshots: vi.fn(async () => []),
      gitStatus: vi.fn(async () => ({ ok: false, failure: { kind: 'no-active-repo' } })),
      proseGetConfig: vi.fn(async () => ({ ok: true, pins: [], favorites: [] })),
      onKanbanChanged: vi.fn(() => () => {}),
      onWorkstreamsChanged: vi.fn(() => () => {})
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('defers kanban.init() and KanbanBoard mount while hidden, then mounts once on first show and stays mounted on hide', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { name: 'kleron', path: '/tmp/kleron' } as typeof app.currentProject

    const fake = createFakeDockviewApi(true)
    ;({ wrapper } = mountInApp(KanbanPanel, {
      pinia,
      props: { params: { api: fake.api } }
    }))

    // Simulate Dockview fromJSON's synchronous updateParentGroup marking the
    // background tab hidden before microtasks run.
    fake.setVisible(false)
    await settle()

    expect(kanbanGetBoard).not.toHaveBeenCalled()
    expect(wrapper.findComponent({ name: 'KanbanBoard' }).exists()).toBe(false)

    // Even if another consumer (e.g. a chat widget) populated the store, the
    // hidden panel still does not mount KanbanBoard until shown.
    const kanban = useKanbanStore()
    kanban.snapshot = SNAPSHOT
    await settle()
    expect(wrapper.findComponent({ name: 'KanbanBoard' }).exists()).toBe(false)

    // Reset snapshot to verify first show triggers the initial board load.
    kanban.snapshot = null
    await settle()

    // First show: loads board once and mounts KanbanBoard.
    fake.setVisible(true)
    await settle()

    expect(kanbanGetBoard).toHaveBeenCalledTimes(1)
    const board = wrapper.findComponent({ name: 'KanbanBoard' })
    expect(board.exists()).toBe(true)
    const boardEl = board.element

    // Switching away and back keeps KanbanBoard mounted without re-fetching.
    fake.setVisible(false)
    await settle()
    expect(wrapper.findComponent({ name: 'KanbanBoard' }).exists()).toBe(true)

    fake.setVisible(true)
    await settle()
    expect(kanbanGetBoard).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent({ name: 'KanbanBoard' }).element).toBe(boardEl)
  })

  it('does not tear down shared kanban listeners when unmounted without ever being shown', async () => {
    const unsubBoard = vi.fn()
    const unsubWs = vi.fn()
    stubWindowApi({
      kanbanGetBoard,
      kanbanListWorkstreams: vi.fn(async () => ({
        config: { nextNumber: 1 },
        workstreams: []
      })),
      trackerListSnapshots: vi.fn(async () => []),
      gitStatus: vi.fn(async () => ({ ok: false, failure: { kind: 'no-active-repo' } })),
      proseGetConfig: vi.fn(async () => ({ ok: true, pins: [], favorites: [] })),
      onKanbanChanged: vi.fn(() => unsubBoard),
      onWorkstreamsChanged: vi.fn(() => unsubWs)
    })

    const pinia = createPinia()
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { name: 'kleron', path: '/tmp/kleron' } as typeof app.currentProject

    const fake = createFakeDockviewApi(true)
    ;({ wrapper } = mountInApp(KanbanPanel, {
      pinia,
      props: { params: { api: fake.api } }
    }))
    fake.setVisible(false)
    await settle()

    // Simulate another panel having initialized the store.
    const kanban = useKanbanStore()
    await kanban.init()

    wrapper.unmount()
    wrapper = null

    expect(unsubBoard).not.toHaveBeenCalled()
    expect(unsubWs).not.toHaveBeenCalled()
  })

  it('says so when the inspector cannot open a card file', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { name: 'kleron', path: '/tmp/kleron' } as typeof app.currentProject
    window.api.kanbanGetCardPath = vi.fn(async () => {
      throw new Error('card file is gone')
    })
    ;({ wrapper } = mountInApp(KanbanPanel, {
      pinia,
      props: { params: { api: createFakeDockviewApi(true).api } }
    }))
    await settle()
    useKanbanSidePanel().openCard('c1')
    await settle()

    const inspector = wrapper.findComponent({ name: 'KanbanCardInspector' })
    inspector.vm.$emit('open-file', SNAPSHOT.cards[0])
    await settle()

    expect(document.body.textContent).toContain('Could not open card file')
    useKanbanSidePanel().close()
  })
})
