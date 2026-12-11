// The squad's asks on the chat app (spec-familiar-squad U31): posted once with
// Needs you's buttons, answered through the same calls, and edited to say who
// answered and where.

import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Familiar,
  SquadAskRecord,
  SquadEventSwitches
} from '../../../../shared/familiar/squad'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import type {
  ConnectorBinding,
  ConnectorRef,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from '../../connectors/types'
import type { FamiliarDb } from '../SquadStore'
import type { SquadRouteOutcome } from '../../../../shared/familiar/squadThread'
import { PROSE_LIMIT } from '../../connectors/render'
import { ASK_COALESCE_MS, SquadConnector } from '../squadConnector'
import { SquadStore } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openStore(): SquadStore {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return new SquadStore(db as unknown as FamiliarDb)
}

const OWNER = '200000000000000001'
const BINDING: ConnectorBinding = {
  provider: 'discord',
  channelId: '100000000000000001',
  ownerUserId: OWNER,
  pairedAt: 1_000
}

function familiar(id: string): Familiar {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    avatar: { species: 'frog', color: 'orange' },
    outcome: `${id} keeps things moving.`,
    on: true,
    triggers: ['agent-todo'],
    agent: null,
    playbook: '# Playbook'
  }
}

const ROUTE: SquadAskRecord = {
  id: 'ask-route',
  ask: {
    kind: 'route',
    spaceId: 's1',
    cardId: 'c1',
    title: 'Fix the build',
    options: ['pip', 'orin']
  },
  familiar: null,
  raisedBy: 'host',
  state: 'open',
  createdAt: 2_000
}

const POST: SquadAskRecord = {
  id: 'ask-post',
  ask: { kind: 'post', jobId: 'j1', target: 'pr 12', draft: 'Looks good @everyone' },
  familiar: 'pip',
  raisedBy: 'job',
  state: 'open',
  createdAt: 2_000
}

interface Setup {
  store: SquadStore
  chat: SquadConnector
  posts: OutboundMessage[]
  edits: { ref: ConnectorRef; msg: OutboundMessage }[]
  answer: {
    act: ReturnType<typeof vi.fn>
    route: ReturnType<typeof vi.fn>
    toTodo: ReturnType<typeof vi.fn>
  }
  settings: { events: SquadEventSwitches; answerAsks: boolean }
  deliver: ReturnType<typeof vi.fn>
}

function setup(): Setup {
  const store = openStore()
  const posts: OutboundMessage[] = []
  const edits: Setup['edits'] = []
  const settings = {
    events: { 'needs-you': true, brief: false, done: false, stuck: false },
    answerAsks: true
  }
  let n = 0
  const answer = {
    act: vi.fn(async (id: string, action: 'do' | 'dismiss') => {
      store.setAskState(id, action === 'do' ? 'done' : 'dismissed', 5_000)
    }),
    route: vi.fn((id: string) => {
      store.setAskState(id, 'done', 5_000)
    }),
    toTodo: vi.fn()
  }
  const deliver = vi.fn(async (_text: string, familiar: string): Promise<SquadRouteOutcome> => ({
    familiar,
    by: 'name',
    threadId: `thread-${familiar}`,
    messageId: 'm1'
  }))
  const chat = new SquadConnector({
    hub: {
      live: () => BINDING,
      post: async (msg): Promise<MessageRef> => {
        posts.push(msg)
        return { provider: 'discord', channelId: BINDING.channelId, messageId: String(++n) }
      },
      editSent: async (ref, msg) => {
        edits.push({ ref, msg })
        return true
      }
    },
    store,
    squad: () => ({ familiars: [familiar('pip'), familiar('orin')] }) as never,
    avatar: () => undefined,
    settings: () => settings,
    answer,
    routedTo: () => 'orin',
    deliver,
    now: () => 9_000
  })
  return { store, chat, posts, edits, answer, settings, deliver }
}

