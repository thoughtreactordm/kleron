import { describe, expect, it } from 'vitest'
import { DEFAULT_KANBAN_COLUMNS, type KanbanCard } from '../../../shared/kanban'
import type { ChainStep, DirectiveSchedule } from '../../../shared/familiar/types'
import { chainPlan, chainSelect, runWindowHold, type ChainSelectInput } from '../chainSelect'

function card(n: number, over: Partial<KanbanCard> = {}): KanbanCard {
  return {
    taskId: `T${n}`,
    title: `Card ${n}`,
    status: 'todo',
    priority: 'medium',
    labels: [],
    workstream: 'WS31',
    workstreamId: `WS31-${n}`,
    created: '',
    updated: '',
    order: n,
    body: '',
    extra: {},
    ...over
  }
}

function select(
  cards: KanbanCard[],
  over: Partial<ChainSelectInput> = {}
): ReturnType<typeof chainSelect> {
  return chainSelect({
    workstream: 'WS31',
    cards,
    columns: DEFAULT_KANBAN_COLUMNS,
    steps: [],
    held: new Set(),
    ...over
  })
}

const merged = (...ids: string[]): ChainStep[] =>
  ids.map((taskId) => ({ taskId, runIds: [`run-${taskId}`], outcome: 'merged', startedAt: 1 }))

/** Run a chain to its end: merge each `next` and select again. */
function drain(
  cards: KanbanCard[],
  over: Partial<ChainSelectInput> = {}
): {
  worked: string[]
  end: ReturnType<typeof chainSelect>
} {
  const steps: ChainStep[] = []
  for (;;) {
    const d = select(cards, { ...over, steps })
    if (d.kind !== 'next') return { worked: steps.map((s) => s.taskId), end: d }
    steps.push(...merged(d.taskId))
  }
}

describe('chainSelect: order', () => {
  it('works cards in dependency order, then by priority, then by board position', () => {
    const cards = [
      card(1, { dependsOn: ['T3'] }),
      card(2, { priority: 'low' }),
      card(3),
      card(4, { priority: 'urgent', dependsOn: ['T1'] }),
      card(5, { status: 'in-progress' }),
      card(6, { status: 'backlog' })
    ]
    const first = select(cards)
    expect(first).toEqual({
      kind: 'next',
      taskId: 'T5',
      order: ['T5', 'T3', 'T1', 'T4', 'T6', 'T2']
    })
    // In Progress first; urgent T4 waits for T1, which waits for T3; T6 sits in Backlog.
    expect(drain(cards)).toEqual({
      worked: ['T5', 'T3', 'T1', 'T4', 'T6', 'T2'],
      end: { kind: 'land' }
    })
  })

  it('treats a blocker as satisfied once it is Done, or merged in this chain', () => {
    const cards = [card(1, { dependsOn: ['T2', 'T9'] }), card(2), card(9, { status: 'done' })]
    expect(select(cards)).toMatchObject({ kind: 'next', taskId: 'T2' })
    expect(select(cards, { steps: merged('T2') })).toMatchObject({ kind: 'next', taskId: 'T1' })
  })

  it('never picks a card the chain already worked, whatever its outcome', () => {
    const cards = [card(1), card(2), card(3)]
    const steps: ChainStep[] = [
      { taskId: 'T1', runIds: ['r1'], outcome: 'failed', startedAt: 1 },
      { taskId: 'T2', runIds: ['r2'], outcome: 'skipped', startedAt: 1 }
    ]
    expect(select(cards, { steps })).toMatchObject({ kind: 'next', taskId: 'T3' })
  })
})

describe('chainSelect: eligibility', () => {
  it('takes only open cards of the workstream that match the filter', () => {
    const cards = [
      card(1, { workstream: 'WS30' }),
      card(2, { status: 'triage' }),
      card(3, { status: 'in-review' }),
      card(4, { status: 'done' }),
      card(5, { labels: ['p2.5'] }),
      card(6, { labels: ['p2.4', 'docs'] }),
      card(7, { labels: ['p2.4'] })
    ]
    expect(select(cards, { filter: { labels: ['p2.4'], excludeLabels: ['docs'] } })).toEqual({
      kind: 'next',
      taskId: 'T7',
      order: ['T7']
    })
  })

  it('skips a card a chat holds', () => {
    const cards = [card(1, { priority: 'urgent' }), card(2)]
    expect(select(cards, { held: new Set(['T1']) })).toMatchObject({ kind: 'next', taskId: 'T2' })
  })

  it('picks up a card added mid-chain on the next select', () => {
    const cards = [card(1), card(2)]
    expect(select(cards, { steps: merged('T1', 'T2') })).toEqual({ kind: 'land' })
    cards.push(card(3, { dependsOn: ['T1'] }))
    expect(select(cards, { steps: merged('T1', 'T2') })).toMatchObject({
      kind: 'next',
      taskId: 'T3'
    })
  })
})

