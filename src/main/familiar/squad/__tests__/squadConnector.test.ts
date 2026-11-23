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
import type { FamiliarDb } from '../../store'
import type { SquadRouteOutcome } from '../../../../shared/familiar/squadThread'
import { PROSE_LIMIT } from '../../connectors/render'
import { SquadConnector } from '../squadConnector'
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
    options: ['vivi', 'cid']
  },
  familiar: null,
  raisedBy: 'host',
  state: 'open',
  createdAt: 2_000
}

const POST: SquadAskRecord = {
  id: 'ask-post',
  ask: { kind: 'post', jobId: 'j1', target: 'pr 12', draft: 'Looks good @everyone' },
  familiar: 'vivi',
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
  const deliver = vi.fn(
    async (_text: string, familiar: string): Promise<SquadRouteOutcome> => ({
      familiar,
      by: 'name',
      threadId: `thread-${familiar}`,
      messageId: 'm1'
    })
  )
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
    squad: () => ({ familiars: [familiar('vivi'), familiar('cid')] }) as never,
    avatar: () => undefined,
    settings: () => settings,
    answer,
    routedTo: () => 'cid',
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
      ['ask:ask-route:pick:vivi', 'Vivi'],
      ['ask:ask-route:pick:cid', 'Cid']
    ])
    expect(post.speaker).toMatchObject({ id: 'vivi', name: 'Vivi' })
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
    await chat.inbound(click('ask:ask-route:pick:cid', acks), BINDING)
    expect(answer.route).toHaveBeenCalledWith('ask-route', 'cid')
    expect(acks[0].lines.at(-1)).toMatch(/^\*\*Given to Cid\*\* by <@/)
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
    await chat.inbound(said("@cid what's stuck?"), BINDING)
    await chat.inbound(said('!Vivi: is main green?'), BINDING)
    expect(deliver.mock.calls).toEqual([
      ["what's stuck?", 'cid'],
      ['is main green?', 'vivi']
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
    expect(posts[0].lines[0]).toContain('Vivi, Cid')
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
      familiar: 'vivi',
      by: 'name',
      threadId: 't',
      messageId: 'm',
      steered: { jobId: 'j1', spaceId: 's1', chatId: 'c1', title: 'Fix the build' }
    })
    await chat.inbound(said('@vivi use the other test'), BINDING)
    expect(posts[0].speaker).toMatchObject({ id: 'vivi' })
    expect(posts[0].prose?.[0]).toContain('Fix the build')
    deliver.mockResolvedValueOnce({ error: 'The Kleron window is closed.' })
    await chat.inbound(said('@vivi hi'), BINDING)
    expect(posts[1].lines).toEqual(['The Kleron window is closed.'])
  })

  it('mirrors a reply as the Familiar, split on paragraphs past the limit', async () => {
    const { chat, posts } = setup()
    const para = 'x'.repeat(3_000)
    await chat.mirror('cid', `${para}\n\n${para}\n\nShort end.`)
    expect(posts).toHaveLength(2)
    expect(posts.every((p) => p.speaker?.id === 'cid' && !p.actions)).toBe(true)
    expect(posts[0].prose).toEqual([para])
    expect(posts[1].prose).toEqual([`${para}\n\nShort end.`])
    expect(posts.every((p) => p.prose![0].length <= PROSE_LIMIT)).toBe(true)
  })
})
