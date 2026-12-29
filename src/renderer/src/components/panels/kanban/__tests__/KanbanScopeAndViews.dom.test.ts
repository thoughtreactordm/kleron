import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  DEFAULT_WORKSTREAM_CONFIG,
  TRIAGE_STATUS,
  type KanbanCard,
  type KanbanColumn,
  type Workstream
} from '@shared/kanban'
import KanbanScopeDeck from '@renderer/components/panels/kanban/KanbanScopeDeck.vue'
import KanbanActiveFilterStrip from '@renderer/components/panels/kanban/KanbanActiveFilterStrip.vue'
import KanbanTriageQueue from '@renderer/components/panels/kanban/KanbanTriageQueue.vue'
import KanbanWorkstreamsManager from '@renderer/components/panels/kanban/KanbanWorkstreamsManager.vue'
import KanbanWorkstreamContextStrip from '@renderer/components/panels/kanban/KanbanWorkstreamContextStrip.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'in-progress', title: 'In Progress', order: 1 },
  { id: 'done', title: 'Done', order: 2 }
]

const WORKSTREAMS: Workstream[] = [
  {
    tag: 'WS1',
    name: 'Auth Overhaul',
    color: 'blue',
    order: 0,
    cardCounter: 2,
    description: 'Upgrade auth tokens and session handling.',
    spec: 'spec-auth',
    integrationBranch: 'ws1/integration',
    ticketKey: 'PROJ-101',
    ticket: {
      provider: 'jira',
      key: 'PROJ-101',
      url: 'https://example.atlassian.net/browse/PROJ-101',
      hasDrift: true,
      lastFetchedAt: '2026-12-01T00:00:00.000Z'
    }
  },
  {
    tag: 'WS2',
    name: 'Billing',
    color: 'emerald',
    order: 1,
    cardCounter: 1
  }
]

