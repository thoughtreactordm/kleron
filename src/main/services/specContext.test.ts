import { describe, expect, it } from 'vitest'
import type { KanbanCard } from '../../shared/kanban'
import { SPEC_EXCERPT_LIMIT, formatSpecContext } from '../../shared/specContext'
import { findAnchor, parseSpecRef } from '../../shared/wikiAnchors'
import { cardSpecContext } from './specContext'

const DOCS: Record<string, string> = {
  'spec-x': [
    '| Id | Decision |',
    '| --- | --- |',
    '| K5 | Cards cite a spec section. |',
    '',
    '## Plan ^plan-a',
    '',
    'Cut three cards.'
  ].join('\n'),
  'spec-long': `## Long ^long\n\n${'x'.repeat(SPEC_EXCERPT_LIMIT + 100)}`
}

const wiki = {
  async resolveAnchor(ref: string) {
    const parsed = parseSpecRef(ref)!
    const body = DOCS[parsed.doc]
    return body
      ? findAnchor(body, parsed.kind, parsed.id)
      : { found: false, line: null, kind: parsed.kind, excerpt: '' }
  }
}

function card(overrides: Partial<KanbanCard>): KanbanCard {
  return {
    taskId: 'WS1-2',
    title: 'Work',
    status: 'todo',
    priority: 'none',
    labels: [],
    created: '',
    updated: '',
    order: 0,
    body: '',
    extra: {},
    ...overrides
  } as KanbanCard
}

describe('cardSpecContext', () => {
  it('is null for a card with no spec link', async () => {
    expect(await cardSpecContext(card({}), { wiki, getCard: async () => null })).toBeNull()
  })

  it('resolves the cited section and the planning card plan section', async () => {
    const planner = card({ taskId: 'WS1-1', specRef: 'spec-x#^plan-a' })
    const ctx = await cardSpecContext(card({ specRef: 'spec-x#K5', plannedFrom: 'WS1-1' }), {
      wiki,
      getCard: async (id) => (id === 'WS1-1' ? planner : null)
    })
    expect(ctx?.spec).toMatchObject({
      ref: 'spec-x#K5',
      doc: 'spec-x',
      found: true,
      title: 'K5 · Cards cite a spec section.',
      excerpt: 'Cards cite a spec section.',
      truncated: false
    })
    expect(ctx?.plan).toMatchObject({ taskId: 'WS1-1', found: true, title: 'Plan' })
    expect(ctx?.plan?.excerpt).toContain('Cut three cards.')
  })

  it('marks a stale anchor and caps a long excerpt', async () => {
    const stale = await cardSpecContext(card({ specRef: 'spec-x#K99' }), {
      wiki,
      getCard: async () => null
    })
    expect(stale?.spec).toMatchObject({ found: false, excerpt: '' })
    const long = await cardSpecContext(card({ specRef: 'spec-long#^long' }), {
      wiki,
      getCard: async () => null
    })
    expect(long?.spec?.truncated).toBe(true)
    expect(long?.spec?.excerpt.length).toBeLessThanOrEqual(SPEC_EXCERPT_LIMIT)
  })
})

describe('formatSpecContext', () => {
  it('renders nothing without context', () => {
    expect(formatSpecContext(null)).toBe('')
  })

  it('points to kleron_wiki_read, and says so when truncated or stale', () => {
    const text = formatSpecContext({
      spec: {
        ref: 'spec-x#K5',
        doc: 'spec-x',
        found: true,
        title: 'K5',
        excerpt: 'Body',
        truncated: true
      },
      plan: {
        taskId: 'WS1-1',
        ref: 'spec-x#^gone',
        doc: 'spec-x',
        found: false,
        title: '',
        excerpt: '',
        truncated: false
      },
      ticket: 'GH-12 · open'
    })
    expect(text).toContain('## Linked ticket\nGH-12 · open')
    expect(text).toContain('## Spec section\nCited: `spec-x#K5` — K5')
    expect(text).toContain('excerpt truncated')
    expect(text).toContain('## Plan section (from planning card WS1-1)')
    expect(text).toContain('no longer resolves')
    expect(text).toContain('kleron_wiki_read')
  })
})