function click(actionId: string, acks: OutboundMessage[]): InboundEvent {
  return {
    kind: 'action',
    actionId,
    userId: OWNER,
    ref: { provider: 'discord', channelId: BINDING.channelId, messageId: '1' },
    ack: async (msg) => void acks.push(msg)
  }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SquadConnector: posting asks', () => {
  it("posts each open ask once, with Needs you's buttons, and skips what predates pairing", async () => {
    const { store, chat, posts } = setup()
    store.insertAsk(ROUTE)
    store.insertAsk(POST)
    store.insertAsk({ ...POST, id: 'ask-old', createdAt: 500 })
    await chat.sync()
    await chat.sync()
    expect(posts).toHaveLength(2)
    const route = posts.find((p) => p.actions?.[0]?.id.startsWith('ask:ask-route'))!
    const post = posts.find((p) => p.actions?.[0]?.id.startsWith('ask:ask-post'))!
    expect(route.speaker).toBeUndefined()
    expect(route.actions?.map((a) => [a.id, a.label])).toEqual([
      ['ask:ask-route:pick:pip', 'Pip'],
      ['ask:ask-route:pick:orin', 'Orin']
    ])
    expect(post.speaker).toMatchObject({ id: 'pip', name: 'Pip' })
    expect(post.actions?.map((a) => a.label)).toEqual(['Send', 'Dismiss'])
    expect(post.mentionOwner).toBe(true)
    // The draft is the Familiar's words: kept as markdown, but it can't ping.
    expect(post.prose?.[0]).toBe('Looks good @​everyone')
  })

  it('posts without buttons, pointing at Needs you, when Answer Asks is off', async () => {
    const { store, chat, posts, settings } = setup()
    settings.answerAsks = false
    store.insertAsk(POST)
    await chat.sync()
    expect(posts[0].actions).toBeUndefined()
    expect(posts[0].lines).toContain("Answer it in Kleron's Needs you.")
  })

  it('posts nothing when needs-you is off', async () => {
    const { store, chat, posts, settings } = setup()
    settings.events = { ...settings.events, 'needs-you': false }
    store.insertAsk(POST)
    await chat.sync()
    expect(posts).toHaveLength(0)
  })

  it("posts a stuck job's ask under stuck alone", async () => {
    const { store, chat, posts, settings } = setup()
    settings.events = { 'needs-you': false, brief: false, done: false, stuck: true }
    store.insertAsk(POST)
    store.insertAsk({
      ...POST,
      id: 'ask-stuck',
      ask: { kind: 'stuck', jobId: 'j1', note: 'Tests fail twice' }
    })
    await chat.sync()
    expect(posts).toHaveLength(1)
  })
})

describe('SquadConnector: answering', () => {
  it('answers a merge-free post ask by button through the host, and says who and where', async () => {
    const { store, chat, answer, edits } = setup()
    store.insertAsk(POST)
    await chat.sync()
    const acks: OutboundMessage[] = []
    await chat.inbound(click('ask:ask-post:do', acks), BINDING)
    expect(answer.act).toHaveBeenCalledWith('ask-post', 'do')
    expect(store.getAsk('ask-post')?.state).toBe('done')
    expect(acks[0].actions).toBeUndefined()
    expect(acks[0].lines.at(-1)).toMatch(
      new RegExp(`^\\*\\*Sent\\*\\* by <@${OWNER}> from Discord, `)
    )
    // Settled by the click: the next pass doesn't edit it again.
    await chat.sync()
    expect(edits).toHaveLength(0)
  })

  it('answers a routing ask with the picked Familiar', async () => {
    const { store, chat, answer } = setup()
    store.insertAsk(ROUTE)
    await chat.sync()
    const acks: OutboundMessage[] = []
    await chat.inbound(click('ask:ask-route:pick:orin', acks), BINDING)
    expect(answer.route).toHaveBeenCalledWith('ask-route', 'orin')
    expect(acks[0].lines.at(-1)).toMatch(/^\*\*Given to Orin\*\* by <@/)
  })

  it('edits the message to say an answer came from the Hub', async () => {
    const { store, chat, edits } = setup()
    store.insertAsk(POST)
    await chat.sync()
    store.setAskState('ask-post', 'dismissed', 5_000)
    await chat.sync()
    expect(edits).toHaveLength(1)
    expect(edits[0].ref.itemId).toBe('ask-post')
    expect(edits[0].msg.actions).toBeUndefined()
    expect(edits[0].msg.lines.at(-1)).toMatch(/^\*\*Dismissed\*\* by you in Kleron, /)
    await chat.sync()
    expect(edits).toHaveLength(1)
  })

  it('keeps the buttons and says why when the answer fails', async () => {
    const { store, chat, answer } = setup()
    store.insertAsk(POST)
    answer.act.mockRejectedValueOnce(new Error('gh is not signed in'))
    const acks: OutboundMessage[] = []
    await chat.inbound(click('ask:ask-post:do', acks), BINDING)
    expect(acks[0].actions?.length).toBe(2)
    expect(acks[0].lines.at(-1)).toContain('gh is not signed in')
  })

  it("refuses a click while Answer Asks is off, and doesn't answer", async () => {
    const { store, chat, answer, settings } = setup()
    store.insertAsk(POST)
    settings.answerAsks = false
    const acks: OutboundMessage[] = []
    await chat.inbound(click('ask:ask-post:do', acks), BINDING)
    expect(answer.act).not.toHaveBeenCalled()
    expect(acks[0].actions).toBeUndefined()
    expect(acks[0].lines.at(-1)).toContain('Answering from Discord is off')
  })
})

