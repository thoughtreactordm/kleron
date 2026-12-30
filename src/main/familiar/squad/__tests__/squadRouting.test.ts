import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setDiagnosticsSink } from '../../../diagnostics/record'
import type { DecisionRequest, DecisionResult } from '../../../../shared/decision/types'
import type {
  CardRoute,
  Familiar,
  Job,
  JobPrState,
  SquadCardView,
  SquadSnapshot
} from '../../../../shared/familiar/squad'
import type { SpaceEntry } from '../../../../shared/spaces'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import { DecisionUnavailableError } from '../../../services/decision/types'
import type { FamiliarDb } from '../SquadStore'
import { PR_POLL_MS, SquadHost, type JobChatState, type SquadCaps } from '../SquadHost'
import {
  ROUTING_EXAMPLES,
  SQUAD_ROUTE_MIN_TIMEOUT_MS,
  SquadRouting,
  rankFromAnswers,
  routeByJev,
  routeQuestion,
  routeState,
  type RoutingCard
} from '../SquadRouting'
import { SquadStore } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return db
}

function familiar(id: string, outcome: string, over: Partial<Familiar> = {}): Familiar {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    avatar: { species: 'frog', color: 'orange' },
    outcome,
    on: true,
    triggers: ['agent-todo'],
    agent: null,
    playbook: '# Playbook',
    ...over
  }
}

const SPACE = 'space-1'
const ENTRY = { id: SPACE, name: 'Kleron', kind: 'project' } as SpaceEntry

/** Jev's answer: `choice` with these probabilities, keyed by Familiar name. */
function jevSays(probabilities: Record<string, number>): DecisionResult {
  const [choice, confidence] = Object.entries(probabilities).sort(([, a], [, b]) => b - a)[0]
  return {
    answers: { familiar: { type: 'choice', choice, probabilities, confidence } },
    transport: 'typesafe',
    model: 'jev-test',
    durationMs: 1
  }
}

interface Harness {
  store: SquadStore
  host: SquadHost
  routing: SquadRouting
  squad: SquadSnapshot
  caps: SquadCaps & { routingConfidence: number }
  cards: RoutingCard[]
  moves: { cardId: string; status: string }[]
  claims: { cardId: string; chatId: string }[]
  asked: DecisionRequest[]
  jev: (req: DecisionRequest) => Promise<DecisionResult>
  /** Off by default: jobs are moved by hand. On, dispatch starts a chat. */
  dispatchOk: boolean
  /** The space takes Agent To Do cards on its own (not switched off, has git). */
  takesCards: boolean
  queueWhilePaused: boolean
  chats: Map<string, JobChatState>
  pr: JobPrState | null
  clock: number
}

let h: Harness

function card(id: string, status = 'agent-todo', over: Partial<RoutingCard> = {}): RoutingCard {
  return { id, status, title: `Card ${id}`, body: 'Do the thing.', labels: [], ...over }
}