function makeCard(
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

describe('WS51-3 Scope Deck, Filter Strip, Triage Queue & Workstreams Manager', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      trackerGetSnapshot: vi.fn(async () => null),
      trackerListSnapshots: vi.fn(async () => []),
      wikiGetIndex: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  function seedStore(cards: KanbanCard[]): {
    kanban: ReturnType<typeof useKanbanStore>
    settings: ReturnType<typeof useSettingsStore>
  } {
    const kanban = useKanbanStore()
    const settings = useSettingsStore()
    settings.set('workstreams.enabled', true)
    settings.set('trackers.enabled', true)
    kanban.workstreamSnapshot = {
      version: 1,
      workstreams: WORKSTREAMS,
      config: { ...DEFAULT_WORKSTREAM_CONFIG },
      projectOverrideActive: false
    }
    kanban.snapshot = {
      board: { version: 1, columns: COLUMNS },
      cards,
      checks: { status: 'missing' }
    }
    return { kanban, settings }
  }

  it('KanbanScopeDeck opens on requestScopeDeckOpen and handles 1-9 capture-phase quick-pick', async () => {
    const mounted = mountInApp(KanbanScopeDeck, {
      props: { workstreamsEnabled: true }
    })
    wrapper = mounted.wrapper
    const { kanban } = seedStore([
      makeCard('c1', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' }),
      makeCard('c2', 'done', 0, { workstream: 'WS1', workstreamId: 'WS1-2' }),
      makeCard('t1', TRIAGE_STATUS, 0, { triageKind: 'bug' })
    ])
    await settle()

    expect(wrapper.find('[data-kanban-scope-deck-trigger]').text()).toContain('All Work')

    // Trigger via G-shortcut store flag
    kanban.requestScopeDeckOpen()
    await settle()
    expect(kanban.scopeDeckOpenRequested).toBe(false)

    // Quick-pick '5' selects the first workstream (WS1)
    const input = document.body.querySelector<HTMLInputElement>('input[placeholder*="Switch view"]')
    expect(input).not.toBeNull()
    input!.dispatchEvent(
      new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true })
    )
    await settle()

    expect(kanban.activeScope).toBe('WS1')
    expect(wrapper.find('[data-kanban-scope-deck-trigger]').text()).toContain('WS1 · Auth Overhaul')
  })

  it('KanbanScopeDeck surfaces Recent and Being worked sections above the full list and supports fuzzy search (w52 / w5/2)', async () => {
    const streams: Workstream[] = [
      ...WORKSTREAMS,
      { tag: 'WS52', name: 'Kanban Polish', color: 'violet', order: 2, cardCounter: 2 }
    ]
    const mounted = mountInApp(KanbanScopeDeck, {
      props: { workstreamsEnabled: true }
    })
    wrapper = mounted.wrapper
    const { kanban } = seedStore([
      makeCard('c1', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' }),
      makeCard('c2', 'in-progress', 0, { workstream: 'WS52', workstreamId: 'WS52-1' })
    ])
    kanban.workstreamSnapshot = {
      version: 1,
      workstreams: streams,
      config: { ...DEFAULT_WORKSTREAM_CONFIG },
      projectOverrideActive: false
    }
    // Visit WS2 so it shows up in Recent, then return to All Work
    kanban.setActiveScope('WS2')
    kanban.setActiveScope('all')
    await settle()

    kanban.requestScopeDeckOpen()
    await settle()

    const headings = [...document.body.querySelectorAll<HTMLElement>('[role="group"]')].map(
      (g) => g.textContent ?? ''
    )
    const fullText = headings.join('\n')
    expect(fullText).toContain('Recent')
    expect(fullText).toContain('Being worked')
    expect(fullText).toContain('All workstreams')
    expect(fullText.indexOf('Recent')).toBeLessThan(fullText.indexOf('Being worked'))
    expect(fullText.indexOf('Being worked')).toBeLessThan(fullText.indexOf('All workstreams'))

    // Fuzzy search: w52 and w5/2 both find WS52 (deduplicated to a single result)
    const input = document.body.querySelector<HTMLInputElement>(
      'input[placeholder*="Switch view"]'
    )!
    input.value = 'w52'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const matchesW52 = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].filter(
      (el) => el.textContent?.includes('WS52 · Kanban Polish')
    )
    expect(matchesW52).toHaveLength(1)

    input.value = 'w5/2'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const matchesSlash = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].filter(
      (el) => el.textContent?.includes('WS52 · Kanban Polish')
    )
    expect(matchesSlash).toHaveLength(1)
  })

  describe('open deck while the board changes (WS69-4)', () => {
    const options = (): HTMLElement[] => [
      ...document.body.querySelectorAll<HTMLElement>('[role="option"]')
    ]
    const highlighted = (): string | undefined =>
      options()
        .find((el) => el.hasAttribute('data-highlighted'))
        ?.textContent?.trim()
    const setStreams = (
      kanban: ReturnType<typeof useKanbanStore>,
      workstreams: Workstream[]
    ): void => {
      kanban.workstreamSnapshot = { ...kanban.workstreamSnapshot!, workstreams }
    }
    const moveCards = (kanban: ReturnType<typeof useKanbanStore>, cards: KanbanCard[]): void => {
      kanban.snapshot = { ...kanban.snapshot!, cards }
    }

    async function openDeck(): Promise<ReturnType<typeof useKanbanStore>> {
      wrapper = mountInApp(KanbanScopeDeck, { props: { workstreamsEnabled: true } }).wrapper
      const { kanban } = seedStore([makeCard('c1', 'todo', 0, { workstream: 'WS1' })])
      await settle()
      kanban.requestScopeDeckOpen()
      await settle(10)
      return kanban
    }

    const deckInput = (): HTMLInputElement =>
      document.body.querySelector<HTMLInputElement>('input[placeholder*="Switch view"]')!

    it('keeps its scroll and highlight, then refreshes on search and on reopen', async () => {
      const kanban = await openDeck()
      deckInput().focus()
      for (let i = 0; i < 4; i++) {
        press('ArrowDown', {}, deckInput())
        await settle()
      }
      const row = highlighted()
      expect(row).toBeTruthy()
      expect(row).not.toContain('All Work')
      const list = document.body.querySelector<HTMLElement>('[role="listbox"]')!
      list.scrollTop = 120
      const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')

      moveCards(kanban, [
        makeCard('c1', 'done', 0, { workstream: 'WS1' }),
        makeCard('c2', 'in-progress', 0, { workstream: 'WS1' })
      ])
      await new Promise((r) => setTimeout(r, 300))
      await settle()

      expect(highlighted()).toBe(row)
      expect(list.scrollTop).toBe(120)
      expect(scrolled).not.toHaveBeenCalled()
      scrolled.mockRestore()

      const el = deckInput()
      el.value = 'WS1'
      el.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      expect(options().find((o) => o.textContent?.includes('WS1 ·'))?.textContent).toContain('1/2')
    })

    it('quick-picks the numbered row on screen after the order changed underneath', async () => {
      const kanban = await openDeck()
      setStreams(kanban, [{ ...WORKSTREAMS[0], order: 9 }, ...WORKSTREAMS.slice(1)])
      await settle()

      press('5', {}, deckInput())
      await settle()
      expect(kanban.activeScope).toBe('WS1')
    })

    it('reports a workstream deleted meanwhile and drops its row', async () => {
      const kanban = await openDeck()
      setStreams(kanban, WORKSTREAMS.slice(1))
      await settle()

      press('5', {}, deckInput())
      await settle()
      expect(kanban.activeScope).toBe('all')
      await new Promise((r) => setTimeout(r, 300))
      expect(document.body.textContent).toContain("Couldn't open WS1")
      expect(options().some((o) => o.textContent?.includes('WS1 ·'))).toBe(false)
    })
  })

  it('KanbanActiveFilterStrip shows removable chips and clears individual or all filters', async () => {
    const mounted = mountInApp(KanbanActiveFilterStrip, {
      props: { shown: 1, total: 3 }
    })
    wrapper = mounted.wrapper
    const { kanban } = seedStore([makeCard('c1', 'todo', 0, { priority: 'high', labels: ['ux'] })])
    await settle()

    // Hidden when no filters are active
    expect(wrapper.find('[data-kanban-active-filter-strip]').exists()).toBe(false)

    kanban.setBoardFilter({ text: 'auth', priorities: ['high'], labels: ['ux'] })
    await settle()

    expect(wrapper.find('[data-kanban-active-filter-strip]').exists()).toBe(true)
    expect(wrapper.find('[data-kanban-filter-chip="priority:high"]').exists()).toBe(true)
    expect(wrapper.find('[data-kanban-filter-chip="label:ux"]').exists()).toBe(true)

    // Dismiss individual chip
    await wrapper.find('[data-kanban-filter-chip="priority:high"]').trigger('click')
    await settle()
    expect(kanban.boardFilter.priorities).toEqual([])
    expect(kanban.boardFilter.labels).toEqual(['ux'])

    // Clear all
    await wrapper.find('[data-kanban-clear-filters]').trigger('click')
    await settle()
    expect(kanban.boardFilterActive).toBe(false)
    expect(wrapper.find('[data-kanban-active-filter-strip]').exists()).toBe(false)
  })

  it('KanbanTriageQueue renders full-canvas triage items and emits open and dismiss', async () => {
    const t1 = makeCard('t1', TRIAGE_STATUS, 0, {
      title: 'Fix flaky test',
      triageKind: 'bug',
      body: 'Fails intermittently on Linux'
    })
    const mounted = mountInApp(KanbanTriageQueue, {
      props: { cards: [t1], columns: COLUMNS }
    })
    wrapper = mounted.wrapper
    seedStore([t1])
    await settle()

    expect(wrapper.find('[data-kanban-triage-queue]').exists()).toBe(true)
    const row = wrapper.find('[data-kanban-triage-item="t1"]')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('Fix flaky test')

    await row.find('button').trigger('click')
    const queue = wrapper.findComponent(KanbanTriageQueue)
    expect(queue.emitted('open')?.[0]?.[0]).toEqual(t1)

    await row.find('button[aria-label="Dismiss Fix flaky test"]').trigger('click')
    expect(queue.emitted('dismiss')?.[0]?.[0]).toEqual(t1)
  })

  it('KanbanWorkstreamsManager renders workstream cards, drift badge, stage counts, and inline create form', async () => {
    const mounted = mountInApp(KanbanWorkstreamsManager)
    wrapper = mounted.wrapper
    const { kanban } = seedStore([
      makeCard('c1', 'todo', 0, { workstream: 'WS1' }),
      makeCard('c2', 'done', 0, { workstream: 'WS1' })
    ])
    await settle()

    const ws1Card = wrapper.find('[data-kanban-workstream-card="WS1"]')
    expect(ws1Card.exists()).toBe(true)
    expect(ws1Card.text()).toContain('Auth Overhaul')
    expect(ws1Card.text()).toContain('1/2 done')
    expect(ws1Card.text()).toContain('spec-auth')
    expect(ws1Card.text()).toContain('ws1/integration')
    expect(ws1Card.find('[data-testid="workstream-list-drift-badge"]').exists()).toBe(true)

    // Clicking drift badge opens drift modal
    await ws1Card.find('[data-testid="workstream-list-drift-badge"]').trigger('click')
    expect(kanban.driftModalTag).toBe('WS1')

    // Clicking New workstream opens inline form
    await wrapper.find('[data-kanban-new-workstream-btn]').trigger('click')
    await settle()
    expect(wrapper.find('[data-kanban-workstream-inline-form]').exists()).toBe(true)
  })

  it('puts the first workstream back when the second half of a reorder fails', async () => {
    const orders: Record<string, number> = { WS1: 0, WS2: 1 }
    window.api.workstreamUpdate = vi.fn(async (tag: string, patch: { order?: number }) => {
      if (tag === 'WS1') throw new Error('disk full')
      orders[tag] = patch.order!
    }) as never
    wrapper = mountInApp(KanbanWorkstreamsManager).wrapper
    seedStore([])
    await settle()

    await wrapper.find('button[aria-label="Move Billing up"]').trigger('click')
    await settle()

    expect(orders).toEqual({ WS1: 0, WS2: 1 })
  })

  it('KanbanWorkstreamContextStrip expands Brief & Ticket drawer with KanbanWorkstreamTicketSection', async () => {
    const mounted = mountInApp(KanbanWorkstreamContextStrip, {
      props: { workstream: WORKSTREAMS[0] }
    })
    wrapper = mounted.wrapper
    seedStore([
      makeCard('c1', 'todo', 0, { workstream: 'WS1' }),
      makeCard('c2', 'done', 0, { workstream: 'WS1' })
    ])
    await settle()

    const strip = wrapper.find('[data-kanban-workstream-context-strip]')
    expect(strip.exists()).toBe(true)
    expect(strip.text()).not.toContain('Auth Overhaul')
    expect(strip.text()).toContain('1/2 done')
    expect(strip.text()).toContain('spec-auth')

    // Expand Brief & Ticket drawer
    await strip.find('[data-kanban-brief-ticket-toggle]').trigger('click')
    await settle()

    expect(wrapper.find('[data-kanban-brief-ticket-drawer]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="workstream-ticket-section"]').exists()).toBe(true)
  })
})
