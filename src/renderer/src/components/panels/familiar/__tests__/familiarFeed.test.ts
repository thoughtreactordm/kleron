import { describe, it, expect } from 'vitest'
import type { FamiliarFeedCard, Run } from '@shared/familiar/types'
import { feedEntries, feedRows, unreadFeedCards, unreadFeedCount } from '../familiarFeed'

function run(over: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    accessId: 'm1',
    trigger: 'goal',
    goalRef: 'Fix lint',
    state: 'running',
    worktree: null,
    recovery: null,
    costUsd: 0,
    summary: null,
    createdAt: 0,
    startedAt: 0,
    finishedAt: null,
    ...over
  }
}

function card(over: Partial<FamiliarFeedCard> = {}): FamiliarFeedCard {
  return {
    id: 'run:r1',
    kind: 'run',
    runId: 'r1',
    accessId: 'm1',
    updates: [{ at: 1, author: 'host', headline: 'Started' }],
    readAt: null,
    createdAt: 0,
    updatedAt: 1,
    pinned: false,
    item: null,
    run: run(),
    chain: null,
    ...over
  }
}

const request = card({ id: 'req:1', kind: 'request', runId: null, run: null })
const doneRun = (id: string): FamiliarFeedCard =>
  card({ id: `run:${id}`, runId: id, run: run({ id, state: 'done', requestId: 'req:1' }) })

describe('unreadFeedCount', () => {
  it('counts a top-level unread card', () => {
    expect(unreadFeedCount([card()])).toBe(1)
  })

  it("skips a request's finished runs, which fold into it and are never on screen", () => {
    const cards = [request, doneRun('r1'), doneRun('r2')]
    expect(feedRows(feedEntries(cards)).map((r) => r.card.id)).toEqual(['req:1'])
    expect(unreadFeedCount(cards)).toBe(1)
  })

  it('counts a run a request started while it is still going', () => {
    const live = card({ run: run({ requestId: 'req:1' }) })
    expect(unreadFeedCount([request, live])).toBe(2)
  })

  it('skips the digest and a pinned brief, which only clear when marked read', () => {
    const digest = card({ id: 'digest:1', kind: 'digest', runId: null, run: null })
    const pinned = card({ ...request, id: 'req:brief', pinned: true })
    expect(unreadFeedCount([digest, pinned])).toBe(0)
  })

  it("skips a request's failed run once it settles into the request", () => {
    const failed = card({
      run: run({ state: 'failed', requestId: 'req:1', recovery: { resolution: 'discarded' } })
    })
    expect(unreadFeedCards([{ ...request, readAt: 5 }, failed])).toEqual([])
  })

  it('skips cards already read', () => {
    expect(unreadFeedCount([card({ readAt: 5 })])).toBe(0)
  })
})