/** Let Jev's promise and the routing that follows it settle. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  const db = openDb()
  const self = {
    store: new SquadStore(db as unknown as FamiliarDb),
    squad: {
      familiars: [
        familiar('pip', 'Keeps main green and your open PRs moving.'),
        familiar('orin', 'Keeps the board honest.')
      ],
      broken: [],
      removedBuiltIns: []
    },
    // No job starts on its own: pickup is driven by hand.
    caps: {
      maxDomains: 10,
      maxConcurrent: 0,
      allowanceUsdPerWeek: 5,
      quotaReserve: 0.8,
      maxTries: 3,
      routingConfidence: 0.67
    },
    cards: [] as RoutingCard[],
    moves: [] as { cardId: string; status: string }[],
    claims: [] as { cardId: string; chatId: string }[],
    asked: [] as DecisionRequest[],
    jev: async () => jevSays({ Pip: 0.9, Orin: 0.1 }),
    dispatchOk: false,
    takesCards: true,
    queueWhilePaused: false,
    chats: new Map<string, JobChatState>(),
    pr: null,
    clock: Date.parse('2026-11-21T10:00:00Z')
  } as unknown as Harness
  let chatN = 0
  let filedN = 0
  self.host = new SquadHost({
    store: self.store,
    squad: () => self.squad,
    caps: () => self.caps,
    space: (id) => (id === SPACE ? ENTRY : null),
    card: async (_s, id) => {
      const c = self.cards.find((x) => x.id === id)
      if (!c) return null
      return {
        id: c.id,
        title: c.title,
        body: c.body,
        ...(c.ref ? { ref: c.ref } : {}),
        ...(c.workstream ? { workstream: c.workstream } : {})
      }
    },
    // A hand-off lands in Agent To Do; a workstream gives it the next id, from 8.
    fileCard: async (_s, input) => {
      const n = ++filedN
      const ref = input.workstream ? `${input.workstream}-${7 + n}` : undefined
      const filed: RoutingCard = {
        id: `filed-${n}`,
        status: 'agent-todo',
        title: input.title,
        body: input.body,
        labels: input.labels ?? [],
        ...(input.workstream ? { workstream: input.workstream } : {}),
        ...(ref ? { ref } : {})
      }
      self.cards.push(filed)
      return {
        id: filed.id,
        title: filed.title,
        body: filed.body,
        ...(ref ? { ref } : {}),
        ...(input.workstream ? { workstream: input.workstream } : {})
      }
    },
    dispatch: async () =>
      self.dispatchOk
        ? {
            ok: true,
            chatId: `chat-${++chatN}`,
            agent: 'Claude Sonnet',
            brand: 'claude',
            worktree: true,
            prepared: { id: 'pip-x', branch: 'pip/x', path: '/wt/pip-x' },
            woke: false
          }
        : { ok: false, error: 'not in tests' },
    readChat: (id) => self.chats.get(id) ?? null,
    stopChat: () => {},
    prState: async () => self.pr,
    onJobState: (job, from) => self.routing.jobChanged(job, from),
    now: () => self.clock
  })
  self.routing = new SquadRouting({
    store: self.store,
    host: self.host,
    squad: () => self.squad,
    caps: () => self.caps,
    // A snapshot, like the real board: a move during a sweep does not change what it read.
    board: async (id) => {
      if (id === 'broken') throw new Error('no board')
      return id === SPACE ? self.cards.map((c) => ({ ...c })) : null
    },
    moveCard: async (_s, cardId, status) => {
      self.moves.push({ cardId, status })
      const c = self.cards.find((x) => x.id === cardId)
      if (c) c.status = status
    },
    claimCard: (_s, cardId, chatId) => self.claims.push({ cardId, chatId }),
    takesCards: () => self.takesCards,
    queueWhilePaused: () => self.queueWhilePaused,
    decide: (req) => {
      self.asked.push(req)
      return self.jev(req)
    }
  })
  h = self
})

const routeOf = (cardId: string): CardRoute | undefined =>
  h.store
    .listRoutes(undefined, SPACE)
    .filter((r) => r.cardId === cardId)
    .pop()
const viewOf = (cardId: string): SquadCardView | undefined =>
  h.routing.views(SPACE).find((v) => v.cardId === cardId)

describe('a space whose board cannot be read', () => {
  it('is recorded once, not on every sweep, and the others are still routed', async () => {
    const sink = vi.fn()
    setDiagnosticsSink(sink)
    try {
      h.cards.push(card('c1', 'agent-todo'))
      for (let i = 0; i < 3; i++) await h.routing.sweep(['broken', SPACE])
      expect(sink.mock.calls.filter(([r]) => r.data?.spaceId === 'broken')).toHaveLength(1)
      expect(routeOf('c1')).toBeDefined()
    } finally {
      setDiagnosticsSink(null)
    }
  })
})

describe('Jev question', () => {
  it('asks one choice over the outcome lines and ranks by probability', async () => {
    const { questions, keys } = routeQuestion(h.squad.familiars)
    const q = questions.familiar
    expect(q.type).toBe('choice')
    expect(q.type === 'choice' && q.criteria).toEqual({
      Pip: 'Keeps main green and your open PRs moving.',
      Orin: 'Keeps the board honest.'
    })
    const ranked = rankFromAnswers(jevSays({ Orin: 0.6, Pip: 0.4 }).answers, keys)
    expect(ranked).toEqual({ ranked: ['orin', 'pip'], confidence: 0.6 })
  })
})

describe('routing memory (U29)', () => {
  it('puts your past answers in the prompt as examples, mapped to the option you picked', async () => {
    const state = routeState(card('c2', 'agent-todo', { title: 'Bump vite', labels: ['deps'] }), [
      { title: 'Bump electron', workstream: 'WS9', labels: ['deps', 'build'], pick: 'Pip' },
      { title: 'Tidy the board', pick: 'Orin' }
    ])
    expect(state).toContain(
      '- Title: Bump electron | Workstream: WS9 | Labels: deps, build -> Pip\n- Title: Tidy the board -> Orin'
    )
    expect(state.indexOf('-> Orin')).toBeLessThan(state.indexOf('Title: Bump vite'))
    expect(routeState(card('c3'))).not.toContain('routed themselves')
  })

  it('routes a card like one you answered for without asking again', async () => {
    // Unsure on its own; sure once it has seen your answer for a similar card.
    h.jev = async (req) =>
      /Labels: deps -> Pip/.test(String(req.state))
        ? jevSays({ Pip: 0.9, Orin: 0.1 })
        : jevSays({ Orin: 0.55, Pip: 0.45 })
    h.cards.push(card('c1', 'agent-todo', { title: 'Bump electron', labels: ['deps'] }))
    await h.routing.sweep([SPACE])
    await settle()
    const ask = h.store.listAsks(['open'])[0]
    expect(String(h.asked[0].state)).not.toContain('routed themselves')
    await h.routing.answer(ask.id, 'pip')
    expect(routeOf('c1')).toMatchObject({ labels: ['deps'], by: 'you', familiar: 'pip' })

    h.cards.push(card('c2', 'agent-todo', { title: 'Bump vite', labels: ['deps'] }))
    await h.routing.sweep([SPACE])
    await settle()
    expect(String(h.asked[1].state)).toContain('- Title: Bump electron | Labels: deps -> Pip')
    expect(routeOf('c2')).toMatchObject({ state: 'claimed', familiar: 'pip', by: 'jev' })
    expect(h.store.listAsks(['open'])).toHaveLength(0)
  })

  it('shows the newest few of your answers, and only for Familiars that can take the card', async () => {
    for (let i = 0; i < ROUTING_EXAMPLES + 3; i++) {
      h.store.insertRoute({
        id: `r${i}`,
        spaceId: SPACE,
        cardId: `old-${i}`,
        title: `Old ${i}`,
        state: 'picked',
        familiar: i === 12 ? 'gone' : 'pip',
        by: i % 5 === 0 ? 'jev' : 'you',
        createdAt: i,
        updatedAt: i
      })
    }
    const answered = h.store.answeredRoutes(ROUTING_EXAMPLES)
    expect(answered).toHaveLength(ROUTING_EXAMPLES)
    expect(answered.every((r) => r.by === 'you')).toBe(true)
    expect(answered[0].title).toBe('Old 12')

    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const state = String(h.asked[0].state)
    expect(state).not.toContain('Old 12')
    expect(state).toContain('- Title: Old 11 -> Pip')
  })
})

describe('routing a card into Agent To Do', () => {
  it('claims it when Jev is sure, queues the job, and shows the reason', async () => {
    h.cards.push(card('c1', 'agent-todo', { labels: ['ui'], ref: 'WS9-4' }))
    await h.routing.sweep([SPACE])
    expect(routeOf('c1')?.state).toBe('routing')
    expect(viewOf('c1')?.route?.state).toBe('routing')
    await settle()

    const route = routeOf('c1')!
    expect(route).toMatchObject({ state: 'claimed', familiar: 'pip', by: 'jev', confidence: 0.9 })
    expect(route.reason).toContain('Routed to Pip (90% sure)')
    // The card's labels and workstream reach Jev.
    expect(String(h.asked[0].state)).toContain('Labels: ui')
    expect(String(h.asked[0].state)).toContain('Workstream: WS9-4')

    const job = h.store.getJob(route.jobId!)!
    expect(job).toMatchObject({ familiar: 'pip', cardId: 'c1', state: 'queued' })
    expect(viewOf('c1')).toMatchObject({
      familiar: { id: 'pip', name: 'Pip' },
      job: { state: 'queued' }
    })
  })

  it('routes each card once', async () => {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await h.routing.sweep([SPACE])
    await settle()
    await h.routing.sweep([SPACE])
    expect(h.asked).toHaveLength(1)
    expect(h.store.listRoutes(undefined, SPACE)).toHaveLength(1)
  })

  it('leaves the cards of a space Familiars are switched off in, until it is back on', async () => {
    h.takesCards = false
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(h.store.listRoutes()).toEqual([])
    expect(h.moves).toEqual([])

    h.takesCards = true
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip' })
  })

  it('leaves cards in other columns alone', async () => {
    h.cards.push(card('c1', 'todo'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(h.store.listRoutes()).toEqual([])
  })

  it('claims straight away when only one Familiar takes cards', async () => {
    h.squad.familiars[1] = { ...h.squad.familiars[1], triggers: [{ schedule: 'mon 09:00' }] }
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(h.asked).toHaveLength(0)
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip', by: 'sole' })
  })

  it('waits unrouted while nobody takes cards, then routes when a Familiar switches on', async () => {
    h.squad.familiars = h.squad.familiars.map((f) => ({ ...f, on: false }))
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'unrouted' })

    h.squad.familiars = h.squad.familiars.map((f) => ({ ...f, on: true }))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip' })
  })
})

describe('the ask-once fallback (R10)', () => {
  it('raises one route ask with the top two when Jev is unsure, and waits', async () => {
    h.jev = async () => jevSays({ Orin: 0.55, Pip: 0.45 })
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    await h.routing.sweep([SPACE])
    await settle()

    const asks = h.store.listAsks(['open'])
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({
      familiar: null,
      raisedBy: 'host',
      ask: {
        kind: 'route',
        spaceId: SPACE,
        cardId: 'c1',
        title: 'Card c1',
        options: ['orin', 'pip']
      }
    })
    expect(routeOf('c1')).toMatchObject({ state: 'asked', askId: asks[0].id })
    expect(h.store.listJobs()).toEqual([])
    expect(viewOf('c1')?.options?.map((o) => o.name)).toEqual(['Orin', 'Pip'])
  })

  it('claims with your answer and keeps it for routing memory', async () => {
    h.jev = async () => jevSays({ Orin: 0.55, Pip: 0.45 })
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const ask = h.store.listAsks(['open'])[0]

    await h.routing.answer(ask.id, 'pip')

    expect(h.store.getAsk(ask.id)?.state).toBe('done')
    expect(routeOf('c1')).toMatchObject({
      state: 'claimed',
      familiar: 'pip',
      by: 'you',
      options: ['orin', 'pip']
    })
    expect(h.store.listJobs()[0]).toMatchObject({ familiar: 'pip', cardId: 'c1' })
    await expect(h.routing.answer(ask.id, 'orin')).rejects.toThrow(/already done/)
  })

  it('asks when Jev is unavailable', async () => {
    h.jev = async () => {
      throw new DecisionUnavailableError([])
    }
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'asked' })
    expect(routeOf('c1')?.reason).toContain('Jev is unavailable')
  })

  it('leaves a card you dismissed the ask for unrouted, without asking again', async () => {
    h.jev = async () => jevSays({ Orin: 0.55, Pip: 0.45 })
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const ask = h.store.listAsks(['open'])[0]
    await expect(h.host.actOnAsk(ask.id, 'do')).rejects.toThrow(/Pick the Familiar/)
    await h.host.actOnAsk(ask.id, 'dismiss')

    await h.routing.sweep([SPACE])
    await settle()
    await h.routing.sweep([SPACE])
    expect(routeOf('c1')).toMatchObject({ state: 'unrouted' })
    expect(h.store.listAsks()).toHaveLength(1)
  })
})

describe('pickup and leaving the column', () => {
  it('moves a claimed card to In Progress once its job starts', async () => {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const route = routeOf('c1')!
    await h.routing.sweep([SPACE])
    expect(h.moves).toEqual([])

    h.store.updateJob(route.jobId!, { state: 'running', startedAt: Date.now() })
    await h.routing.sweep([SPACE])

    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-progress' }])
    expect(routeOf('c1')?.state).toBe('picked')
    // The sweep that moved it doesn't route it again from its stale read.
    await settle()
    expect(h.store.listRoutes(undefined, SPACE)).toHaveLength(1)
    expect(h.store.listAsks()).toEqual([])
    expect(viewOf('c1')).toMatchObject({ familiar: { id: 'pip' }, job: { state: 'running' } })
  })

  it('withdraws the queued job and the open ask when the card is dragged out', async () => {
    h.cards.push(card('c1'), card('c2'))
    h.jev = async (req) =>
      String(req.state).includes('Card c2')
        ? jevSays({ Orin: 0.5, Pip: 0.5 })
        : jevSays({ Pip: 0.9, Orin: 0.1 })
    await h.routing.sweep([SPACE])
    await settle()
    expect(h.store.listJobs()).toHaveLength(1)
    expect(h.store.listAsks(['open'])).toHaveLength(1)

    h.cards.forEach((c) => (c.status = 'todo'))
    await h.routing.sweep([SPACE])

    expect(h.store.listJobs()).toEqual([])
    expect(h.store.listAsks(['open'])).toEqual([])
    expect(routeOf('c1')?.state).toBe('cancelled')
    expect(routeOf('c2')?.state).toBe('cancelled')
    expect(viewOf('c1')).toBeUndefined()
  })

  it('drops a Jev answer that lands after the card left', async () => {
    let answer!: (r: DecisionResult) => void
    h.jev = () => new Promise((r) => (answer = r))
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    h.cards[0].status = 'todo'
    await h.routing.sweep([SPACE])
    answer(jevSays({ Pip: 0.9, Orin: 0.1 }))
    await settle()
    expect(routeOf('c1')?.state).toBe('cancelled')
    expect(h.store.listJobs()).toEqual([])
  })
})

describe('handing a card over by drag (R9)', () => {
  it('moves a card into Agent To Do and claims it for the Familiar you dropped it on', async () => {
    h.cards.push(card('c1', 'todo'))
    await h.routing.assign(SPACE, ['c1'], 'orin')
    await h.routing.sweep([SPACE])
    await settle()

    expect(h.moves).toEqual([{ cardId: 'c1', status: 'agent-todo' }])
    expect(h.asked).toEqual([])
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'orin', by: 'you' })
    expect(h.store.listRoutes(undefined, SPACE)).toHaveLength(1)
  })

  it("overrides Jev's pick on a card already routed", async () => {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const first = routeOf('c1')!

    await h.routing.assign(SPACE, ['c1'], 'orin')

    expect(h.store.getRoute(first.id)?.state).toBe('cancelled')
    expect(h.store.getJob(first.jobId!)).toBeNull()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'orin' })
    expect(h.store.listJobs()).toHaveLength(1)
  })

  it('refuses a card whose job is under way, and a switched-off Familiar', async () => {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    h.store.updateJob(routeOf('c1')!.jobId!, { state: 'running', startedAt: Date.now() })
    await expect(h.routing.assign(SPACE, ['c1'], 'orin')).rejects.toThrow(/Pip is already working/)

    h.squad.familiars[1] = { ...h.squad.familiars[1], on: false }
    await expect(h.routing.assign(SPACE, ['c1'], 'orin')).rejects.toThrow(/switched off/)
  })
})

describe('the card follows its job (R27, U17)', () => {
  /** Route c1 to Pip, then start its job by hand. */
  async function pickedUp(): Promise<Job> {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    const id = routeOf('c1')!.jobId!
    h.store.updateJob(id, { state: 'running', startedAt: Date.now(), chatId: 'chat-1' })
    await h.routing.sweep([SPACE])
    h.moves.length = 0
    return h.store.getJob(id)!
  }

  /** Move a job as the host would, telling routing. */
  function become(job: Job, patch: Parameters<SquadStore['updateJob']>[1]): Job {
    const next = h.store.updateJob(job.id, patch)!
    h.routing.jobChanged(next, job.state)
    return next
  }

  it('moves to In Review when the PR opens, keeping the avatar and the PR', async () => {
    const job = await pickedUp()
    become(job, {
      state: 'in-review',
      prUrl: 'https://github.com/acme/app/pull/12',
      prState: 'open'
    })
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-review' }])
    expect(viewOf('c1')).toMatchObject({
      familiar: { id: 'pip' },
      job: { state: 'in-review', prUrl: 'https://github.com/acme/app/pull/12' }
    })
  })

  it('moves to Done on your merge, and stays put when the PR closes unmerged', async () => {
    const job = await pickedUp()
    const review = become(job, { state: 'in-review', prUrl: 'https://x/pull/1', prState: 'open' })
    become(review, { state: 'done', prState: 'merged' })
    expect(h.moves.at(-1)).toEqual({ cardId: 'c1', status: 'done' })

    h.moves.length = 0
    become(review, { state: 'done', prState: 'closed' })
    expect(h.moves).toEqual([])
  })

  it('moves to In Review when the job finishes without a PR, naming its branch', async () => {
    const job = await pickedUp()
    become(job, { state: 'done', endedAt: Date.now() })
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-review' }])
    expect(viewOf('c1')?.job).toMatchObject({ state: 'done', branch: job.branch })
    expect(viewOf('c1')?.job?.prUrl).toBeUndefined()
  })

  it('moves directly to In Review (V11 — checks run in-place)', async () => {
    const job = await pickedUp()
    become(job, { state: 'in-review', prUrl: 'https://x/pull/1', prState: 'open' })
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-review' }])
  })

  it('a finish without a PR moves directly to In Review too', async () => {
    const job = await pickedUp()
    become(job, { state: 'done', endedAt: Date.now() })
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-review' }])
  })

  it('a job Verify sends back goes back to In Progress with verifyFailure and dedicated verifyTries (K48, SH10)', async () => {
    const job = await pickedUp()
    become(job, { state: 'in-review', prUrl: 'https://x/pull/1', prState: 'open' })
    h.moves.length = 0
    h.host.verifyFailed(job.id, 'Checks failed: 1 of 2 (verify, 3s).\n✗ lint')
    const back = h.store.getJob(job.id)!
    expect(back).toMatchObject({
      state: 'queued',
      tries: 0,
      verifyTries: 1,
      prUrl: 'https://x/pull/1',
      waitReason: 'Checks failed — retrying (attempt 2/3)'
    })
    expect(back.verifyFailure).toMatchObject({
      source: 'local',
      digest: expect.stringContaining('✗ lint')
    })
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-progress' }])
  })

  it('a job out of verifyTries on failed checks is stuck, with the three ways out (K49, SH10)', async () => {
    const job = await pickedUp()
    const review = become(job, { state: 'in-review', prUrl: 'https://x/pull/1', verifyTries: 2 })
    h.moves.length = 0
    h.host.verifyFailed(review.id, 'Checks failed: 1 of 1 (verify, 1s).')
    expect(h.store.getJob(job.id)).toMatchObject({ state: 'stuck', verifyTries: 3 })
    expect(h.store.openAsksFor(job.id, 'stuck')).toHaveLength(1)
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'agent-todo' }])
  })

  it('a stuck job brings its card back to Agent To Do, held with a note and the ask', async () => {
    const job = await pickedUp()
    const ask = h.host.fileAsk(job.id, { kind: 'stuck', note: 'Lint keeps failing' }, 'host')
    become(job, { state: 'stuck', waitReason: 'Lint failed', tries: 3 })

    expect(h.moves).toEqual([{ cardId: 'c1', status: 'agent-todo' }])
    expect(routeOf('c1')).toMatchObject({ state: 'stuck', askId: ask.id, familiar: 'pip' })
    // Held: not routed again.
    await h.routing.sweep([SPACE])
    await settle()
    expect(h.store.listRoutes(undefined, SPACE)).toHaveLength(1)
    expect(h.asked).toHaveLength(1)
    const view = viewOf('c1')!
    expect(view).toMatchObject({ familiar: { id: 'pip' }, job: { state: 'stuck' } })
    expect(view.route?.reason).toMatch(/hint and retry, take over, or move the card to To Do/)
  })

  it('a hinted retry claims the card again, and picks it up once the job runs', async () => {
    const job = await pickedUp()
    const stuck = become(job, { state: 'stuck' })
    h.moves.length = 0
    const queued = become(stuck, { state: 'queued', tries: 0, hint: 'Try the other config' })
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', reason: 'Retrying with your hint' })
    await h.routing.sweep([SPACE])
    expect(h.moves).toEqual([])

    become(queued, { state: 'running' })
    await h.routing.sweep([SPACE])
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-progress' }])
    expect(routeOf('c1')?.state).toBe('picked')
  })

  it('Move to To Do sends it back to you and closes the ask', async () => {
    const job = await pickedUp()
    const ask = h.host.fileAsk(job.id, { kind: 'stuck', note: 'Stuck' }, 'host')
    become(job, { state: 'stuck' })
    await h.routing.moveStuckToTodo(job.id)

    expect(h.moves.at(-1)).toEqual({ cardId: 'c1', status: 'todo' })
    expect(h.store.getAsk(ask.id)?.state).toBe('done')
    expect(routeOf('c1')?.state).toBe('cancelled')
    expect(viewOf('c1')?.familiar).toBeUndefined()
    expect(viewOf('c1')?.job).toBeUndefined()
  })

  it('Take over moves a stuck card to In Progress, checked out to the job chat (U14)', async () => {
    const job = await pickedUp()
    const stuck = become(job, { state: 'stuck', chatId: 'chat-9' })
    expect(routeOf('c1')?.state).toBe('stuck')
    h.moves.length = 0
    become(stuck, { state: 'taken-over' })

    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-progress' }])
    expect(h.claims).toEqual([{ cardId: 'c1', chatId: 'chat-9' }])
    expect(routeOf('c1')?.state).toBe('cancelled')
    // It isn't routed again, and the board shows no squad chip's route on it.
    await h.routing.sweep([SPACE])
    expect(h.moves).toHaveLength(1)
  })

  it('dragging a stuck card out of the column counts as your answer', async () => {
    const job = await pickedUp()
    const ask = h.host.fileAsk(job.id, { kind: 'stuck', note: 'Stuck' }, 'host')
    become(job, { state: 'stuck' })
    h.cards[0].status = 'todo'
    await h.routing.sweep([SPACE])
    expect(h.store.getAsk(ask.id)?.state).toBe('done')
    expect(routeOf('c1')?.state).toBe('cancelled')
  })

  it('jobs without a card never touch the board (R30)', async () => {
    const job = await h.host.startJob({ familiar: 'pip', spaceId: SPACE, message: 'Fix CI' })
    h.store.updateJob(job.id, { state: 'running', startedAt: Date.now() })
    become({ ...job, state: 'running' }, { state: 'in-review', prUrl: 'https://x/pull/2' })
    become({ ...job, state: 'running' }, { state: 'stuck' })
    expect(h.moves).toEqual([])
    expect(h.store.listRoutes()).toEqual([])
  })

  it('end to end: Agent To Do → In Progress → In Review → your merge → Done', async () => {
    h.caps.maxConcurrent = 1
    h.dispatchOk = true
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    await h.host.pump()
    await h.routing.sweep([SPACE])
    expect(h.moves).toEqual([{ cardId: 'c1', status: 'in-progress' }])

    h.chats.set('chat-1', {
      report: { status: 'done', reply: 'Done: https://github.com/acme/app/pull/12' },
      costUsd: 0,
      lastReply: null
    })
    h.pr = 'open'
    await h.host.pump()
    await h.host.pollReviews()
    expect(h.moves.at(-1)).toEqual({ cardId: 'c1', status: 'in-review' })
    expect(viewOf('c1')?.job).toMatchObject({ state: 'in-review' })

    h.pr = 'merged'
    h.clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(h.moves.map((m) => m.status)).toEqual(['in-progress', 'in-review', 'done'])
  })

  it('end to end: three failed tries go stuck, back in Agent To Do with an ask', async () => {
    h.caps.maxConcurrent = 1
    h.dispatchOk = true
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    await h.host.pump()
    await h.routing.sweep([SPACE])
    for (let n = 1; n <= 3; n++) {
      h.chats.set(`chat-${n}`, {
        report: { status: 'failed', error: `Tests failed (${n})` },
        costUsd: 0,
        lastReply: null
      })
      await h.host.pump()
    }
    const [job] = h.store.listJobs()
    expect(job).toMatchObject({ state: 'stuck', tries: 3 })
    expect(h.moves.map((m) => m.status)).toEqual(['in-progress', 'agent-todo'])
    const asks = h.store.listAsks(['open'])
    expect(asks.map((a) => a.ask.kind)).toEqual(['stuck'])
    expect(routeOf('c1')).toMatchObject({ state: 'stuck', askId: asks[0].id })

    await h.routing.sweep([SPACE])
    await settle()
    expect(h.store.listJobs()).toHaveLength(1)
  })
})