function said(text: string): InboundEvent {
  return { kind: 'text', text, userId: OWNER, channelId: BINDING.channelId }
}

describe('SquadConnector: messages to a Familiar (U33)', () => {
  it("delivers @name and !name to that Familiar's thread, and posts nothing yet", async () => {
    const { chat, deliver, posts } = setup()
    await chat.inbound(said("@orin what's stuck?"), BINDING)
    await chat.inbound(said('!Pip: is main green?'), BINDING)
    expect(deliver.mock.calls).toEqual([
      ["what's stuck?", 'orin'],
      ['is main green?', 'pip']
    ])
    // The reply comes back through mirror, once the thread's turn ends.
    expect(posts).toHaveLength(0)
  })

  it('answers an unknown name with the switched-on Familiars, once', async () => {
    const { chat, deliver, posts } = setup()
    await chat.inbound(said('@bob hello'), BINDING)
    expect(deliver).not.toHaveBeenCalled()
    expect(posts).toHaveLength(1)
    expect(posts[0].title).toContain('bob')
    expect(posts[0].lines[0]).toContain('Pip, Orin')
  })

  it("leaves unaddressed chatter and Discord's own mentions alone", async () => {
    const { chat, deliver, posts } = setup()
    await chat.inbound(said('hello there'), BINDING)
    await chat.inbound(said('@everyone look'), BINDING)
    expect(deliver).not.toHaveBeenCalled()
    expect(posts).toHaveLength(0)
  })

  it('says where a message went when it steered a running job, and why one failed', async () => {
    const { chat, deliver, posts } = setup()
    deliver.mockResolvedValueOnce({
      familiar: 'pip',
      by: 'name',
      threadId: 't',
      messageId: 'm',
      steered: { jobId: 'j1', spaceId: 's1', chatId: 'c1', title: 'Fix the build' }
    })
    await chat.inbound(said('@pip use the other test'), BINDING)
    expect(posts[0].speaker).toMatchObject({ id: 'pip' })
    expect(posts[0].prose?.[0]).toContain('Fix the build')
    deliver.mockResolvedValueOnce({ error: 'The Kleron window is closed.' })
    await chat.inbound(said('@pip hi'), BINDING)
    expect(posts[1].lines).toEqual(['The Kleron window is closed.'])
  })

  it('mirrors a reply as the Familiar, split on paragraphs past the limit', async () => {
    const { chat, posts } = setup()
    const para = 'x'.repeat(3_000)
    await chat.mirror('orin', `${para}\n\n${para}\n\nShort end.`)
    expect(posts).toHaveLength(2)
    expect(posts.every((p) => p.speaker?.id === 'orin' && !p.actions)).toBe(true)
    expect(posts[0].prose).toEqual([para])
    expect(posts[1].prose).toEqual([`${para}\n\nShort end.`])
    expect(posts.every((p) => p.prose![0].length <= PROSE_LIMIT)).toBe(true)
  })
})

