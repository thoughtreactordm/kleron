import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import {
  DEFAULT_KANBAN_CARD_PROPERTIES,
  DEFAULT_WORKSTREAM_CONFIG,
  KANBAN_CARD_MIME,
  type KanbanBoardGroupBy,
  type KanbanCard,
  type KanbanCardProperties,
  type KanbanColumn,
  type Workstream
} from '@shared/kanban'
import KanbanBoard from '@renderer/components/panels/kanban/KanbanBoard.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// Keyboard-operable board tests: slim collapsed rails (persisted and drop targets), top quick-add,
// hover-reveal draggable in-column workstream groups, configurable cards (priority without
// labels), and the floating multi-select Bulk Bar.

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'doing', title: 'In Progress', order: 1 }
]

const WORKSTREAMS: Workstream[] = [
  { tag: 'WS1', name: 'Alpha', color: 'blue', order: 0, cardCounter: 3 },
  { tag: 'WS2', name: 'Beta', color: 'emerald', order: 1, cardCounter: 1 }
]

function card(
  taskId: string,
  status: string,
  order: number,
  extra?: Partial<KanbanCard>
): KanbanCard {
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
    extra: {},
    ...extra
  }
}

function makeDataTransfer(): DataTransfer {
  const store = new Map<string, string>()
  return {
    dropEffect: 'move',
    effectAllowed: 'copyMove',
    get types() {
      return [...store.keys()]
    },
    setData(type: string, data: string) {
      store.set(type, data)
    },
    getData(type: string) {
      return store.get(type) ?? ''
    },
    setDragImage: vi.fn()
  } as unknown as DataTransfer
}