describe('hand-offs between Familiars (R32–R34)', () => {
  /** Route `id` with Jev's `pick`, then run its job in `chat`. */
  async function working(id: string, pick: Record<string, number>, chat: string): Promise<Job> {
    h.jev = async () => jevSays(pick)
    await h.routing.sweep([SPACE])
    await settle()
    const jobId = routeOf(id)!.jobId!
    h.store.updateJob(jobId, { state: 'running', startedAt: h.clock, chatId: chat })
    await h.routing.sweep([SPACE])
    return h.store.getJob(jobId)!
  }

  it('a Pip job files a card that routes to Orin, with provenance and the origin summary', async () => {
    h.cards.push(
      card('c1', 'agent-todo', { title: 'Dock tab overflow', ref: 'WS9-4', workstream: 'WS9' })
    )
    const pip = await working('c1', { Pip: 0.9, Orin: 0.1 }, 'chat-1')
    h.chats.set('chat-1', {
      report: { status: 'running' },
      costUsd: 0,
      lastReply: 'Overflow scrolls now. The acceptance criteria never said what wraps.'
    })

    const out = await h.host.fileHandoff(pip.id, {
      title: 'Acceptance criteria for dock tab overflow',
      body: 'Say what wraps and what scrolls.'
    })
    expect('filed' in out && out.card).toMatchObject({ id: 'filed-1', ref: 'WS9-8' })
    // It joined the origin card's workstream, and the filing job's checkpoint is fresh.
    expect(h.cards.find((c) => c.id === 'filed-1')).toMatchObject({
      status: 'agent-todo',
      workstream: 'WS9'
    })
    expect(h.store.getJob(pip.id)?.checkpoint?.summary).toMatch(/never said what wraps/)

    // Routed like any card: Jev, not Pip, picks Orin.
    const orin = await working('filed-1', { Orin: 0.9, Pip: 0.1 }, 'chat-2')
    expect(routeOf('filed-1')).toMatchObject({ familiar: 'orin', by: 'jev' })
    expect(viewOf('filed-1')?.filedBy).toEqual({
      familiar: { id: 'pip', name: 'Pip', avatar: { species: 'frog', color: 'orange' } },
      from: 'WS9-4',
      chatId: 'chat-1'
    })
    expect(orin.brief).toContain('## Where this card came from')
    expect(orin.brief).toContain('Pip filed it while working WS9-4. Where that job had got to:')
    expect(orin.brief).toContain('The acceptance criteria never said what wraps.')
    expect(orin.brief).toContain('hand-offs go one deep')
  })

  it('a second-level hand-off becomes an ask, and files on your OK', async () => {
    h.cards.push(card('c1', 'agent-todo', { ref: 'WS9-4', workstream: 'WS9' }))
    const pip = await working('c1', { Pip: 0.9, Orin: 0.1 }, 'chat-1')
    await h.host.fileHandoff(pip.id, { title: 'Criteria', body: 'Write them.' })
    const orin = await working('filed-1', { Orin: 0.9, Pip: 0.1 }, 'chat-2')

    const out = await h.host.fileHandoff(orin.id, {
      title: 'Back to code',
      body: 'One more fix.',
      labels: ['ui']
    })
    expect('asked' in out && out.asked).toMatchObject({
      familiar: 'orin',
      state: 'open',
      ask: {
        kind: 'handoff',
        jobId: orin.id,
        title: 'Back to code',
        from: 'WS9-8',
        workstream: 'WS9'
      }
    })
    // Nothing reached the board.
    expect(h.cards.map((c) => c.id)).toEqual(['c1', 'filed-1'])

    const ask = 'asked' in out ? out.asked : null
    await h.host.actOnAsk(ask!.id, 'do')
    expect(h.store.getAsk(ask!.id)?.state).toBe('done')
    expect(h.store.handoffForCard(SPACE, 'filed-2')).toMatchObject({
      familiar: 'orin',
      from: 'WS9-8',
      depth: 2
    })
    expect(h.cards.find((c) => c.id === 'filed-2')).toMatchObject({
      status: 'agent-todo',
      labels: ['ui']
    })
  })

  it("a message job's hand-off names the job, and an untouched card shows no provenance", async () => {
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(viewOf('c1')?.filedBy).toBeUndefined()

    const job = await h.host.startJob({
      familiar: 'pip',
      spaceId: SPACE,
      message: 'Look at the flaky test'
    })
    const out = await h.host.fileHandoff(job.id, { title: 'Triage the flake', body: '' })
    expect('filed' in out && out.filed).toMatchObject({
      from: '"Look at the flaky test"',
      depth: 1
    })
    await expect(h.host.fileHandoff(job.id, { title: '  ', body: 'x' })).rejects.toThrow(
      /needs a title/
    )
  })
})