describe('chainSelect: stop points', () => {
  it('lands when only human-only cards remain', () => {
    const cards = [
      card(1),
      card(2, { labels: ['verification'] }),
      card(3, { labels: ['needs-design'] })
    ]
    expect(drain(cards, { humanLabels: ['needs-design'] })).toEqual({
      worked: ['T1'],
      end: { kind: 'land' }
    })
  })

  it('is idle when nothing is left and nothing was merged', () => {
    expect(select([])).toEqual({ kind: 'idle' })
    expect(select([card(1, { labels: ['verification'] })])).toEqual({ kind: 'idle' })
  })

  it('waits on a blocker outside the workstream, naming it', () => {
    const external = card(8, { workstream: 'WS30', workstreamId: 'WS30-8', status: 'in-progress' })
    const cards = [card(1, { dependsOn: ['T8'] }), card(2, { dependsOn: ['T8'] }), external]
    expect(select(cards)).toEqual({
      kind: 'wait',
      reason: 'WS31-1 waits on WS30-8 (in-progress), and 1 more card are blocked'
    })
  })

  it('waits on a human-only card that blocks later ones, rather than landing', () => {
    const cards = [card(1, { labels: ['verification'] }), card(2, { dependsOn: ['T1'] })]
    expect(select(cards)).toEqual({ kind: 'wait', reason: 'WS31-2 waits on WS31-1 (todo)' })
  })

  it('waits on a dependency cycle, naming it', () => {
    const cards = [
      card(1, { dependsOn: ['T2'] }),
      card(2, { dependsOn: ['T3'] }),
      card(3, { dependsOn: ['T1'] })
    ]
    const d = select(cards)
    expect(d.kind).toBe('wait')
    expect(d.kind === 'wait' && d.reason).toMatch(
      /^WS31-1 → WS31-2 → WS31-3 → WS31-1 depend on each other in a cycle/
    )
  })

  it('works around a cycle while other cards are eligible', () => {
    const cards = [card(1, { dependsOn: ['T2'] }), card(2, { dependsOn: ['T1'] }), card(3)]
    expect(drain(cards).worked).toEqual(['T3'])
  })
})

describe('runWindowHold', () => {
  const schedule: DirectiveSchedule = {
    timezone: 'UTC',
    workingHours: { start: '09:00', end: '17:00' },
    quietPeriods: [],
    offerCatchUp: false,
    jobs: []
  }
  const at = (hhmm: string): number => Date.parse(`2026-10-28T${hhmm}:00Z`)

  it('gates only on the side of working hours the ownership picked', () => {
    expect(runWindowHold('any', null, at('03:00'))).toBeNull()
    expect(runWindowHold('working-hours', schedule, at('10:00'))).toBeNull()
    expect(runWindowHold('working-hours', schedule, at('18:00'))).toBe(
      'Waiting for working hours (09:00–17:00)'
    )
    expect(runWindowHold('outside-working-hours', schedule, at('18:00'))).toBeNull()
    expect(runWindowHold('outside-working-hours', schedule, at('16:59'))).toBe(
      'Waiting for working hours to end at 17:00'
    )
  })

  it('waits for working hours to be set when a window needs them', () => {
    expect(runWindowHold('working-hours', null, at('10:00'))).toMatch(/directive has none/)
    expect(
      runWindowHold('outside-working-hours', { ...schedule, workingHours: null }, at('10:00'))
    ).toMatch(/runs outside working hours/)
  })
})

describe('chainPlan', () => {
  const ids = (cards: KanbanCard[]): string[] => cards.map((c) => c.taskId)

  it("lists the order, the cards it can't reach yet and the ones left for a human", () => {
    const cards = [
      card(1),
      card(2, { dependsOn: ['T1'] }),
      card(3, { dependsOn: ['T9'] }),
      card(4, { labels: ['verification'] }),
      card(5, { labels: ['p2.6'] }),
      card(9, { workstream: 'WS30', workstreamId: 'WS30-9' })
    ]
    const plan = chainPlan({
      workstream: 'WS31',
      filter: { excludeLabels: ['p2.6'] },
      cards,
      columns: DEFAULT_KANBAN_COLUMNS,
      steps: [],
      held: new Set()
    })
    expect(ids(plan.order)).toEqual(['T1', 'T2'])
    expect(ids(plan.blocked)).toEqual(['T3'])
    expect(ids(plan.humanOnly)).toEqual(['T4'])
    expect(plan.waitReason).toBeUndefined()
  })

  it('says why nothing can start when every card waits', () => {
    const plan = chainPlan({
      workstream: 'WS31',
      cards: [
        card(1, { dependsOn: ['T9'] }),
        card(9, { workstream: 'WS30', workstreamId: 'WS30-9' })
      ],
      columns: DEFAULT_KANBAN_COLUMNS,
      steps: [],
      held: new Set()
    })
    expect(plan.order).toEqual([])
    expect(ids(plan.blocked)).toEqual(['T1'])
    expect(plan.waitReason).toBe('WS31-1 waits on WS30-9 (todo)')
  })
})
