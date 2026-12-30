import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isProxy, reactive } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import type { KanbanCard } from '@shared/kanban'
import { buildKanbanContextCard } from '../../utils/kanbanContextCard'
import { useContextCardsStore } from '../contextCards'
import { setupHarness } from './_harness'

const notifyErrorMock = vi.fn()

vi.mock('../../utils/notifyError', () => ({
  notifyError: (...args: unknown[]) => notifyErrorMock(...args)
}))

function setWindowSearch(search: string): void {
  const win = globalThis.window as unknown as { location?: { search: string } }
  win.location = { search }
}

function makeCard(
  id: string,
  type: ContextCard['type'] = 'file',
  panelId = 'explorer'
): ContextCard {
  return {
    id,
    type,
    title: id,
    summary: `${type} summary`,
    content: `${id} content`,
    source: { panelId, metadata: { path: `/tmp/${id}` } },
    pinned: true,
    createdAt: 1000
  }
}

describe('contextCards — popout pin forwarding (WS53-1)', () => {
  let store: ReturnType<typeof useContextCardsStore>

  beforeEach(() => {
    notifyErrorMock.mockReset()
    setWindowSearch('')
    setupHarness()
    store = useContextCardsStore()
  })

  afterEach(() => {
    setWindowSearch('')
  })

  it('forwards kanban card pins from a popped-out kanban panel and strips Vue proxies', () => {
    setWindowSearch('?popout=kanban')
    const reactiveKanbanCard = reactive<KanbanCard>({
      taskId: 'task-1',
      title: 'Fix popout pin',
      status: 'in-progress',
      priority: 'high',
      labels: ['bug', 'popout'],
      workstreamId: 'WS53-1',
      body: 'Details here',
      created: '2026-12-08T00:00:00.000Z',
      updated: '2026-12-08T00:00:00.000Z',
      order: 0,
      extra: {}
    })

    const card = buildKanbanContextCard(reactiveKanbanCard, 'In Progress')
    expect(isProxy(card.source.metadata.labels)).toBe(true)

    store.add(card)

    const dispatchMock = vi.mocked(window.api.popoutDispatch)
    expect(store.cards).toHaveLength(0)
    expect(dispatchMock).toHaveBeenCalledTimes(1)
    const [payload] = dispatchMock.mock.calls[0]
    expect(payload.kind).toBe('pin-context-card')
    if (payload.kind === 'pin-context-card') {
      expect(payload.card.id).toBe('kanban-task-1')
      expect(payload.card.title).toBe('Fix popout pin')
      expect(payload.card.source.metadata.labels).toEqual(['bug', 'popout'])
      expect(isProxy(payload.card.source.metadata.labels)).toBe(false)
      // Must survive Electron structured clone without throwing DataCloneError.
      expect(() => structuredClone(payload)).not.toThrow()
    }
  })

  it.each([
    { panel: 'explorer', type: 'file' as const, id: 'src/app.ts' },
    { panel: 'history', type: 'git-diff' as const, id: 'commit-abc1234' },
    { panel: 'git', type: 'git-diff' as const, id: 'diff-main.ts' },
    { panel: 'prose', type: 'file' as const, id: 'wiki-spec.md' }
  ])(
    'forwards $type pins from a popped-out $panel panel without mutating local store',
    ({ panel, type, id }) => {
      setWindowSearch(`?popout=${panel}`)
      const card = makeCard(id, type, panel)

      store.add(card)

      expect(store.cards).toHaveLength(0)
      expect(window.api.popoutDispatch).toHaveBeenCalledWith({
        kind: 'pin-context-card',
        card
      })
    }
  )

  it('forwards patchMetadata from a popped-out preview panel', () => {
    setWindowSearch('?popout=preview')
    const reactivePatch = reactive({ screenshotPath: '/tmp/shot.png' })

    store.patchMetadata('el-1', reactivePatch)

    const dispatchMock = vi.mocked(window.api.popoutDispatch)
    expect(dispatchMock).toHaveBeenCalledTimes(1)
    const [payload] = dispatchMock.mock.calls[0]
    expect(payload).toEqual({
      kind: 'patch-context-card-metadata',
      id: 'el-1',
      metadata: { screenshotPath: '/tmp/shot.png' }
    })
    if (payload.kind === 'patch-context-card-metadata') {
      expect(isProxy(payload.metadata)).toBe(false)
    }
  })

  it('leaves out the fields that a pinned card does not have', () => {
    setWindowSearch('?popout=kanban')
    const card = makeCard('c1')
    card.source.metadata.workstreamId = undefined
    store.add(card)
    const [payload] = vi.mocked(window.api.popoutDispatch).mock.calls[0]
    expect(payload.kind === 'pin-context-card' && payload.card.source.metadata).toStrictEqual({
      path: '/tmp/c1'
    })
  })

  it.each(['chat', 'chat-2'])(
    'mutates the local store in a popped-out chat window (?popout=%s)',
    (panelId) => {
      setWindowSearch(`?popout=${panelId}`)
      const card = makeCard('local-pin', 'file', 'chat')

      store.add(card)
      store.patchMetadata('local-pin', { extra: true })

      expect(window.api.popoutDispatch).not.toHaveBeenCalled()
      expect(store.cards).toHaveLength(1)
      expect(store.cards[0].source.metadata.extra).toBe(true)
    }
  )

  it('mutates the local store in the main window without calling popoutDispatch', () => {
    setWindowSearch('')
    const card = makeCard('main-pin', 'file', 'explorer')

    store.add(card)
    store.patchMetadata('main-pin', { note: 'ok' })

    expect(window.api.popoutDispatch).not.toHaveBeenCalled()
    expect(store.cards).toHaveLength(1)
    expect(store.cards[0].source.metadata.note).toBe('ok')
  })

  it('reports an error via notifyError if popoutDispatch rejects', async () => {
    setWindowSearch('?popout=kanban')
    const err = new Error('IPC channel closed')
    vi.mocked(window.api.popoutDispatch).mockRejectedValueOnce(err)

    store.add(makeCard('fail-pin', 'kanban-card', 'kanban'))
    await Promise.resolve()

    expect(notifyErrorMock).toHaveBeenCalledWith({
      title: "Couldn't pin to chat",
      error: err
    })
  })
})