describe('routing a message from the Hub chat (R12)', () => {
  it('sends it to Jev as a message, and takes a sure pick', async () => {
    const route = await h.routing.routeMessage('Why is main red?')
    expect(route).toEqual({ familiar: 'pip', by: 'jev', confidence: 0.9 })
    const q = h.asked[0].questions.familiar
    expect(q.type === 'choice' && q.instructions).toContain('sent the message below')
    expect(h.asked[0].state).toBe('Why is main red?')
  })

  it('offers the two best when Jev is unsure', async () => {
    h.jev = async () => jevSays({ Pip: 0.4, Orin: 0.6 })
    expect(await h.routing.routeMessage('Tidy up?')).toEqual({ options: ['orin', 'pip'] })
  })

  it('needs no Jev for a lone Familiar, whatever its triggers', async () => {
    h.squad.familiars = [familiar('orin', 'Keeps the board honest.', { triggers: [] })]
    expect(await h.routing.routeMessage('Plan my day')).toEqual({ familiar: 'orin', by: 'sole' })
    expect(h.asked).toHaveLength(0)
  })

  it('says so when no Familiar is on', async () => {
    h.squad.familiars = h.squad.familiars.map((f) => ({ ...f, on: false }))
    expect(await h.routing.routeMessage('Anyone?')).toEqual({
      error: 'No Familiar is switched on.'
    })
  })
})