describe('KanbanBoard', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    api = stubWindowApi({
      kanbanMoveCard: vi.fn(async (taskId: string, status: string, order?: number) => ({
        ...card(taskId, status, order ?? 0)
      })),
      kanbanUpdateCard: vi.fn(async (taskId: string, patch: Partial<KanbanCard>) => ({
        ...card(taskId, patch.status ?? 'todo', patch.order ?? 0, patch)
      }))
    })
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountBoard(opts?: {
    cards?: KanbanCard[]
    cardProperties?: KanbanCardProperties
    boardGroupBy?: KanbanBoardGroupBy
    workstreamsEnabled?: boolean
  }): Promise<{
    kanban: ReturnType<typeof useKanbanStore>
    settings: ReturnType<typeof useSettingsStore>
  }> {
    const cards = opts?.cards ?? [card('a', 'todo', 0), card('b', 'todo', 1), card('c', 'doing', 0)]
    const mounted = mountInApp(KanbanBoard, {
      props: {
        columns: COLUMNS,
        cards,
        cardProperties: opts?.cardProperties ?? { ...DEFAULT_KANBAN_CARD_PROPERTIES },
        boardGroupBy: opts?.boardGroupBy ?? 'none'
      }
    })
    wrapper = mounted.wrapper
    const kanban = useKanbanStore()
    const settings = useSettingsStore()
    if (opts?.workstreamsEnabled) {
      settings.set('workstreams.enabled', true)
      kanban.workstreamSnapshot = {
        version: 1,
        workstreams: WORKSTREAMS,
        config: { ...DEFAULT_WORKSTREAM_CONFIG },
        projectOverrideActive: false
      }
    }
    kanban.snapshot = {
      board: { version: 1, columns: COLUMNS },
      cards,
      checks: { status: 'missing' }
    }
    await settle()
    return { kanban, settings }
  }

  const cardEl = (id: string): HTMLElement =>
    document.querySelector<HTMLElement>(`[data-kanban-card="${id}"]`)!

  it('renders every column and card, with a polite status region', async () => {
    await mountBoard()
    expect(document.querySelectorAll('[data-column-id]')).toHaveLength(2)
    for (const id of ['a', 'b', 'c']) expect(cardEl(id)).not.toBeNull()
    expect(document.querySelector('[role="status"]')).not.toBeNull()
  })

  it('makes cards focusable and walks them with the arrow keys', async () => {
    await mountBoard()
    const a = cardEl('a')
    expect(a.tabIndex).toBe(0)
    a.focus()
    press('ArrowDown')
    expect(document.activeElement).toBe(cardEl('b'))
    press('ArrowRight')
    expect(document.activeElement).toBe(cardEl('c'))
    press('ArrowLeft')
    expect(document.activeElement?.getAttribute('data-kanban-card')).toMatch(/^[ab]$/)
  })

  it('opens the focused card on Enter', async () => {
    await mountBoard()
    cardEl('b').focus()
    press('Enter')
    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('edit')?.[0]?.[0]).toMatchObject({ taskId: 'b' })
  })

  it('selects the focused card on Space and clears on Escape', async () => {
    const { kanban } = await mountBoard()
    cardEl('a').focus()
    press(' ')
    expect([...kanban.selectedCardIds]).toEqual(['a'])
    press('Escape')
    expect(kanban.selectedCardIds.size).toBe(0)
  })

  it('moves the focused card a column with Alt+ArrowRight and announces it', async () => {
    const { kanban } = await mountBoard()
    cardEl('a').focus()
    press('ArrowRight', { altKey: true })
    await settle()
    expect(api.kanbanMoveCard).toHaveBeenCalledWith('a', 'doing', undefined)
    expect(kanban.cardByTaskId('a')?.status).toBe('doing')
    await settle()
    expect(document.querySelector('[role="status"]')?.textContent).toMatch(/In Progress/)
  })

  it('collapses a column to a persisted slim vertical rail that accepts card drops', async () => {
    const { kanban, settings } = await mountBoard()
    const doingCol = document.querySelector<HTMLElement>('[data-column-id="doing"]')!
    const menuBtn = doingCol.querySelector<HTMLButtonElement>('[data-column-menu-btn]')!
    menuBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    menuBtn.click()
    await settle()
    const collapseItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Collapse column')
    )
    expect(collapseItem).toBeDefined()
    collapseItem!.click()
    await settle()

    expect(settings.get('kanban.collapsedColumns')).toContain('doing')
    const rail = document.querySelector<HTMLElement>(
      '[data-column-id="doing"][data-column-collapsed="true"]'
    )
    expect(rail).not.toBeNull()

    // Drag card 'a' and drop onto the collapsed rail
    const dt = makeDataTransfer()
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart, 'dataTransfer', { value: dt })
    cardEl('a').dispatchEvent(dragStart)

    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: dt })
    rail!.dispatchEvent(drop)
    await settle()

    expect(api.kanbanMoveCard).toHaveBeenCalledWith('a', 'doing', undefined)
    expect(kanban.cardByTaskId('a')?.status).toBe('doing')

    // Expand back
    rail!.querySelector<HTMLButtonElement>('[data-column-expand-btn]')!.click()
    await settle()
    expect(settings.get('kanban.collapsedColumns')).not.toContain('doing')
    expect(
      document.querySelector('[data-column-id="doing"][data-column-collapsed="false"]')
    ).not.toBeNull()
  })

  it('opens top inline quick-add without losing typed input on blur', async () => {
    await mountBoard()
    const todoCol = document.querySelector<HTMLElement>('[data-column-id="todo"]')!
    todoCol.querySelector<HTMLButtonElement>('[data-column-add-btn]')!.click()
    await settle()

    const quickAdd = todoCol.querySelector<HTMLElement>('[data-column-quick-add]')
    expect(quickAdd).not.toBeNull()
    const input = quickAdd!.querySelector<HTMLInputElement>('input')!
    input.value = 'Draft card title'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    // Blur with non-empty text keeps the input mounted and preserves the value
    input.dispatchEvent(new FocusEvent('blur', { bubbles: true }))
    await settle()
    expect(todoCol.querySelector('[data-column-quick-add]')).not.toBeNull()
    expect(todoCol.querySelector<HTMLInputElement>('[data-column-quick-add] input')!.value).toBe(
      'Draft card title'
    )

    // Enter confirms and emits create
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('create')?.[0]).toEqual(['todo', 'Draft card title', undefined])
  })

  it('quick-add assigns the active scoped workstream and shows the target workstream indicator', async () => {
    const { kanban } = await mountBoard({ workstreamsEnabled: true })
    const todoCol = document.querySelector<HTMLElement>('[data-column-id="todo"]')!

    // 1. All Work with forceAssignment off -> Unassigned, no target indicator
    todoCol.querySelector<HTMLButtonElement>('[data-column-add-btn]')!.click()
    await settle()
    expect(todoCol.querySelector('[data-column-quick-add-workstream]')).toBeNull()

    // 2. Scoped to WS2 -> shows WS2 indicator and assigns WS2 even with forceAssignment off
    kanban.setActiveScope('WS2')
    await settle()
    expect(todoCol.querySelector('[data-column-quick-add-workstream]')?.textContent).toContain(
      'WS2'
    )
    const input = todoCol.querySelector<HTMLInputElement>('[data-column-quick-add] input')!
    input.value = 'Scoped task'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()

    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('create')?.[0]).toEqual(['todo', 'Scoped task', 'WS2'])

    // 3. Back in All Work with forceAssignment on -> shows lastUsedWorkstream (else first)
    kanban.setActiveScope('all')
    kanban.workstreamSnapshot = {
      ...kanban.workstreamSnapshot!,
      config: { ...DEFAULT_WORKSTREAM_CONFIG, forceAssignment: true }
    }
    kanban.setLastUsedWorkstream('WS1')
    todoCol.querySelector<HTMLButtonElement>('[data-column-add-btn]')!.click()
    await settle()
    expect(todoCol.querySelector('[data-column-quick-add-workstream]')?.textContent).toContain(
      'WS1'
    )
  })

  it('renders priority independently on unlabeled cards and responds to cardProperties', async () => {
    const cardProps = reactive<KanbanCardProperties>({
      ...DEFAULT_KANBAN_CARD_PROPERTIES,
      priority: true
    })
    await mountBoard({
      cards: [card('a', 'todo', 0, { priority: 'high', labels: [] })],
      cardProperties: cardProps
    })
    expect(cardEl('a').querySelector('[data-card-priority]')).not.toBeNull()

    cardProps.priority = false
    await settle()
    expect(cardEl('a').querySelector('[data-card-priority]')).toBeNull()
  })

  it('groups cards by workstream with hover-reveal, per-column collapse, select-group, and group drag', async () => {
    const cards = [
      card('a', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' }),
      card('b', 'todo', 1, { workstream: 'WS1', workstreamId: 'WS1-2' }),
      card('c', 'todo', 2, { workstream: 'WS2', workstreamId: 'WS2-1' }),
      card('d', 'doing', 0, { workstream: 'WS1', workstreamId: 'WS1-3' })
    ]
    const { kanban } = await mountBoard({
      cards,
      boardGroupBy: 'workstream',
      workstreamsEnabled: true
    })

    const todoCol = document.querySelector<HTMLElement>('[data-column-id="todo"]')!
    const ws1Group = todoCol.querySelector<HTMLElement>('[data-workstream-group="WS1"]')!
    const ws1Header = todoCol.querySelector<HTMLElement>('[data-workstream-group-header="WS1"]')!
    expect(ws1Group).not.toBeNull()
    expect(ws1Group.dataset.groupRevealed).toBe('false')

    // Hover reveals container
    ws1Header.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }))
    await settle()
    expect(ws1Group.dataset.groupRevealed).toBe('true')
    ws1Header.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }))
    await settle()
    expect(ws1Group.dataset.groupRevealed).toBe('false')

    // Group ⋯ menu selects all visible cards in that workstream within the column
    const groupMenuBtn = todoCol.querySelector<HTMLButtonElement>('[data-group-menu-btn="WS1"]')!
    expect(groupMenuBtn).not.toBeNull()
    groupMenuBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    groupMenuBtn.click()
    await settle()
    const selectAllItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes('Select all')
    )
    expect(selectAllItem).toBeDefined()
    selectAllItem!.click()
    await settle()
    expect([...kanban.selectedCardIds].sort()).toEqual(['a', 'b'])
    // Active selection surfaces the quick Clear selection button on the header
    expect(todoCol.querySelector('[data-select-group="WS1"]')).not.toBeNull()

    // Dragging group header onto doing moves every visible card in the group together
    const dt = makeDataTransfer()
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart, 'dataTransfer', { value: dt })
    ws1Header.dispatchEvent(dragStart)
    expect(dt.getData(KANBAN_CARD_MIME)).toContain('"taskIds":["a","b"]')

    const doingCol = document.querySelector<HTMLElement>('[data-column-id="doing"]')!
    const doingDropZone = doingCol.querySelector<HTMLElement>('.flex.flex-col.min-h-0.flex-1')!
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: dt })
    doingDropZone.dispatchEvent(drop)
    await settle()

    expect(api.kanbanMoveCard).toHaveBeenCalledWith('a', 'doing', undefined)
    expect(api.kanbanMoveCard).toHaveBeenCalledWith('b', 'doing', undefined)
  })

  it('drops a card between two others even when it is newer than both', async () => {
    const { kanban } = await mountBoard({
      cards: [
        card('a', 'todo', 0),
        card('b', 'todo', 1),
        card('c', 'doing', 0, { created: '2027-01-01T00:00:00.000Z' })
      ]
    })
    const place = (id: string, top: number): void => {
      cardEl(id).getBoundingClientRect = () => ({ top, height: 20 }) as DOMRect
    }
    place('a', 0)
    place('b', 20)

    const dt = makeDataTransfer()
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart, 'dataTransfer', { value: dt })
    cardEl('c').dispatchEvent(dragStart)
    const drop = new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 15 })
    Object.defineProperty(drop, 'dataTransfer', { value: dt })
    cardEl('b').dispatchEvent(drop)
    await settle()

    expect(kanban.cardsByColumn.todo.map((c) => [c.taskId, c.order])).toEqual([
      ['a', 0],
      ['c', 1],
      ['b', 2]
    ])
  })

  it('assigns an unassigned card when dropped onto a workstream group, without stealing assigned cards', async () => {
    const cards = [
      card('a', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' }),
      card('u', 'todo', 1),
      card('b', 'doing', 0, { workstream: 'WS2', workstreamId: 'WS2-1' })
    ]
    const { kanban } = await mountBoard({
      cards,
      boardGroupBy: 'workstream',
      workstreamsEnabled: true
    })
    // Keep snapshot intact when updateCard triggers a background refresh()
    api.kanbanGetBoard = vi.fn(async () => kanban.snapshot)
    ;(window.api as unknown as Record<string, unknown>).kanbanGetBoard = api.kanbanGetBoard

    // 1. Drag unassigned card 'u' onto WS1 group in the same column
    const dt1 = makeDataTransfer()
    const start1 = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(start1, 'dataTransfer', { value: dt1 })
    cardEl('u').dispatchEvent(start1)

    const ws1Group = document.querySelector<HTMLElement>(
      '[data-column-id="todo"] [data-workstream-group="WS1"]'
    )!
    const over1 = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(over1, 'dataTransfer', { value: dt1 })
    ws1Group.dispatchEvent(over1)
    await settle()
    expect(ws1Group.dataset.assignDropOver).toBe('true')

    const drop1 = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop1, 'dataTransfer', { value: dt1 })
    ws1Group.dispatchEvent(drop1)
    await settle()

    expect(api.kanbanUpdateCard).toHaveBeenCalledWith('u', {
      workstream: 'WS1',
      status: 'todo',
      order: expect.any(Number)
    })

    // 2. Drag already-assigned card 'a' (WS1) onto WS2 group in 'doing' -> moves status only
    const dt2 = makeDataTransfer()
    const start2 = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(start2, 'dataTransfer', { value: dt2 })
    cardEl('a').dispatchEvent(start2)

    const ws2Group = document.querySelector<HTMLElement>(
      '[data-column-id="doing"] [data-workstream-group="WS2"]'
    )!
    const drop2 = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop2, 'dataTransfer', { value: dt2 })
    ws2Group.dispatchEvent(drop2)
    await settle()

    expect(api.kanbanMoveCard).toHaveBeenCalledWith('a', 'doing', undefined)
    expect(api.kanbanUpdateCard).not.toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ workstream: 'WS2' })
    )
  })

  it('auto-hides workstream groups when scoped to a single workstream', async () => {
    const cards = [card('a', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' })]
    const { kanban } = await mountBoard({
      cards,
      boardGroupBy: 'workstream',
      workstreamsEnabled: true
    })
    expect(document.querySelector('[data-workstream-group="WS1"]')).not.toBeNull()

    kanban.setActiveScope('WS1')
    await settle()
    expect(document.querySelector('[data-workstream-group="WS1"]')).toBeNull()
  })

  it('shows floating bulk bar when 2+ visible cards are selected', async () => {
    const { kanban } = await mountBoard()
    expect(document.querySelector('[data-kanban-bulk-bar]')).toBeNull()

    kanban.selectCard('a', 'replace')
    await settle()
    expect(document.querySelector('[data-kanban-bulk-bar]')).toBeNull()

    kanban.selectCard('b', 'toggle')
    await settle()
    const bar = document.querySelector<HTMLElement>('[data-kanban-bulk-bar]')
    expect(bar).not.toBeNull()
    expect(bar!.textContent).toContain('2 selected')

    bar!.querySelector<HTMLButtonElement>('[data-bulk-delete]')!.click()
    await settle()
    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('delete-selected')).toHaveLength(1)

    bar!.querySelector<HTMLButtonElement>('[data-bulk-clear]')!.click()
    await settle()
    expect(kanban.selectedCardIds.size).toBe(0)
    expect(document.querySelector('[data-kanban-bulk-bar]')).toBeNull()
  })

  it('selects and opens a card when clicking non-interactive signals/live areas without leaking interactive buttons', async () => {
    const blockedCard = card('a', 'todo', 0, {
      blocked: true,
      blockedReason: 'Waiting on review',
      prUrl: 'https://github.com/example/repo/pull/42'
    })
    const { kanban } = await mountBoard({
      cards: [blockedCard],
      cardProperties: { ...DEFAULT_KANBAN_CARD_PROPERTIES, signals: true, pr: true }
    })

    const el = cardEl('a')
    const signalsRow = el.querySelector<HTMLElement>('[data-card-signals]')
    expect(signalsRow).not.toBeNull()

    // Clicking the signals row container whitespace or non-interactive Blocked badge selects the card.
    signalsRow!.click()
    await settle()
    expect([...kanban.selectedCardIds]).toEqual(['a'])

    kanban.clearSelection()
    await settle()

    const blockedBadge = signalsRow!.querySelector<HTMLElement>('[data-slot="base"]')
    expect(blockedBadge).not.toBeNull()
    blockedBadge!.click()
    await settle()
    expect([...kanban.selectedCardIds]).toEqual(['a'])

    // Double-clicking a non-interactive signal badge opens the card inspector.
    blockedBadge!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await settle()
    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('edit')?.[0]?.[0]).toMatchObject({ taskId: 'a' })

    // Interactive PR link still stops click/dblclick from toggling selection or opening the card.
    kanban.clearSelection()
    await settle()
    const prBtn = el.querySelector<HTMLElement>('[data-card-pr]')
    expect(prBtn).not.toBeNull()
    prBtn!.click()
    prBtn!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await settle()
    expect(kanban.selectedCardIds.size).toBe(0)
    expect(inner.emitted('edit')).toHaveLength(1)
  })

  it('does not tear down LazyTooltip targets during pointerdown/focusin before click or dragstart', async () => {
    const { kanban } = await mountBoard({
      cards: [card('a', 'todo', 0, { priority: 'high', workstream: 'WS1', workstreamId: 'WS1-1' })],
      cardProperties: { ...DEFAULT_KANBAN_CARD_PROPERTIES, priority: true, workstream: true },
      workstreamsEnabled: true
    })

    const el = cardEl('a')
    const priorityTarget = el.querySelector<HTMLElement>('[data-card-priority]')!
    expect(priorityTarget).not.toBeNull()

    // Simulate a press landing on an unarmed card (e.g. scrolled under cursor):
    // pointerdown + focusin must not swap the LazyTooltip DOM node mid-gesture.
    priorityTarget.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    el.focus()
    await settle()
    expect(priorityTarget.isConnected).toBe(true)

    // Dragstart from the same gesture still fires cleanly.
    const dt = makeDataTransfer()
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart, 'dataTransfer', { value: dt })
    el.dispatchEvent(dragStart)
    expect(dt.getData(KANBAN_CARD_MIME)).toContain('"taskId":"a"')
    el.dispatchEvent(new Event('dragend', { bubbles: true }))

    // Click also selects the card cleanly.
    kanban.clearSelection()
    priorityTarget.click()
    await settle()
    expect([...kanban.selectedCardIds]).toEqual(['a'])
  })
})