describe('SquadConnector: batching & coalescing (SH8)', () => {
  function insertBranchAsks(
    store: SquadStore,
    count: number,
    jobId = 'j-hygiene'
  ): SquadAskRecord[] {
    store.insertJob({
      id: jobId,
      familiar: 'pip',
      spaceId: 's1',
      trigger: { schedule: 'mon 09:00', section: 'Monday hygiene' },
      title: 'Monday hygiene',
      brief: '',
      branch: 'pip/hygiene',
      worktree: null,
      chatId: null,
      state: 'running',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 0,
      createdAt: 1_500
    })
    const recs: SquadAskRecord[] = []
    for (let i = 0; i < count; i++) {
      const rec: SquadAskRecord = {
        id: `ask-del-${i + 1}`,
        ask: {
          kind: 'delete',
          jobId,
          what: 'Merged stale branch',
          target: `branch origin/pip/stale-${i + 1}`
        },
        familiar: 'pip',
        raisedBy: 'job',
        state: 'open',
        createdAt: 2_000 + i
      }
      store.insertAsk(rec)
      recs.push(rec)
    }
    return recs
  }

  it('coalesces 23 branch-delete asks over the 4s window into 1 Discord message with 1 mention', async () => {
    vi.useFakeTimers()
    try {
      const { store, chat, posts } = setup()
      insertBranchAsks(store, 23)
      chat.syncSoon()

      await vi.advanceTimersByTimeAsync(ASK_COALESCE_MS - 1)
      expect(posts).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(1)
      expect(posts).toHaveLength(1)
      expect(posts[0].title).toBe('Wants to delete 23 remote branches')
      expect(posts[0].mentionOwner).toBe(true)
      expect(posts[0].lines.filter((l) => l.startsWith('• '))).toHaveLength(10)
      expect(posts[0].lines).toContain('...and 13 more (open Kleron to pick individually)')
      expect(posts[0].lines).toContain('Job: Monday hygiene')
      expect(posts[0].actions).toEqual([
        { id: 'batch:ask-del-1:do', label: 'Delete all (23)', style: 'danger' },
        { id: 'batch:ask-del-1:dismiss', label: 'Keep all', style: 'secondary' }
      ])
      chat.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushes coalesced asks immediately when the job leaves running', async () => {
    vi.useFakeTimers()
    try {
      const { store, chat, posts } = setup()
      insertBranchAsks(store, 3)
      chat.syncSoon()
      expect(posts).toHaveLength(0)

      chat.flushJob('j-hygiene')
      await vi.advanceTimersByTimeAsync(0)
      expect(posts).toHaveLength(1)
      expect(posts[0].title).toBe('Wants to delete 3 remote branches')
      chat.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers a batch from Discord buttons, handling partial failures without losing open asks', async () => {
    const { store, chat, posts, answer, edits } = setup()
    insertBranchAsks(store, 3)
    await chat.sync()
    expect(posts).toHaveLength(1)

    // Second item fails on 'do'; 1 and 3 succeed.
    answer.act.mockImplementation(async (id: string, action: 'do' | 'dismiss') => {
      if (id === 'ask-del-2' && action === 'do') {
        store.setAskState(id, 'open', 5_000, 'protected branch')
        throw new Error('protected branch')
      }
      store.setAskState(id, action === 'do' ? 'done' : 'dismissed', 5_000)
    })

    const acks: OutboundMessage[] = []
    await chat.inbound(click('batch:ask-del-1:do', acks), BINDING)
    expect(acks).toHaveLength(1)
    expect(acks[0].title).toBe('Wants to delete 1 remote branch')
    expect(acks[0].lines).toContain('2 of 3 already handled.')
    expect(acks[0].lines.some((l) => l.includes('protected branch'))).toBe(true)
    expect(acks[0].actions?.[0].label).toBe('Delete all (1)')

    // Dismissing the remaining item settles the whole batch cleanly.
    const acks2: OutboundMessage[] = []
    await chat.inbound(click('batch:ask-del-1:dismiss', acks2), BINDING)
    expect(acks2).toHaveLength(1)
    expect(acks2[0].actions).toBeUndefined()
    expect(acks2[0].lines.at(-1)).toMatch(
      new RegExp(`^\\*\\*2 deleted, 1 kept\\*\\* by <@${OWNER}> from Discord, `)
    )

    // Fully settled: subsequent sync makes no further edits.
    await chat.sync()
    expect(edits).toHaveLength(0)
  })

  it('updates remaining count on partial Kleron resolution and settles once all asks resolve', async () => {
    const { store, chat, posts, edits } = setup()
    insertBranchAsks(store, 4)
    await chat.sync()
    expect(posts).toHaveLength(1)

    // Resolve 2 of 4 in Kleron.
    store.setAskState('ask-del-1', 'done', 5_000)
    store.setAskState('ask-del-2', 'done', 5_000)
    await chat.sync()
    expect(edits).toHaveLength(1)
    expect(edits[0].msg.title).toBe('Wants to delete 2 remote branches')
    expect(edits[0].msg.lines).toContain('2 of 4 already handled.')
    expect(edits[0].msg.actions?.[0].label).toBe('Delete all (2)')
    expect(edits[0].msg.mentionOwner).toBe(false)

    // No redundant edit while remaining 2 stay open.
    await chat.sync()
    expect(edits).toHaveLength(1)

    // Resolve remaining 2 in Kleron -> single settled edit without buttons.
    store.setAskState('ask-del-3', 'dismissed', 6_000)
    store.setAskState('ask-del-4', 'dismissed', 6_000)
    await chat.sync()
    expect(edits).toHaveLength(2)
    expect(edits[1].msg.actions).toBeUndefined()
    expect(edits[1].msg.lines.at(-1)).toMatch(/^\*\*2 deleted, 2 kept\*\* by you in Kleron, /)

    // Settled: no further edits.
    await chat.sync()
    expect(edits).toHaveLength(2)
  })
})