describe("a Familiar's jobs and asks, for its thread (R23, R25)", () => {
  it('lists a Familiar’s jobs newest first', async () => {
    h.clock += 1
    await h.host.startJob({ familiar: 'pip', spaceId: SPACE, message: 'First' })
    h.clock += 1
    await h.host.startJob({ familiar: 'orin', spaceId: SPACE, message: 'Other' })
    h.clock += 1
    await h.host.startJob({ familiar: 'pip', spaceId: SPACE, message: 'Second' })
    expect(h.host.jobsOf('pip').map((j) => j.title)).toEqual(['Second', 'First'])
  })
})

describe('dependency order (WS37-28)', () => {
  /** A chain: c3 depends on c2, c2 on c1. */
  function chain(): void {
    h.cards.push(
      card('c1', 'agent-todo', { ref: 'WS9-1' }),
      card('c2', 'agent-todo', { ref: 'WS9-2', dependsOn: ['c1'] }),
      card('c3', 'agent-todo', { ref: 'WS9-3', dependsOn: ['c2'] })
    )
  }
  const done = (id: string): void => {
    h.cards.find((c) => c.id === id)!.status = 'done'
  }
  const queuedCards = (): (string | undefined)[] =>
    h.store.listJobs(['queued']).map((j) => j.cardId)

  it('routes a chain one card at a time, each once the card before it is Done', async () => {
    chain()
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip' })
    expect(routeOf('c2')).toMatchObject({ state: 'waiting' })
    expect(routeOf('c2')!.reason).toBe('Waiting on WS9-1: it routes once that card is Done.')
    expect(routeOf('c3')!.reason).toContain('Waiting on WS9-2')
    expect(viewOf('c2')?.route?.state).toBe('waiting')
    // Jev is only asked about the card that's ready.
    expect(h.asked).toHaveLength(1)
    expect(queuedCards()).toEqual(['c1'])

    done('c1')
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c2')).toMatchObject({ state: 'claimed' })
    expect(routeOf('c3')).toMatchObject({ state: 'waiting' })

    done('c2')
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c3')).toMatchObject({ state: 'claimed' })
    expect(h.asked).toHaveLength(3)
  })

  it('counts a dependency that is gone from the board as Done', async () => {
    h.cards.push(card('c1', 'agent-todo', { dependsOn: ['deleted'] }))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed' })
  })

  it('queues ready cards in board order, whichever Jev answers first', async () => {
    // The first card's answer is the slowest.
    const delay: Record<string, number> = { 'Card r1': 15, 'Card r2': 5, 'Card r3': 0 }
    h.jev = (req) => {
      const title = /Title: (.*)/.exec(String(req.state))![1]
      return new Promise((r) => setTimeout(() => r(jevSays({ Pip: 0.9, Orin: 0.1 })), delay[title]))
    }
    h.cards.push(card('r1'), card('r2'), card('r3'))
    await h.routing.sweep([SPACE])
    await vi.waitFor(() => expect(queuedCards()).toEqual(['r1', 'r2', 'r3']))
  })

  it('holds cards that depend on each other in a cycle, naming the loop', async () => {
    h.cards.push(
      card('a', 'agent-todo', { ref: 'WS9-1', dependsOn: ['b'] }),
      card('b', 'agent-todo', { ref: 'WS9-2', dependsOn: ['a'] })
    )
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('a')).toMatchObject({ state: 'waiting' })
    expect(routeOf('a')!.reason).toBe(
      'WS9-1 → WS9-2 → WS9-1 depend on each other in a cycle. Remove one of those dependencies to let them route.'
    )
    expect(h.asked).toHaveLength(0)

    // You remove one dependency: the loop is broken and the free card routes.
    h.cards.find((c) => c.id === 'a')!.dependsOn = []
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('a')).toMatchObject({ state: 'claimed' })
    expect(routeOf('b')!.reason).toContain('Waiting on WS9-1')
  })

  it('sends a claimed card back to waiting when a dependency is added before its job starts', async () => {
    h.cards.push(card('c1', 'todo', { ref: 'WS9-1' }), card('c2'))
    await h.routing.sweep([SPACE])
    await settle()
    const jobId = routeOf('c2')!.jobId!
    expect(h.store.getJob(jobId)).toMatchObject({ state: 'queued' })

    h.cards.find((c) => c.id === 'c2')!.dependsOn = ['c1']
    await h.routing.sweep([SPACE])
    expect(routeOf('c2')).toMatchObject({ state: 'waiting' })
    expect(routeOf('c2')!.jobId).toBeUndefined()
    expect(h.store.getJob(jobId)).toBeNull()
  })

  it('closes the route ask when a dependency is added while it waits on you', async () => {
    h.jev = async () => jevSays({ Orin: 0.55, Pip: 0.45 })
    h.cards.push(card('c1', 'todo'), card('c2'))
    await h.routing.sweep([SPACE])
    await settle()
    const askId = routeOf('c2')!.askId!
    expect(h.store.getAsk(askId)?.state).toBe('open')

    h.cards.find((c) => c.id === 'c2')!.dependsOn = ['c1']
    await h.routing.sweep([SPACE])
    expect(routeOf('c2')).toMatchObject({ state: 'waiting' })
    expect(h.store.getAsk(askId)?.state).toBe('dismissed')
  })

  it('a dropped card waits on its dependencies, then goes to the Familiar you dropped it on', async () => {
    h.cards.push(card('c1', 'todo', { ref: 'WS9-1' }), card('c2', 'todo', { dependsOn: ['c1'] }))
    await h.routing.assign(SPACE, ['c1', 'c2'], 'orin')
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'orin' })
    expect(routeOf('c2')).toMatchObject({ state: 'waiting', familiar: 'orin', by: 'you' })
    expect(routeOf('c2')!.reason).toBe(
      'Waiting on WS9-1: it routes once that card is Done. Then it goes to Orin, as you asked.'
    )
    expect(h.cards.map((c) => c.status)).toEqual(['agent-todo', 'agent-todo'])

    await h.routing.sweep([SPACE])
    done('c1')
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c2')).toMatchObject({ state: 'claimed', familiar: 'orin', by: 'you' })
    expect(h.asked).toHaveLength(0)
  })
})

