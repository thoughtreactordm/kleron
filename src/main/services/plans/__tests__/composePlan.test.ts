// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { PLAN_CARDS_MAX, type PendingPlan } from '../../../../shared/plans'
import { findAnchor } from '../../../../shared/wikiAnchors'
import { checkProposal, composePlan, planDocName, type ComposeInput } from '../composePlan'
import { SqlitePendingPlanStore } from '../planStore'

const SPEC = ['# Spec', '', '## Export', '', 'Streams to disk.', '', '## Later', '', 'Tail.'].join(
  '\n'
)

const input = (over: Partial<ComposeInput> = {}): ComposeInput => ({
  doc: 'spec-x',
  body: SPEC,
  title: 'Plan',
  markdown: 'The plan.\n\n## Writer\n\nWrite it.',
  cards: [{ title: 'One', body: 'b', lane: 'agent-todo' }],
  isDoc: async (ref) => ref === 'spec-x',
  resolvesElsewhere: async (ref) => ref === 'spec-y#H1',
  ...over
})

describe('checkProposal', () => {
  const ok = { title: 'P', markdown: 'm', cards: [{ title: 'A', body: '', lane: 'todo' as const }] }

  it('takes a well-formed proposal', () => {
    expect(checkProposal(ok)).toBeNull()
  })

  it(`refuses no cards, and more than ${PLAN_CARDS_MAX}`, () => {
    expect(checkProposal({ ...ok, cards: [] })).toMatch(/at least one/)
    const many = Array.from({ length: PLAN_CARDS_MAX + 1 }, () => ok.cards[0])
    expect(checkProposal({ ...ok, cards: many })).toMatch(/phases/)
  })

  it('takes dependsOn only on earlier cards', () => {
    const cards = [
      { title: 'A', body: '', lane: 'todo' as const },
      { title: 'B', body: '', lane: 'todo' as const, dependsOn: [1] }
    ]
    expect(checkProposal({ ...ok, cards })).toBeNull()
    expect(checkProposal({ ...ok, cards: [cards[0], { ...cards[1], dependsOn: [2] }] })).toMatch(
      /earlier cards/
    )
    expect(checkProposal({ ...ok, cards: [{ ...cards[0], dependsOn: [0] }] })).toMatch(/earlier/)
  })

  it('refuses an empty title or plan', () => {
    expect(checkProposal({ ...ok, title: ' ' })).toMatch(/title/)
    expect(checkProposal({ ...ok, markdown: '' })).toMatch(/markdown/)
  })
})

describe('planDocName', () => {
  it('names a new doc plan-<slug>, keeping a plan- name it was given, and never reuses one', async () => {
    expect(await planDocName('spec-missing', 'CSV export', async () => false)).toBe(
      'plan-csv-export'
    )
    expect(await planDocName('plan-reports', 'CSV export', async () => false)).toBe('plan-reports')
    expect(await planDocName('x', 'CSV export', async (n) => n === 'plan-csv-export')).toBe(
      'plan-csv-export-2'
    )
  })
})

describe('composePlan', () => {
  it('adds the section at the end with a block id, and cites it for cards with no anchor', async () => {
    const out = await composePlan(input())
    if ('error' in out) throw new Error(out.error)
    expect(out.anchor).toBe('spec-x#^plan')
    expect(out.body).toContain('## Plan ^plan')
    expect(out.cards).toEqual([
      { title: 'One', body: 'b', specRef: 'spec-x#^plan', lane: 'agent-todo', dependsOn: [] }
    ])
  })

  it('plans under a heading, giving it an id too', async () => {
    const out = await composePlan(input({ anchor: 'Export' }))
    if ('error' in out) throw new Error(out.error)
    expect(out.under).toBe('spec-x#^export')
    expect(out.body).toContain('## Export ^export')
    expect(out.body).toContain('### Plan ^plan')
    expect(out.body.indexOf('### Plan')).toBeLessThan(out.body.indexOf('## Later'))
  })

  it("resolves card anchors to the plan's headings first, then the doc, then other docs", async () => {
    const out = await composePlan(
      input({
        body: `${SPEC}\n\n## Writer\n\nAn older writer.`,
        cards: [
          { title: 'A', body: '', lane: 'todo', anchor: 'Writer' },
          { title: 'B', body: '', lane: 'todo', anchor: 'Later', dependsOn: [1, 1] },
          { title: 'C', body: '', lane: 'todo', anchor: 'spec-y#H1' },
          { title: 'D', body: '', lane: 'todo', anchor: 'spec-x#^plan' }
        ]
      })
    )
    if ('error' in out) throw new Error(out.error)
    const [a, b, c, d] = out.cards
    // The plan's own Writer, not the doc's older one, and its id doesn't clash.
    expect(a.specRef).toBe('spec-x#^writer')
    expect(findAnchor(out.body, 'block', 'writer').excerpt).toContain('Write it.')
    expect(b).toMatchObject({ specRef: 'spec-x#^later', dependsOn: [0] })
    expect(c.specRef).toBe('spec-y#H1')
    expect(d.specRef).toBe('spec-x#^plan')
  })

  it('refuses anchors it cannot place, and writes nothing', async () => {
    expect(await composePlan(input({ anchor: 'Nowhere' }))).toMatchObject({
      error: /no section/
    })
    expect(await composePlan(input({ anchor: 'spec-y#H1' }))).toMatchObject({
      error: /another doc/
    })
    expect(
      await composePlan(input({ cards: [{ title: 'A', body: '', lane: 'todo', anchor: 'Ghost' }] }))
    ).toMatchObject({ error: /Card 1 cites "Ghost"/ })
    expect(
      await composePlan(
        input({ cards: [{ title: 'A', body: '', lane: 'todo', anchor: 'other#^z' }] })
      )
    ).toMatchObject({ error: /isn't in this space's wiki/ })
  })

  it("doesn't reuse a block id the doc already holds", async () => {
    const out = await composePlan(input({ body: `${SPEC}\n\n## Plan ^plan\n\nOld.` }))
    if ('error' in out) throw new Error(out.error)
    expect(out.anchor).toBe('spec-x#^plan-2')
  })
})

describe('SqlitePendingPlanStore', () => {
  function openStore(): SqlitePendingPlanStore {
    const db = new DatabaseSync(':memory:')
    db.exec(readFileSync(join(__dirname, '../../migrations/sql/023_pending_plans.sql'), 'utf8'))
    return new SqlitePendingPlanStore(db as unknown as Database.Database)
  }
  const plan = (id: string, taskId: string, proposedAt: number): PendingPlan => ({
    id,
    taskId,
    spec: 'spec-x',
    createdDoc: false,
    anchor: 'spec-x#^plan',
    title: 'Plan',
    markdown: 'm',
    cards: [],
    raisedIn: { kind: 'chat', conversationId: 'c1' },
    proposedAt
  })

  it('keeps one plan per card: a second proposal replaces the first', () => {
    const store = openStore()
    store.put(plan('p1', 'T1', 1))
    store.put(plan('p2', 'T2', 2))
    store.put(plan('p3', 'T1', 3))
    expect(store.get('T1')?.id).toBe('p3')
    expect(store.all().map((p) => p.id)).toEqual(['p2', 'p3'])
    store.remove('T1')
    store.remove('T1')
    expect(store.get('T1')).toBeNull()
  })
})