describe('queueWhilePaused & cancelled jobs (WS52-2, SH3, SH4)', () => {
  it('skips paused Familiars and returns [] when squad is paused while queueWhilePaused is off', async () => {
    h.host.pause()
    expect(h.routing.candidates()).toEqual([])

    // Automatic sweep leaves Agent To Do cards cleanly untouched (no route, no parked job).
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toBeUndefined()
    expect(h.store.listJobs()).toHaveLength(0)

    // Resuming lets the next sweep route the waiting card.
    h.host.resume()
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip' })
    expect(h.store.listJobs()).toHaveLength(1)
  })

  it('excludes only the paused Familiar from candidates, while explicit drags still work', async () => {
    h.host.pause('pip')
    expect(h.routing.candidates().map((f) => f.id)).toEqual(['orin'])

    // Explicit user drag onto the paused Familiar still claims the card.
    h.cards.push(card('c1', 'todo'))
    await h.routing.assign(SPACE, ['c1'], 'pip')
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip', by: 'you' })
    expect(h.store.listJobs()).toHaveLength(1)
  })

  it('queues cards while paused when queueWhilePaused is turned on', async () => {
    h.queueWhilePaused = true
    h.host.pause()
    expect(h.routing.candidates().map((f) => f.id)).toEqual(['pip', 'orin'])

    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    expect(routeOf('c1')).toMatchObject({ state: 'claimed', familiar: 'pip' })
    expect(h.store.listJobs()).toHaveLength(1)
  })

  it('moves a started parked card job back to todo when cancelled', async () => {
    h.caps.maxConcurrent = 2
    h.dispatchOk = true
    h.cards.push(card('c1'))
    await h.routing.sweep([SPACE])
    await settle()
    await h.host.pump()
    await h.routing.sweep([SPACE])
    expect(h.cards[0].status).toBe('in-progress')

    const [j] = h.store.listJobs()
    h.host.pause()
    expect(h.store.getJob(j.id)?.state).toBe('parked')

    expect(h.host.cancelJob(j.id)).toBe(true)
    expect(h.store.getJob(j.id)?.state).toBe('cancelled')
    expect(h.cards[0].status).toBe('todo')
    expect(h.store.listAsks(['open'])).toHaveLength(0)
  })
})

describe('routeByJev timeout safety (WS52-4)', () => {
  it('passes at least SQUAD_ROUTE_MIN_TIMEOUT_MS (15s) to decide so Jev slow-mode does not time out', async () => {
    const requests: DecisionRequest[] = []
    const decide = async (req: DecisionRequest): Promise<DecisionResult> => {
      requests.push(req)
      return jevSays({ Pip: 0.9, Orin: 0.1 })
    }
    const candidates = [
      familiar('pip', 'Keeps main green.'),
      familiar('orin', 'Keeps the board honest.')
    ]

    await routeByJev(decide, card('c1'), candidates)
    expect(requests[0].timeoutMs).toBe(SQUAD_ROUTE_MIN_TIMEOUT_MS)
    expect(requests[0].timeoutMs).toBeGreaterThanOrEqual(15_000)

    // Clamps smaller configured timeouts up to SQUAD_ROUTE_MIN_TIMEOUT_MS
    await routeByJev(decide, card('c2'), candidates, [], { timeoutMs: 1_500 })
    expect(requests[1].timeoutMs).toBe(SQUAD_ROUTE_MIN_TIMEOUT_MS)

    // Preserves larger configured timeouts
    await routeByJev(decide, card('c3'), candidates, [], { timeoutMs: 25_000 })
    expect(requests[2].timeoutMs).toBe(25_000)
  })
})
