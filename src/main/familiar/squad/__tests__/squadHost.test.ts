import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HUB_JOB_SPACE,
  type Familiar,
  type Job,
  type JobPrState,
  type JobState,
  type SquadSnapshot
} from '../../../../shared/familiar/squad'
import { setDiagnosticsSink } from '../../../diagnostics/record'
import type { ProviderUsageSnapshot } from '../../../../shared/providerUsage'
import type { FamiliarsSkip, SpaceEntry } from '../../../../shared/spaces'
import type {
  HubDispatchInput,
  HubDispatchOutcome,
  HubJobDispatchInput
} from '../../../kleron-tools/hub'
import type { BriefAttention } from '../crossSpaceBrief'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import type { FamiliarDb } from '../SquadStore'
import {
  LOST_AFTER_MS,
  PR_POLL_MS,
  SquadHost,
  VERIFY_DIGEST_MAX,
  findPrUrl,
  resolveJobModel,
  weekStart,
  type JobChatState,
  type PrFailedCheck,
  type PrStateInfo,
  type SquadCaps,
  type SquadHostDeps
} from '../SquadHost'
import {
  CI_LOG_TAIL_MAX,
  extractFailedRunIds,
  formatCiDigest,
  parsePrViewOutput
} from '../squadReviews'
import { ABOUT_YOU_MAX_CHARS, SquadAboutYou } from '../aboutYou'
import { SquadRoster } from '../SquadRoster'
import { jobPrompt } from '../jobBrief'
import { SquadStore } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

/** The real squad SQL on node:sqlite (better-sqlite3 is built for Electron's ABI). */
function openDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return db
}

function familiar(id: string, over: Partial<Familiar> = {}): Familiar {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    avatar: { species: 'frog', color: 'orange' },
    outcome: `${id} keeps things moving.`,
    on: true,
    triggers: ['agent-todo'],
    agent: null,
    playbook: `# Playbook\n\n${id} works carefully.`,
    ...over
  }
}

const SPACE: SpaceEntry = {
  id: 'space-1',
  name: 'Kleron',
  kind: 'project',
  location: { type: 'local', path: '/projects/kleron' }
} as SpaceEntry

const NOW = Date.parse('2026-11-21T10:00:00Z')
let clock = NOW

interface Harness {
  db: DatabaseSync
  store: SquadStore
  host: SquadHost
  squad: SquadSnapshot
  caps: SquadCaps
  dispatched: HubDispatchInput[]
  hubDispatched: HubJobDispatchInput[]
  /** The live spaces' chats waiting on a prompt. */
  attention: BriefAttention[]
  chats: Map<string, JobChatState>
  stopped: string[]
  /** Chats whose session Take over ended, and worktrees it handed back. */
  ended: string[]
  released: string[]
  usage: Map<string, ProviderUsageSnapshot>
  /** What Send and Delete ran. */
  acted: { kind: 'post' | 'remove'; jobId: string; target: unknown; draft?: string }[]
  /** Each job's PR on GitHub, as the poll reads it. */
  prs: Map<string, JobPrState | PrStateInfo>
  prReads: number
  /** Optional custom CI failure digest fetcher for `SquadReviews` tests. */
  prCiDigest?: (job: Job, failedChecks: readonly PrFailedCheck[]) => Promise<string>
  /** Every state change, as `from>to`. */
  transitions: string[]
  dispatchResult: (input: HubDispatchInput) => HubDispatchOutcome
  /** card-1's workstream integration branch. */
  cardBase?: string
  /** Every card git metadata write (branch / prUrl auto-capture). */
  cardUpdates: { spaceId: string; cardId: string; patch: { branch?: string; prUrl?: string } }[]
  /** When set, `updateCard` rejects with this error to verify non-blocking behavior. */
  cardUpdateError?: Error
  /** Shared owner preferences (`you.md`); unset, the host has none. */
  aboutYou?: SquadAboutYou
  /** Playbook editor bridge (`SquadRoster`); unset, the host has none. */
  playbooks?: SquadRoster
  /** What Smart Routing picks; unset, the host has no router. */
  routeModel?: SquadHostDeps['routeModel']
  /** Why automatic runs skip SPACE; unset, they run there. */
  skip?: FamiliarsSkip | null
  make(): SquadHost
}

let h: Harness

function harness(db = openDb()): Harness {
  let chatN = 0
  const self: Harness = {
    db,
    store: new SquadStore(db as unknown as FamiliarDb),
    host: null as unknown as SquadHost,
    squad: { familiars: [familiar('pip'), familiar('orin')], broken: [], removedBuiltIns: [] },
    caps: {
      maxDomains: 10,
      maxConcurrent: 2,
      allowanceUsdPerWeek: 5,
      quotaReserve: 0.8,
      maxTries: 3
    },
    dispatched: [],
    hubDispatched: [],
    attention: [],
    chats: new Map(),
    stopped: [],
    ended: [],
    released: [],
    usage: new Map(),
    acted: [],
    prs: new Map(),
    prReads: 0,
    transitions: [],
    cardUpdates: [],
    dispatchResult: (input) => {
      const wt = typeof input.worktree === 'object' ? input.worktree : null
      const branch = wt?.branch ?? 'none'
      const id = branch.replace(/\//g, '-')
      return {
        ok: true,
        chatId: `chat-${++chatN}`,
        agent: 'Claude Sonnet',
        brand: 'claude',
        worktree: true,
        prepared: { id, branch, path: wt?.path ?? `/projects/kleron/.claude/worktrees/${id}` },
        woke: false
      }
    },
    make() {
      const deps: SquadHostDeps = {
        store: self.store,
        squad: () => self.squad,
        caps: () => self.caps,
        space: (id) => (id === SPACE.id ? SPACE : null),
        familiarsSkip: async () => self.skip ?? null,
        card: async (_space, cardId) =>
          cardId === 'card-1'
            ? {
                id: 'card-1',
                ref: 'WS9-4',
                title: 'Dock tabs',
                body: 'Make the tabs dock.',
                ...(self.cardBase ? { integrationBranch: self.cardBase } : {})
              }
            : null,
        updateCard: async (spaceId, cardId, patch) => {
          self.cardUpdates.push({ spaceId, cardId, patch })
          if (self.cardUpdateError) throw self.cardUpdateError
        },
        dispatch: async (input) => {
          self.dispatched.push(input)
          return self.dispatchResult(input)
        },
        dispatchHub: async (input) => {
          self.hubDispatched.push(input)
          return {
            ok: true,
            chatId: `hub-chat-${++chatN}`,
            agent: 'Claude Sonnet',
            brand: 'claude',
            worktree: false,
            woke: false
          }
        },
        attention: () => self.attention,
        readChat: (id) => self.chats.get(id) ?? null,
        stopChat: (id) => self.stopped.push(id),
        endChat: (id) => self.ended.push(id),
        releaseWorktree: async (wt) => {
          self.released.push(wt)
        },
        usage: { get: async (brand) => self.usage.get(brand) ?? null },
        act: {
          post: async (j, target, draft) => {
            self.acted.push({ kind: 'post', jobId: j.id, target, draft })
          },
          remove: async (j, target) => {
            self.acted.push({ kind: 'remove', jobId: j.id, target })
          }
        },
        prState: async (j) => {
          self.prReads++
          return self.prs.get(j.id) ?? null
        },
        ...(self.prCiDigest ? { prCiDigest: self.prCiDigest } : {}),
        onJobState: (j, from: JobState) => self.transitions.push(`${from}>${j.state}`),
        ...(self.aboutYou ? { aboutYou: self.aboutYou } : {}),
        ...(self.playbooks ? { playbooks: self.playbooks } : {}),
        ...(self.routeModel ? { routeModel: self.routeModel } : {}),
        now: () => clock
      }
      return new SquadHost(deps)
    }
  }
  self.host = self.make()
  return self
}

const running = (over: Partial<JobChatState> = {}): JobChatState => ({
  report: { status: 'running', detail: 'Editing files' },
  costUsd: 0,
  lastReply: null,
  ...over
})

const job = (id: string): Job => h.store.getJob(id)!

async function queue(familiarId = 'pip', message = 'Fix the flaky test'): Promise<Job> {
  const j = await h.host.startJob({ familiar: familiarId, spaceId: SPACE.id, message })
  await h.host.pump()
  return job(j.id)
}

beforeEach(() => {
  clock = NOW
  h = harness()
})

afterEach(() => {
  h.host.dispose('off')
})

describe('starting a job', () => {
  it('dispatches an unattended chat in a named worktree, marked as the job', async () => {
    const j = await queue()
    expect(j.state).toBe('running')
    expect(j.chatId).toBe('chat-1')
    expect(j.branch).toBe('pip/fix-the-flaky-test')
    expect(j.worktree).toBe('/projects/kleron/.claude/worktrees/pip-fix-the-flaky-test')
    expect(j.brand).toBe('claude')
    expect(j.paid).toBe(false)
    expect(h.dispatched[0]).toMatchObject({
      origin: { kind: 'squad-job', familiar: 'pip', jobId: j.id },
      entry: SPACE,
      title: 'Pip: Fix the flaky test',
      permissionMode: 'auto',
      worktree: { branch: 'pip/fix-the-flaky-test' }
    })
  })

  it('puts the playbook, then the card, in the job brief', async () => {
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    expect(j.branch).toBe('pip/ws9-4-dock-tabs')
    expect(j.trigger).toBe('agent-todo')
    await h.host.pump()
    const prompt = h.dispatched[0].prompt
    expect(prompt.indexOf('pip works carefully')).toBeLessThan(prompt.indexOf('WS9-4: Dock tabs'))
    expect(prompt).toContain('Make the tabs dock.')
    expect(prompt).toContain('Push only your own `pip/*` branches')
  })

  it("takes the branch dispatch actually cut (a collision's -2)", async () => {
    const base = h.dispatchResult
    h.dispatchResult = (input) => {
      const out = base(input)
      return out.ok && out.prepared
        ? { ...out, prepared: { ...out.prepared, branch: `${out.prepared.branch}-2` } }
        : out
    }
    expect((await queue()).branch).toBe('pip/fix-the-flaky-test-2')
  })

  it("passes the Familiar's own agent as brand and model", async () => {
    h.squad.familiars[0] = familiar('pip', { agent: 'openai:gpt-5.3-codex' })
    await queue()
    expect(h.dispatched[0]).toMatchObject({ agent: 'openai', model: 'gpt-5.3-codex' })
  })

  it('refuses an unknown Familiar, space or card, and an empty message', async () => {
    await expect(
      h.host.startJob({ familiar: 'nope', spaceId: SPACE.id, message: 'x' })
    ).rejects.toThrow(/No Familiar/)
    await expect(
      h.host.startJob({ familiar: 'pip', spaceId: 'gone', message: 'x' })
    ).rejects.toThrow(/No space/)
    await expect(
      h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'x' })
    ).rejects.toThrow(/No card/)
    await expect(
      h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: ' ' })
    ).rejects.toThrow(/card or a message/)
  })

  it('sticks a job whose space another instance holds, instead of retrying it', async () => {
    h.dispatchResult = () => ({
      ok: false,
      lasting: true,
      error: "kleron is open in the packaged Kleron (pid 1), so this window can't run work in it."
    })
    const j = await queue()
    expect(j).toMatchObject({ state: 'stuck', endedAt: NOW })
    expect(j.waitReason).toMatch(/open in the packaged Kleron/)
    h.dispatchResult = harness().dispatchResult
    await h.host.pump()
    expect(job(j.id).state).toBe('stuck')
    expect(h.dispatched).toHaveLength(1)
  })

  it('keeps a failed dispatch queued with why, and retries on the next pump', async () => {
    h.dispatchResult = () => ({ ok: false, error: 'The Kleron window is closed.' })
    const j = await queue()
    expect(j.state).toBe('queued')
    expect(j.waitReason).toBe("Couldn't start: The Kleron window is closed.")
    h.dispatchResult = harness().dispatchResult
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
  })
})

describe('caps (§5): each one holds the job with a reason', () => {
  it('a Familiar switched off', async () => {
    h.squad.familiars[0] = familiar('pip', { on: false })
    const j = await queue()
    expect(j).toMatchObject({ state: 'queued', waitReason: 'Pip is switched off' })
    expect(h.dispatched).toHaveLength(0)
  })

  it('domains switched on', async () => {
    h.caps.maxDomains = 1
    const j = await queue('orin')
    expect(j.waitReason).toBe('Over the 1-domain cap: switch a Familiar off first')
  })

  it('one job per Familiar', async () => {
    h.chats.set('chat-1', running())
    await queue()
    const second = await queue('pip', 'Another thing')
    expect(second).toMatchObject({ state: 'queued', waitReason: 'Pip is already working a job' })
  })

  it('jobs running at once', async () => {
    h.caps.maxConcurrent = 1
    h.chats.set('chat-1', running())
    await queue('pip')
    const second = await queue('orin')
    expect(second.waitReason).toBe('1 jobs are already running (the cap)')
  })

  it('records a quota that cannot be read once per agent, and starts the work', async () => {
    const sink = vi.fn()
    setDiagnosticsSink(sink)
    try {
      h.squad.familiars[0] = familiar('pip', { agent: 'claude' })
      h.usage.get = () => {
        throw new Error('meter down')
      }
      for (let i = 0; i < 3; i++) await queue()
      const failed = sink.mock.calls.filter(([r]) => /^quota reading failed/.test(r.msg))
      expect(failed.map(([r]) => r.data.brand)).toEqual(['claude'])
      expect(h.dispatched.length).toBeGreaterThan(0)
    } finally {
      setDiagnosticsSink(null)
    }
  })

  it('the quota reserve on the agent’s subscription window', async () => {
    h.squad.familiars[0] = familiar('pip', { agent: 'claude' })
    h.usage.set('claude', {
      windows: [
        {
          id: '5h',
          label: '5-hour',
          percentUsed: 85,
          resetsAt: NOW + 3_600_000,
          windowMinutes: 300
        }
      ]
    } as ProviderUsageSnapshot)
    const j = await queue()
    expect(j.waitReason).toBe(
      'Waiting for claude quota: 5-hour is at 85% (the reserve starts at 80%)'
    )
    // A window past its reset no longer holds work.
    h.usage.set('claude', {
      windows: [
        { id: '5h', label: '5-hour', percentUsed: 85, resetsAt: NOW - 1, windowMinutes: 300 }
      ]
    } as ProviderUsageSnapshot)
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
  })

  it('the shared weekly allowance, for API-billed brands', async () => {
    h.squad.familiars[1] = familiar('orin', { agent: 'openrouter:some-model' })
    h.dispatchResult = (input) =>
      ({
        ...(harness().dispatchResult(input) as object),
        brand: 'openrouter'
      }) as HubDispatchOutcome
    h.chats.set('chat-1', running({ costUsd: 6 }))
    const first = await queue('orin')
    expect(first.paid).toBe(true)
    await h.host.pump()
    expect(job(first.id).costUsd).toBe(6)

    h.squad.familiars[0] = familiar('pip', { agent: 'openrouter:some-model' })
    const second = await queue('pip')
    expect(second.waitReason).toBe("This week's $5 allowance is spent ($6.00)")
  })

  it('a pause parks the job instead of queueing it', async () => {
    h.host.pause('pip')
    const j = await queue()
    expect(j).toMatchObject({ state: 'parked', parkedBy: 'pause', waitReason: 'Pip is paused' })
    const other = await queue('orin')
    expect(other.state).toBe('running')
  })
})

describe('ending a job', () => {
  it('reads the outcome: a PR link means in review, with the cost', async () => {
    const j = await queue()
    h.chats.set('chat-1', {
      report: {
        status: 'done',
        reply: 'Fixed it. https://github.com/acme/app/pull/12 is up for review.'
      },
      costUsd: 0.42,
      lastReply: 'Fixed it.'
    })
    await h.host.pump()
    expect(job(j.id)).toMatchObject({
      state: 'in-review',
      prUrl: 'https://github.com/acme/app/pull/12',
      costUsd: 0.42,
      endedAt: NOW
    })
  })

  it('without a PR it is done', async () => {
    const j = await queue()
    h.chats.set('chat-1', {
      report: { status: 'done', reply: 'Nothing to change.' },
      costUsd: 0,
      lastReply: null
    })
    await h.host.pump()
    expect(job(j.id).state).toBe('done')
  })

  it('a turn cut off by a dead CLI says why once, not again from its reply (WS37-17)', async () => {
    h.caps.maxTries = 2
    const j = await queue()
    const died = "The agent's process was killed (SIGKILL) before it finished this turn."
    h.chats.set('chat-1', {
      report: { status: 'failed', error: died },
      costUsd: 0,
      lastReply: `I'll run the tests now.\n\n${died}`
    })
    await h.host.pump()
    expect(job(j.id).checkpoint?.summary).toBe(
      `The last attempt failed: ${died}\n\nI'll run the tests now.`
    )
  })

  it('a failed turn retries in the same worktree, told why, until the tries run out', async () => {
    h.caps.maxTries = 2
    const j = await queue()
    h.chats.set('chat-1', {
      report: { status: 'failed', error: 'Lint failed' },
      costUsd: 0.1,
      lastReply: 'I ran lint.'
    })
    await h.host.pump()
    let now = job(j.id)
    expect(now).toMatchObject({ state: 'running', tries: 1, chatId: 'chat-2' })
    const retry = h.dispatched[1]
    expect(retry.worktree).toEqual({ branch: j.branch, path: j.worktree })
    expect(retry.prompt).toContain('Picking back up')
    expect(retry.prompt).toContain('The last attempt failed: Lint failed')

    h.chats.set('chat-2', {
      report: { status: 'failed', error: 'Lint failed again' },
      costUsd: 0.2,
      lastReply: null
    })
    await h.host.pump()
    now = job(j.id)
    expect(now).toMatchObject({ state: 'stuck', tries: 2, waitReason: 'Lint failed again' })
    expect(now.costUsd).toBeCloseTo(0.3)
  })

  it('parks a job whose chat stays unreadable and leaves it for you', async () => {
    const j = await queue()
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
    clock += LOST_AFTER_MS
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'parked', parkedBy: 'lost' })
    await h.host.pump()
    expect(h.dispatched).toHaveLength(1)
  })
})

describe('park and resume', () => {
  it('a quit parks running jobs at their checkpoint, and the next launch resumes them', async () => {
    const j = await queue()
    h.chats.set(
      'chat-1',
      running({ costUsd: 0.25, lastReply: 'Found the race in the retry loop.' })
    )
    h.host.dispose('quit')
    expect(h.stopped).toEqual(['chat-1'])
    expect(job(j.id)).toMatchObject({
      state: 'parked',
      parkedBy: 'quit',
      waitReason: 'Kleron quit mid-job',
      checkpoint: { summary: 'Found the race in the retry loop.', at: NOW },
      costUsd: 0.25
    })

    // Relaunch: a new host on the same db.
    h.host = h.make()
    h.host.start()
    await h.host.pump()
    const resumed = job(j.id)
    expect(resumed).toMatchObject({ state: 'running', chatId: 'chat-2', costBaseUsd: 0.25 })
    const prompt = h.dispatched[1].prompt
    expect(prompt).toContain('Picking back up')
    expect(prompt).toContain('Found the race in the retry loop.')
    expect(h.dispatched[1].worktree).toEqual({ branch: j.branch, path: j.worktree })
  })

  it('a job still running at launch was cut off by a crash, and resumes too', async () => {
    const j = await queue()
    h.host = h.make()
    h.host.start()
    expect(job(j.id)).toMatchObject({ state: 'parked', parkedBy: 'quit' })
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
  })

  it('pausing parks a running job and stops its chat; unpausing resumes it', async () => {
    const j = await queue()
    h.chats.set('chat-1', running())
    h.host.pause()
    expect(h.stopped).toEqual(['chat-1'])
    expect(job(j.id)).toMatchObject({
      state: 'parked',
      parkedBy: 'pause',
      waitReason: 'Familiars are paused'
    })
    await h.host.pump()
    expect(h.dispatched).toHaveLength(1)

    h.host.resume()
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'running', chatId: 'chat-2' })
  })

  it('a Familiar pause leaves the others running', async () => {
    const v = await queue('pip')
    const c = await queue('orin')
    h.chats.set('chat-1', running())
    h.chats.set('chat-2', running())
    h.host.pause('pip')
    expect(job(v.id).state).toBe('parked')
    expect(job(c.id).state).toBe('running')
  })
})

/** Both Familiars on an API-billed brand. */
function paidSquad(): void {
  h.squad.familiars = [
    familiar('pip', { agent: 'openrouter:some-model' }),
    familiar('orin', { agent: 'openrouter:some-model' })
  ]
  const base = h.dispatchResult
  h.dispatchResult = (input) => ({ ...base(input), brand: 'openrouter' }) as HubDispatchOutcome
}

describe('asks (WS37-4)', () => {
  it('files a post ask while the job keeps running, and Send posts the draft', async () => {
    const j = await queue()
    h.chats.set('chat-1', running())
    const ask = h.host.fileAsk(j.id, { kind: 'post', target: 'pr 42', draft: 'Looks good' })
    expect(ask).toMatchObject({
      familiar: 'pip',
      raisedBy: 'job',
      state: 'open',
      ask: { kind: 'post', jobId: j.id, target: 'pr 42', draft: 'Looks good' }
    })
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
    expect(h.host.asks().map((a) => a.id)).toEqual([ask.id])

    const done = await h.host.actOnAsk(ask.id, 'do')
    expect(done.state).toBe('done')
    expect(h.acted).toEqual([
      {
        kind: 'post',
        jobId: j.id,
        target: { kind: 'comment', on: 'pr', number: '42' },
        draft: 'Looks good'
      }
    ])
    expect(h.host.asks()).toEqual([])
    await expect(h.host.actOnAsk(ask.id, 'do')).rejects.toThrow(/already done/)
  })

  it('finds the job by its chat, else by its worktree', async () => {
    const j = await queue()
    expect(h.host.jobFor({ chatId: 'chat-1' })?.id).toBe(j.id)
    expect(h.host.jobFor({ worktree: `${job(j.id).worktree}/` })?.id).toBe(j.id)
    expect(h.host.jobFor({ chatId: 'someone-else', worktree: '/elsewhere' })).toBeNull()
  })

  it("refuses an ask it can't read, saying what it takes", async () => {
    const j = await queue()
    expect(() => h.host.fileAsk(j.id, { kind: 'post', target: 'pr 42', draft: ' ' })).toThrow(
      /needs the draft/
    )
    expect(() =>
      h.host.fileAsk(j.id, { kind: 'delete', what: 'The old branch', target: 'the old one' })
    ).toThrow(/branch <name>/)
    expect(() => h.host.fileAsk('no-job', { kind: 'stuck', note: 'x' })).toThrow(/No squad job/)
  })

  it('Delete deletes; a target sent by hand keeps the ask open with why; Dismiss drops it', async () => {
    const j = await queue()
    const del = h.host.fileAsk(j.id, {
      kind: 'delete',
      what: 'My merged branch',
      target: 'branch pip/old'
    })
    await h.host.actOnAsk(del.id, 'do')
    expect(h.acted).toEqual([
      { kind: 'remove', jobId: j.id, target: { kind: 'branch', name: 'pip/old' } }
    ])

    const mail = h.host.fileAsk(j.id, { kind: 'post', target: 'me@example.com', draft: 'Hi' })
    await expect(h.host.actOnAsk(mail.id, 'do')).rejects.toThrow(/send it yourself/)
    expect(h.store.getAsk(mail.id)).toMatchObject({ state: 'open', error: /send it yourself/ })
    expect((await h.host.actOnAsk(mail.id, 'dismiss')).state).toBe('dismissed')
    expect(h.host.asks()).toEqual([])
  })

  it('a paid job that spends the allowance mid-job waits and asks once; Allow once lets it on', async () => {
    paidSquad()
    const j = await queue()
    expect(job(j.id)).toMatchObject({ state: 'running', paid: true })
    h.chats.set('chat-1', running({ costUsd: 6 }))
    await h.host.pump()
    expect(job(j.id)).toMatchObject({
      state: 'parked',
      parkedBy: 'allowance',
      waitReason: "This week's $5 allowance is spent ($6.00)"
    })
    expect(h.stopped).toContain('chat-1')
    const asks = h.host.asks()
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ raisedBy: 'host', ask: { kind: 'spend', jobId: j.id } })
    await h.host.pump()
    await h.host.pump()
    expect(h.host.asks()).toHaveLength(1)
    const worktree = job(j.id).worktree!
    expect(h.host.canSpend(worktree)).toBe(false)

    await h.host.actOnAsk(asks[0].id, 'do')
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'running', spendAllowed: true, costBaseUsd: 6 })
    expect(h.host.canSpend(worktree)).toBe(true)
  })

  it('each job the allowance holds raises its own spend ask (U18)', async () => {
    paidSquad()
    const first = await queue('pip')
    h.chats.set('chat-1', running({ costUsd: 6 }))
    await h.host.pump()
    const second = await queue('orin')
    expect(job(second.id)).toMatchObject({
      state: 'queued',
      waitReason: "This week's $5 allowance is spent ($6.00)"
    })
    await h.host.pump()
    const spendFor = h.host.asks().map((a) => (a.ask.kind === 'spend' ? a.ask.jobId : null))
    // One each, and no more: the test clock stands still, so their order is the ids'.
    expect(spendFor.sort()).toEqual([first.id, second.id].sort())
  })

  it('a spent allowance holds a job Smart Routing sends to a paid model, and asks once', async () => {
    paidSquad()
    await queue('orin')
    h.chats.set('chat-1', running({ costUsd: 6 }))
    await h.host.pump()

    h.squad.familiars[0] = familiar('pip', { agent: 'claude' })
    h.routeModel = vi.fn(async () => ({ agent: 'openrouter:some/model' }))
    h.host.dispose('off')
    h.host = h.make()
    const before = h.dispatched.length
    const j = await queue('pip')
    await h.host.pump()
    await h.host.pump()

    expect(h.dispatched).toHaveLength(before)
    expect(job(j.id)).toMatchObject({
      state: 'parked',
      waitReason: "This week's $5 allowance is spent ($6.00)"
    })
    const asks = h.host.asks().filter((a) => 'jobId' in a.ask && a.ask.jobId === j.id)
    expect(asks).toHaveLength(1)
    expect(asks[0].ask).toMatchObject({ why: expect.stringContaining('runs on openrouter') })
    // The router is itself a model call, so a held job must not ask it again every pump.
    expect(h.routeModel).toHaveBeenCalledOnce()

    await h.host.actOnAsk(asks[0].id, 'do')
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'running', spendAllowed: true })
  })

  it('Send posts your edited draft in place of the job’s (WS37-11)', async () => {
    const j = await queue()
    const ask = h.host.fileAsk(j.id, { kind: 'post', target: 'pr 42', draft: 'Looks good' })
    await h.host.actOnAsk(ask.id, 'do', '  Looks good, merging after CI.  ')
    expect(h.acted).toEqual([
      expect.objectContaining({ kind: 'post', draft: 'Looks good, merging after CI.' })
    ])
  })

  it('a raised allowance lets the held job start and answers its spend ask (WS37-11)', async () => {
    paidSquad()
    const j = await queue()
    h.chats.set('chat-1', running({ costUsd: 6 }))
    await h.host.pump()
    expect(h.host.asks()).toHaveLength(1)
    h.caps.allowanceUsdPerWeek = 10
    await h.host.pump()
    expect(job(j.id).state).toBe('running')
    expect(h.host.asks()).toEqual([])
  })
})

describe('card lifecycle (WS37-6)', () => {
  const fail = (chatId: string, error: string): void => {
    h.chats.set(chatId, { report: { status: 'failed', error }, costUsd: 0, lastReply: null })
  }

  /** A job that failed every try: three with the default cap. */
  async function stuckJob(): Promise<Job> {
    const j = await queue()
    for (let n = 1; n <= h.caps.maxTries; n++) {
      fail(`chat-${n}`, `Lint failed ${n}`)
      await h.host.pump()
    }
    return job(j.id)
  }

  it('goes stuck after three failed tries and raises one stuck ask in Needs you', async () => {
    const j = await stuckJob()
    expect(j).toMatchObject({ state: 'stuck', tries: 3, waitReason: 'Lint failed 3' })
    expect(h.dispatched).toHaveLength(3)
    const asks = h.host.asks()
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({
      familiar: 'pip',
      raisedBy: 'host',
      ask: { kind: 'stuck', jobId: j.id }
    })
    expect(asks[0].ask).toMatchObject({ note: expect.stringContaining('failed 3 times') })
    expect(h.transitions.at(-1)).toBe('running>stuck')
  })

  it('reports each state change with the one it left', async () => {
    const j = await queue()
    h.chats.set('chat-1', {
      report: { status: 'done', reply: 'https://github.com/acme/app/pull/7' },
      costUsd: 0,
      lastReply: null
    })
    await h.host.pump()
    expect(h.transitions).toEqual(['queued>running', 'running>in-review'])
    expect(job(j.id).prState).toBe('open')
  })

  it('Give a hint and retry queues it again with fresh tries, and tells every attempt the hint', async () => {
    const j = await stuckJob()
    expect(() => h.host.retryJob(j.id, '  ')).toThrow(/hint/)
    const retried = h.host.retryJob(j.id, 'The lint config lives in eslint.config.mjs')
    expect(retried).toMatchObject({
      state: 'queued',
      tries: 0,
      waitReason: 'Retrying with your hint'
    })
    expect(retried.endedAt).toBeUndefined()
    expect(h.host.asks()).toEqual([])
    expect(h.transitions).toContain('stuck>queued')

    await h.host.pump()
    expect(job(j.id).state).toBe('running')
    const prompt = h.dispatched.at(-1)!.prompt
    expect(prompt).toContain('Picking back up')
    expect(prompt).toContain('The lint config lives in eslint.config.mjs')

    // A later failure keeps the hint for the attempt after it.
    fail('chat-4', 'Still failing')
    await h.host.pump()
    expect(h.dispatched.at(-1)!.prompt).toContain('The lint config lives in eslint.config.mjs')
    expect(() => h.host.retryJob(j.id, 'again')).toThrow(/isn't stuck/)
  })

  it("sticks a job that can't start, with an ask", async () => {
    h.dispatchResult = () => ({
      ok: false,
      error: 'Another Kleron holds that space',
      lasting: true
    })
    const j = await queue()
    expect(job(j.id).state).toBe('stuck')
    expect(h.host.asks().map((a) => a.ask.kind)).toEqual(['stuck'])
  })

  async function inReview(): Promise<Job> {
    const j = await queue()
    h.chats.set('chat-1', {
      report: { status: 'done', reply: 'https://github.com/acme/app/pull/12' },
      costUsd: 0,
      lastReply: null
    })
    await h.host.pump()
    await h.host.pollReviews()
    return job(j.id)
  }

  it('your merge, picked up by the PR poll, ends the job done', async () => {
    const j = await inReview()
    expect(j.state).toBe('in-review')
    h.prs.set(j.id, 'open')
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({ state: 'in-review', prState: 'open' })

    h.prs.set(j.id, 'merged')
    await h.host.pollReviews()
    // Checked at most once a minute.
    expect(job(j.id).state).toBe('in-review')
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({ state: 'done', prState: 'merged' })
    expect(h.transitions.at(-1)).toBe('in-review>done')

    const reads = h.prReads
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(h.prReads).toBe(reads)
  })

  it('a PR closed without merging ends the job, saying so', async () => {
    const j = await inReview()
    h.prs.set(j.id, 'closed')
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({
      state: 'done',
      prState: 'closed',
      waitReason: 'Its pull request was closed without merging'
    })
  })
})

describe('helpers', () => {
  it('finds the last PR link', async () => {
    expect(
      findPrUrl('see https://github.com/a/b/pull/1 then https://github.com/a/b/pull/22.')
    ).toBe('https://github.com/a/b/pull/22')
    expect(findPrUrl('no link')).toBeNull()
  })

  it('starts the allowance week on Monday at midnight', async () => {
    const start = new Date(weekStart(Date.parse('2026-11-21T10:00:00')))
    expect(start.getDay()).toBe(1)
    expect([start.getHours(), start.getMinutes()]).toEqual([0, 0])
    expect(start.getDate()).toBe(16)
  })
})

describe('schedule slots (WS37-18)', () => {
  const MONDAY = { schedule: 'mon 09:00', section: 'Monday hygiene' }
  const SLOT = Date.parse('2026-11-23T09:00:00')

  const slot = async (trigger: { schedule: string; section?: string } = MONDAY): Promise<Job> =>
    h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, schedule: { trigger, slot: SLOT } })

  it('works the named playbook section in the space, on a dated branch', async () => {
    const j = await slot()
    expect(j.trigger).toEqual(MONDAY)
    expect(j.title).toBe('Monday hygiene')
    expect(j.branch).toBe('pip/monday-hygiene-2026-11-23')
    await h.host.pump()
    const prompt = h.dispatched[0].prompt
    expect(prompt).toContain('## Scheduled: Monday hygiene (mon 09:00)')
    expect(prompt).toContain('the "Monday hygiene" part of your playbook')
    expect(prompt).toContain('covers the space Kleron only')
  })

  it('without a section, asks for the scheduled work its playbook describes', async () => {
    const j = await slot({ schedule: 'mon 09:00' })
    expect(j.title).toBe('Scheduled pass (mon 09:00)')
    expect(j.brief).toContain('Do what your playbook says for this schedule.')
  })

  it("folds a slot into the schedule's job in the space that hasn't ended", async () => {
    const first = await slot()
    expect((await slot({ schedule: 'Mon  09:00', section: 'Monday hygiene' })).id).toBe(first.id)
    await h.host.pump()
    expect((await slot()).id).toBe(first.id)
    h.chats.set(job(first.id).chatId!, {
      report: { status: 'done', reply: 'All green.' },
      costUsd: 0,
      lastReply: null
    })
    await h.host.pump()
    expect(job(first.id).state).toBe('done')
    expect((await slot()).id).not.toBe(first.id)
  })

  it('drops a slot job in a space automatic runs skip, without asking you', async () => {
    h.skip = 'no-git'
    const j = await slot()
    await h.host.pump()
    expect(h.dispatched).toHaveLength(0)
    expect(h.store.getJob(j.id)).toBeNull()
    expect(h.store.listAsks(['open'])).toHaveLength(0)
    // Sending one there yourself still goes.
    await queue()
    expect(h.dispatched).toHaveLength(1)
  })

  it('drops a slot job that stuck in a skipped space before skipping existed', async () => {
    h.dispatchResult = () => ({ ok: false, lasting: true, error: "hypr isn't a git repo" })
    const j = await slot()
    await h.host.pump()
    expect(job(j.id).state).toBe('stuck')
    const [ask] = h.store.listAsks(['open'])
    expect(ask.ask.kind).toBe('stuck')

    h.host.dispose('quit')
    h.skip = 'no-git'
    h.host = h.make()
    h.host.start()
    await new Promise((r) => setTimeout(r, 0))
    expect(h.store.getJob(j.id)).toBeNull()
    expect(h.store.listAsks(['open'])).toHaveLength(0)
  })

  it('parks while the squad is paused and runs once on resume', async () => {
    h.host.pause()
    const a = await slot()
    await h.host.pump()
    expect(job(a.id)).toMatchObject({ state: 'parked', parkedBy: 'pause' })
    // A later slot during the same pause is the same job.
    expect((await slot()).id).toBe(a.id)
    h.host.resume()
    await h.host.pump()
    expect(job(a.id).state).toBe('running')
    expect(h.dispatched).toHaveLength(1)
    expect(h.store.listJobs()).toHaveLength(1)
  })
})

vi.setConfig({ testTimeout: 10_000 })

describe('the job chat: Stop and Take over (WS37-13)', () => {
  it('Stop ends a running job stuck, with its stuck ask, and stops the turn', async () => {
    const j = await queue()
    h.chats.set('chat-1', running({ costUsd: 0.4, lastReply: 'Half way there' }))
    const stopped = h.host.stopJob(j.id)
    expect(stopped).toMatchObject({ state: 'stuck', waitReason: 'You stopped it', costUsd: 0.4 })
    expect(stopped.checkpoint?.summary).toBe('Half way there')
    expect(h.stopped).toEqual(['chat-1'])
    expect(h.host.asks()[0]).toMatchObject({ ask: { kind: 'stuck', jobId: j.id } })
    expect(h.transitions.at(-1)).toBe('running>stuck')
    // The stopped turn's "done" doesn't end it: it isn't running any more.
    h.chats.set('chat-1', { report: { status: 'done' }, costUsd: 0.4, lastReply: null })
    await h.host.pump()
    expect(job(j.id).state).toBe('stuck')
    expect(() => h.host.stopJob(j.id)).toThrow(/isn't running/)
  })

  it('Take over ends the job for good: the chat session ends and the worktree is handed back', async () => {
    const j = await queue()
    h.chats.set('chat-1', running({ costUsd: 0.2 }))
    const out = await h.host.takeOver(j.id)
    expect(out).toMatchObject({ state: 'taken-over', costUsd: 0.2, endedAt: NOW })
    expect(out.waitReason).toBeUndefined()
    expect(h.stopped).toEqual(['chat-1'])
    expect(h.ended).toEqual(['chat-1'])
    expect(h.released).toEqual([j.worktree])
    expect(h.transitions.at(-1)).toBe('running>taken-over')
    // The squad never picks it up again.
    await h.host.pump()
    expect(job(j.id).state).toBe('taken-over')
    expect(h.dispatched).toHaveLength(1)
    await expect(h.host.takeOver(j.id)).rejects.toThrow(/can't be taken over/)
  })

  it('Take over from stuck closes the stuck ask; a job with no chat yet refuses', async () => {
    const j = await queue()
    h.host.stopJob(j.id)
    expect(h.host.asks()).toHaveLength(1)
    await h.host.takeOver(j.id)
    expect(h.host.asks()).toEqual([])
    expect(h.transitions.at(-1)).toBe('stuck>taken-over')

    h.caps.maxConcurrent = 0
    const waiting = await queue('orin')
    expect(waiting.state).toBe('queued')
    await expect(h.host.takeOver(waiting.id)).rejects.toThrow(/hasn't started/)
  })
})

describe('workstream integration branch & In Review entry (SH9)', () => {
  async function finishCardJob(reply = 'Docked the tabs.'): Promise<Job> {
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    await h.host.pump()
    h.chats.set('chat-1', {
      report: { status: 'done', reply },
      costUsd: 0.1,
      lastReply: reply
    })
    await h.host.pump()
    return job(j.id)
  }

  it('cuts the worktree from the base and tells the job not to open a PR', async () => {
    h.cardBase = 'ws9/integration'
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    expect(j.base).toBe('ws9/integration')
    expect(j.brief).toMatch(/cut from `ws9\/integration`/)
    expect(j.brief).toMatch(/don't open a pull request/)
    expect(j.brief).not.toMatch(/open a pull request and put its link/)
    await h.host.pump()
    expect(h.dispatched[0].worktree).toMatchObject({ branch: j.branch, base: 'ws9/integration' })
  })

  it('without a base, a card job keeps the PR flow', async () => {
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    expect(j.base).toBeUndefined()
    expect(j.brief).toMatch(/open a pull request and put its link/)
    await h.host.pump()
    expect(h.dispatched[0].worktree).not.toHaveProperty('base')
  })

  it('finished card job with integrationBranch enters in-review without auto-landing to done (SH9)', async () => {
    h.cardBase = 'ws9/integration'
    const finished = await finishCardJob()
    expect(finished).toMatchObject({ state: 'in-review', base: 'ws9/integration', costUsd: 0.1 })
    expect(finished.landedOn).toBeUndefined()
    expect(finished.prUrl).toBeUndefined()
    expect(h.transitions).toEqual(['queued>running', 'running>in-review'])
  })

  it('finished card job without integrationBranch or PR also enters in-review (SH9)', async () => {
    const finished = await finishCardJob()
    expect(finished).toMatchObject({ state: 'in-review', costUsd: 0.1 })
    expect(finished.prUrl).toBeUndefined()
  })
})

describe('local Checks & GitHub Actions CI bounce-back (WS52-6, SH10, SH11)', () => {
  async function cardInReview(opts: { base?: string; prUrl?: string } = {}): Promise<Job> {
    if (opts.base) h.cardBase = opts.base
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    await h.host.pump()
    const reply = opts.prUrl ? `Opened ${opts.prUrl}` : 'Done with changes.'
    h.chats.set(job(j.id).chatId!, {
      report: { status: 'done', reply },
      costUsd: 0,
      lastReply: reply
    })
    await h.host.pump()
    return job(j.id)
  }

  it('verifyFailed uses dedicated verifyTries, caps digest at 6000 chars, and resets verifyTries on pass', async () => {
    const j = await cardInReview({ base: 'ws9/integration' })
    expect(j.state).toBe('in-review')
    expect(j.verifyTries).toBe(0)

    // Digest longer than CHECKPOINT_MAX (2000) stays uncut up to VERIFY_DIGEST_MAX (6000).
    const longDigest = `Checks failed: 1 of 2 (verify, 5s).\n${'x'.repeat(3_500)}`
    h.host.verifyFailed(j.id, longDigest, { source: 'local' })
    const retried = job(j.id)
    expect(retried).toMatchObject({
      state: 'queued',
      tries: 0,
      verifyTries: 1,
      waitReason: 'Checks failed — retrying (attempt 2/3)'
    })
    expect(retried.verifyFailure?.source).toBe('local')
    expect(retried.verifyFailure?.digest.length).toBe(longDigest.length)
    expect(retried.verifyFailure?.digest).toContain('x'.repeat(3_500))

    await h.host.pump()
    const prompt = h.dispatched.at(-1)!.prompt
    expect(prompt).toContain('## Checks failed')
    expect(prompt).toContain("Kleron's local checks")
    expect(prompt).toContain('commit your fixes on your branch (do not push or open a PR)')
    expect(prompt).toContain('x'.repeat(3_500))

    // Familiar finishes again -> enters in-review and clears stale verifyFailure.
    h.chats.set(job(j.id).chatId!, {
      report: { status: 'done', reply: 'Fixed lint.' },
      costUsd: 0,
      lastReply: 'Fixed lint.'
    })
    await h.host.pump()
    expect(job(j.id).state).toBe('in-review')
    expect(job(j.id).verifyFailure).toBeUndefined()
    expect(job(j.id).verifyTries).toBe(1)

    // Local checks pass -> resets verifyTries to 0.
    h.host.verifyPassed(j.id)
    expect(job(j.id).verifyTries).toBe(0)

    // Digest over VERIFY_DIGEST_MAX (6000) is truncated cleanly.
    const hugeDigest = 'z'.repeat(VERIFY_DIGEST_MAX + 500)
    h.host.verifyFailed(j.id, hugeDigest, { source: 'local' })
    expect(job(j.id).verifyFailure?.digest.length).toBe(VERIFY_DIGEST_MAX + 1)
    expect(job(j.id).verifyFailure?.digest.endsWith('…')).toBe(true)
  })

  it('sticks with a Needs You ask once verifyTries reaches maxTries, independent of turn tries', async () => {
    const j = await cardInReview({ prUrl: 'https://github.com/acme/app/pull/42' })
    // Simulate prior turn crashes: tries=2 should NOT exhaust verifyTries.
    h.store.updateJob(j.id, { tries: 2 })

    h.host.verifyFailed(j.id, 'Checks failed: 1 of 1.\n✗ lint')
    expect(job(j.id)).toMatchObject({ state: 'queued', tries: 2, verifyTries: 1 })
    h.store.updateJob(j.id, { state: 'in-review' })

    h.host.verifyFailed(j.id, 'Checks failed: 1 of 1.\n✗ lint')
    expect(job(j.id)).toMatchObject({ state: 'queued', tries: 2, verifyTries: 2 })
    h.store.updateJob(j.id, { state: 'in-review' })

    h.host.verifyFailed(j.id, 'Checks failed: 1 of 1.\n✗ lint')
    expect(job(j.id)).toMatchObject({ state: 'stuck', tries: 2, verifyTries: 3 })
    expect(h.store.openAsksFor(j.id, 'stuck')).toHaveLength(1)
  })

  it('formats ## Checks failed for GitHub Actions CI with SHA and hint', () => {
    const prompt = jobPrompt({
      id: 'j1',
      familiar: 'pip',
      spaceId: SPACE.id,
      cardId: 'card-1',
      trigger: 'agent-todo',
      title: 'Fix CI',
      brief: '# Job brief\n\nDo the work.',
      branch: 'pip/fix-ci',
      worktree: '/wt/pip-fix-ci',
      chatId: 'chat-1',
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 1,
      verifyFailure: {
        source: 'github-ci',
        sha: 'abcdef1234567890',
        digest: 'GitHub Actions CI failed: 1 check failed (test).\nFAIL src/foo.test.ts',
        at: NOW
      },
      hint: 'Check the macOS path separator.',
      createdAt: NOW,
      startedAt: NOW
    })
    expect(prompt).toContain('## Checks failed')
    expect(prompt).toContain('GitHub Actions CI failed on your pull request (commit `abcdef1`)')
    expect(prompt).toContain('commit and push your fixes to your branch')
    expect(prompt).toContain('FAIL src/foo.test.ts')
    expect(prompt).toContain('Check the macOS path separator.')
    expect(prompt).not.toContain('## Picking back up')
  })

  it('SquadReviews ignores pending CI checks, bounces once per failing SHA, and bounds by maxTries (SH11)', async () => {
    const digestCalls: { jobId: string; checks: readonly PrFailedCheck[] }[] = []
    h.prCiDigest = async (j, checks) => {
      digestCalls.push({ jobId: j.id, checks })
      return `GitHub Actions CI failed: ${checks.map((c) => c.name).join(', ')}\nError: test failed`
    }
    h.host = h.make()

    const j = await cardInReview({ prUrl: 'https://github.com/acme/app/pull/77' })
    expect(j.state).toBe('in-review')

    // 1. Pending check alongside a failure -> wait for all checks to finish.
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-1111111',
      pending: true,
      failedChecks: [{ name: 'test', conclusion: 'FAILURE' }]
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id).state).toBe('in-review')
    expect(digestCalls).toHaveLength(0)

    // 2. All checks finished with a failure -> bounces once for sha-1111111.
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-1111111',
      pending: false,
      failedChecks: [
        {
          name: 'test',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/acme/app/actions/runs/999/job/1'
        }
      ]
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(digestCalls).toHaveLength(1)
    expect(job(j.id)).toMatchObject({
      state: 'queued',
      verifyTries: 1,
      lastCiFailedSha: 'sha-1111111',
      waitReason: 'Checks failed (GitHub Actions CI) — retrying (attempt 2/3)'
    })
    expect(job(j.id).verifyFailure).toMatchObject({
      source: 'github-ci',
      sha: 'sha-1111111',
      digest: expect.stringContaining('Error: test failed')
    })

    // 3. Familiar finishes without pushing a new SHA -> polling same SHA does NOT double-bounce.
    await h.host.pump()
    h.chats.set(job(j.id).chatId!, {
      report: { status: 'done', reply: 'Still investigating.' },
      costUsd: 0,
      lastReply: 'Still investigating.'
    })
    await h.host.pump()
    expect(job(j.id).state).toBe('in-review')
    // Local checks passing while awaiting a new green remote SHA must NOT reset verifyTries.
    h.host.verifyPassed(j.id)
    expect(job(j.id).verifyTries).toBe(1)

    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id).state).toBe('in-review')
    expect(digestCalls).toHaveLength(1)

    // 4. Familiar pushes sha-2222222 which also fails -> bounces (verifyTries: 2).
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-2222222',
      pending: false,
      failedChecks: [{ name: 'test', conclusion: 'TIMED_OUT' }]
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({
      state: 'queued',
      verifyTries: 2,
      lastCiFailedSha: 'sha-2222222'
    })

    // 5. Familiar pushes sha-3333333 which fails -> exhausts maxTries (3) -> stuck + ask.
    await h.host.pump()
    h.store.updateJob(j.id, { state: 'in-review' })
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-3333333',
      pending: false,
      failedChecks: [{ name: 'test', conclusion: 'FAILURE' }]
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({
      state: 'stuck',
      verifyTries: 3,
      lastCiFailedSha: 'sha-3333333'
    })
    expect(h.store.openAsksFor(j.id, 'stuck')).toHaveLength(1)
  })

  it('SquadReviews resets verifyTries when CI passes on a new SHA and tolerates prCiDigest errors', async () => {
    h.prCiDigest = async () => {
      throw new Error('gh log fetch timed out')
    }
    h.host = h.make()

    const j = await cardInReview({ prUrl: 'https://github.com/acme/app/pull/88' })
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-bad',
      pending: false,
      failedChecks: [{ name: 'lint', conclusion: 'FAILURE' }]
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    // Fallback digest still bounces cleanly even though prCiDigest threw.
    expect(job(j.id)).toMatchObject({
      state: 'queued',
      verifyTries: 1,
      lastCiFailedSha: 'sha-bad'
    })
    expect(job(j.id).verifyFailure?.digest).toContain('lint: FAILURE')

    // New commit passes CI -> resets verifyTries and lastCiFailedSha.
    await h.host.pump()
    h.store.updateJob(j.id, { state: 'in-review' })
    h.prs.set(j.id, {
      state: 'open',
      headSha: 'sha-good',
      pending: false,
      failedChecks: []
    })
    clock += PR_POLL_MS
    await h.host.pollReviews()
    expect(job(j.id)).toMatchObject({ state: 'in-review', verifyTries: 0 })
    expect(job(j.id).lastCiFailedSha).toBeUndefined()
  })

  it('parsePrViewOutput, extractFailedRunIds and formatCiDigest handle GitHub CLI JSON and cap logs', () => {
    const parsed = parsePrViewOutput(
      JSON.stringify({
        state: 'OPEN',
        headRefOid: 'abc12345',
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            name: 'typecheck',
            status: 'COMPLETED',
            conclusion: 'SUCCESS'
          },
          {
            __typename: 'CheckRun',
            name: 'test',
            status: 'COMPLETED',
            conclusion: 'FAILURE',
            detailsUrl: 'https://github.com/acme/app/actions/runs/123456/job/789'
          },
          {
            __typename: 'StatusContext',
            context: 'ci/external',
            state: 'ERROR',
            targetUrl: 'https://ci.example.com/1'
          }
        ]
      })
    )
    expect(parsed).toEqual({
      state: 'open',
      headSha: 'abc12345',
      pending: false,
      failedChecks: [
        {
          name: 'test',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/acme/app/actions/runs/123456/job/789'
        },
        {
          name: 'ci/external',
          conclusion: 'ERROR',
          detailsUrl: 'https://ci.example.com/1'
        }
      ]
    })

    expect(extractFailedRunIds(parsed!.failedChecks!)).toEqual(['123456'])

    const pending = parsePrViewOutput(
      JSON.stringify({
        state: 'OPEN',
        headRefOid: 'abc12345',
        statusCheckRollup: [{ name: 'build', status: 'IN_PROGRESS', conclusion: '' }]
      })
    )
    expect(pending?.pending).toBe(true)
    expect(pending?.failedChecks).toEqual([])

    const longLog = `${'a'.repeat(CI_LOG_TAIL_MAX + 1_000)}TAIL_MARKER`
    const digest = formatCiDigest(parsed!.failedChecks!, 'test\tfail\t10s', [
      { runId: '123456', text: longLog }
    ])
    expect(digest).toContain('GitHub Actions CI failed: 2 checks failed (test, ci/external).')
    expect(digest).toContain('test\tfail\t10s')
    expect(digest).toContain('TAIL_MARKER')
    expect(digest).toContain('truncated to last')
  })
})

describe('shared you.md & doc-edit proposals (WS60-7, FP5)', () => {
  let dir: string
  let roster: SquadRoster

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'squad-host-about-you-'))
    roster = new SquadRoster(dir)
    await writeFile(
      join(dir, 'pip.md'),
      [
        '---',
        'id: pip',
        'name: Pip',
        'avatar: { species: frog, color: orange }',
        'outcome: Pip keeps things moving.',
        'on: true',
        'triggers: [agent-todo]',
        'agent: null',
        '---',
        '',
        '## Rules',
        '',
        '- Run tests before pushing.',
        ''
      ].join('\n')
    )
    await roster.reload()
    h.aboutYou = new SquadAboutYou(dir)
    h.playbooks = roster
    h.host = h.make()
  })
  afterEach(async () => {
    roster.stop()
    await rm(dir, { recursive: true, force: true })
  })

  it('injects ## About you into job briefs and omits ## Memory and ## Before you finish', async () => {
    await writeFile(join(dir, 'you.md'), '# About you\n\n- Keep PR descriptions under 5 lines.\n')
    const j = await queue()
    const prompt = h.dispatched[0].prompt
    expect(prompt).toContain('## About you')
    expect(prompt).toContain('- Keep PR descriptions under 5 lines.')
    expect(prompt.indexOf('## About you')).toBeLessThan(prompt.indexOf('## How this job runs'))
    expect(prompt).not.toContain('## Memory')
    expect(prompt).not.toContain('## Before you finish')
    expect(prompt).not.toContain('kleron_squad_recall')
    expect(prompt).not.toContain('kleron_squad_remember')
    expect(j.brief).toBe(prompt)
  })

  it('omits ## About you when you.md is missing or starter-only', async () => {
    const first = await queue()
    expect(h.dispatched[0].prompt).not.toContain('## About you')
    await h.host.stopJob(first.id)

    await h.aboutYou!.ensureFile()
    await queue()
    expect(h.dispatched[1].prompt).not.toContain('## About you')
  })

  it('caps ## About you at ABOUT_YOU_MAX_CHARS with a clean truncation notice', async () => {
    const big = `# About you\n\n${Array.from({ length: 120 }, (_, i) => `- Preference ${i}: ${'x'.repeat(50)}`).join('\n')}\n`
    await writeFile(join(dir, 'you.md'), big)
    await queue()
    const prompt = h.dispatched[0].prompt
    const section = prompt.slice(
      prompt.indexOf('## About you'),
      prompt.indexOf('## How this job runs')
    )
    expect(section).toContain(`truncated at ${ABOUT_YOU_MAX_CHARS} chars`)
    expect(section.length).toBeLessThanOrEqual(ABOUT_YOU_MAX_CHARS + 40)
  })

  it('proposes approval-gated you.md and playbook edits and applies on accept', async () => {
    const j = await queue()
    const youAsk = await h.host.proposeDocEdit(j.id, {
      target: 'you',
      op: 'append',
      summary: 'Prefer short PR descriptions',
      content: '- Prefer short PR descriptions'
    })
    expect(youAsk).toMatchObject({
      familiar: 'pip',
      state: 'open',
      ask: {
        kind: 'doc-edit',
        target: 'you',
        op: 'append',
        summary: 'Prefer short PR descriptions',
        after: '- Prefer short PR descriptions'
      }
    })
    expect(await h.aboutYou!.read()).toBe('')

    await h.host.actOnAsk(youAsk.id, 'do')
    expect(await h.aboutYou!.read()).toContain('- Prefer short PR descriptions')

    // Playbook edit from thread: replace a rule, apply on accept, never touches frontmatter.
    const pbAsk = await h.host.threadProposeDocEdit('pip', {
      target: 'playbook',
      op: 'replace',
      summary: 'Run lint and tests before pushing',
      find: '- Run tests before pushing.',
      content: '- Run lint and tests before pushing.'
    })
    expect(pbAsk.ask).toMatchObject({
      kind: 'doc-edit',
      target: 'playbook',
      op: 'replace',
      before: '- Run tests before pushing.',
      after: '- Run lint and tests before pushing.'
    })

    await h.host.actOnAsk(pbAsk.id, 'do')
    const pip = roster.squad.familiars.find((f) => f.id === 'pip')!
    expect(pip.playbook).toContain('- Run lint and tests before pushing.')
    expect(pip.on).toBe(true)
    expect(pip.triggers).toEqual(['agent-todo'])
  })

  it('fails cleanly on drift when the file changed before accept', async () => {
    const ask = await h.host.threadProposeDocEdit('pip', {
      target: 'playbook',
      op: 'replace',
      summary: 'Update test rule',
      find: '- Run tests before pushing.',
      content: '- Run vitest before pushing.'
    })
    // Simulate hand edit after proposal was filed.
    await roster.editPlaybook('pip', {
      op: 'replace',
      find: '- Run tests before pushing.',
      content: '- Run full checks before pushing.'
    })
    await expect(h.host.actOnAsk(ask.id, 'do')).rejects.toThrow(/changed since this proposal/i)
    // Ask stays open with the drift error recorded.
    expect(h.host.asks()[0].error).toMatch(/changed since this proposal/i)
  })

  it('reports when aboutYou or playbooks backend is unavailable', async () => {
    h.aboutYou = undefined
    h.playbooks = undefined
    h.host = h.make()
    const j = await queue()
    await expect(
      h.host.proposeDocEdit(j.id, {
        target: 'you',
        op: 'append',
        summary: 'Pref',
        content: '- Pref'
      })
    ).rejects.toThrow(/About you file isn't open/)
    await expect(
      h.host.proposeDocEdit(j.id, {
        target: 'playbook',
        op: 'append',
        summary: 'Rule',
        content: '- Rule'
      })
    ).rejects.toThrow(/playbook editor isn't open/)
  })
})

describe("Orin's cross-space brief: one Hub job (WS37-26)", () => {
  const BRIEF = { schedule: 'weekdays 08:00', section: 'Morning pass' }
  const SLOT = Date.parse('2026-11-23T08:00:00Z')
  const brief = async (): Promise<Job> =>
    h.host.startJob({
      familiar: 'orin',
      spaceId: HUB_JOB_SPACE,
      schedule: { trigger: BRIEF, slot: SLOT }
    })

  it('starts in a Hub chat: no space, no worktree, no branch, unattended', async () => {
    const j = await brief()
    expect(j).toMatchObject({
      spaceId: HUB_JOB_SPACE,
      branch: '',
      worktree: null,
      title: 'Morning pass'
    })
    await h.host.pump()
    expect(h.dispatched).toHaveLength(0)
    expect(h.hubDispatched[0]).toMatchObject({
      origin: { kind: 'squad-job', familiar: 'orin', jobId: j.id },
      title: 'Orin: Morning pass',
      permissionMode: 'auto'
    })
    expect(h.hubDispatched[0]).not.toHaveProperty('worktree')
    expect(job(j.id)).toMatchObject({ state: 'running', chatId: 'hub-chat-1', worktree: null })
  })

  it("briefs it with every space's asks, waiting chats and overnight results", async () => {
    // Overnight: one PR opened, one stuck, both in the space.
    const pr = await queue('pip', 'Fix the flaky test')
    h.chats.set(
      pr.chatId!,
      running({
        report: { status: 'done', reply: 'https://github.com/o/r/pull/7' }
      })
    )
    await h.host.pump()
    h.host.fileAsk(pr.id, { kind: 'post', target: 'pr:7', draft: 'Ready for review.' })
    h.attention = [
      { spaceId: SPACE.id, label: 'Allow Bash?', context: 'Fix login', createdAt: NOW - 60_000 }
    ]
    clock = NOW + 60_000
    const j = await brief()
    await h.host.pump()
    const prompt = h.hubDispatched[0].prompt
    expect(prompt).toContain('covers every space at once')
    expect(prompt).toContain('No suggested picks and no spend line.')
    expect(prompt).toContain('## What the squad saw')
    // The waiting chat blocks, so it leads; the post ask didn't stop its job.
    const needs = prompt.slice(prompt.indexOf('Needs you, blocking first'))
    expect(needs.indexOf('[blocking] Kleron · chat "Fix login": Allow Bash?')).toBeGreaterThan(-1)
    expect(needs.indexOf('Allow Bash?')).toBeLessThan(needs.indexOf('post:'))
    expect(prompt).toContain(
      '- PR opened: Fix the flaky test (Kleron) · https://github.com/o/r/pull/7'
    )
    expect(job(j.id).brief).toContain('## What the squad saw')
  })

  it('lists a card job that ended without a PR as in review, not as a PR', async () => {
    const card = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-1' })
    await h.host.pump()
    h.chats.set(
      job(card.id).chatId!,
      running({ report: { status: 'done', reply: 'Committed on my branch.' } })
    )
    await h.host.pump()
    expect(job(card.id).state).toBe('in-review')
    await brief()
    await h.host.pump()
    const { prompt } = h.hubDispatched[0]
    expect(prompt).toContain(`- In Review, no PR: ${card.title} (Kleron · card card-1)`)
    expect(prompt).not.toContain('PR opened: ')
  })

  it('keeps the whole reply as the brief, done, never read as a PR of its own', async () => {
    const j = await brief()
    await h.host.pump()
    const body = `## Needs you\n\n- Nothing.\n\n## Overnight\n\n- PR opened: https://github.com/o/r/pull/9\n${'x'.repeat(3000)}`
    h.chats.set('hub-chat-1', running({ report: { status: 'done', reply: body }, lastReply: body }))
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'done' })
    expect(job(j.id).prUrl).toBeUndefined()
    expect(h.host.briefOf(j.id)).toMatchObject({ body, chatId: 'hub-chat-1', familiar: 'orin' })
    const summary = await h.host.summary(h.squad.familiars)
    expect(summary.brief?.body).toBe(body)
    // Tomorrow, it is no longer today's brief.
    clock = NOW + 24 * 60 * 60_000
    expect((await h.host.summary(h.squad.familiars)).brief).toBeNull()
  })

  it("folds a slot into the brief job that hasn't ended", async () => {
    h.squad = {
      ...h.squad,
      familiars: h.squad.familiars.map((f) => ({ ...f, on: f.id !== 'orin' }))
    }
    const first = await brief()
    expect((await brief()).id).toBe(first.id)
  })

  it('runs only the brief in the Hub', async () => {
    await expect(
      h.host.startJob({ familiar: 'pip', spaceId: HUB_JOB_SPACE, message: 'Tidy up' })
    ).rejects.toThrow(/Only the morning brief runs in the Hub/)
    await expect(
      h.host.startJob({
        familiar: 'pip',
        spaceId: HUB_JOB_SPACE,
        schedule: { trigger: BRIEF, slot: SLOT }
      })
    ).rejects.toThrow(/Only the morning brief/)
  })
})

describe('card git auto-capture (WS50-4)', () => {
  it('writes branch on worktree creation and prUrl on PR detection back onto the bound card', async () => {
    const j = await h.host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      cardId: 'card-1'
    })
    await h.host.pump()

    expect(h.cardUpdates).toContainEqual({
      spaceId: SPACE.id,
      cardId: 'card-1',
      patch: { branch: j.branch }
    })

    const prUrl = 'https://github.com/acme/kleron/pull/412'
    h.chats.set('chat-1', {
      report: { status: 'done', reply: `Opened ${prUrl}` },
      costUsd: 0.1,
      lastReply: `Opened ${prUrl}`
    })
    await h.host.pump()

    expect(h.cardUpdates).toContainEqual({
      spaceId: SPACE.id,
      cardId: 'card-1',
      patch: { prUrl }
    })
  })

  it('keeps job transitions non-blocking when updateCard rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      h.cardUpdateError = new Error('disk full')
      const j = await h.host.startJob({
        familiar: 'pip',
        spaceId: SPACE.id,
        cardId: 'card-1'
      })
      await h.host.pump()
      expect(h.store.getJob(j.id)?.state).toBe('running')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('parked jobs: listParkedJobs, cancelJob & clearParkedJobs (WS52-2, SH4)', () => {
  it('lists all parked jobs across pause, quit, allowance, and lost, optionally filtered by Familiar', async () => {
    h.host.pause('pip')
    const p1 = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Paused pip' })
    await h.host.pump()
    expect(job(p1.id)).toMatchObject({ state: 'parked', parkedBy: 'pause' })

    const p2 = await h.host.startJob({ familiar: 'orin', spaceId: SPACE.id, message: 'Lost orin' })
    h.store.updateJob(p2.id, { state: 'parked', parkedBy: 'lost', waitReason: 'Chat gone' })

    const p3 = await h.host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      message: 'Allowance pip'
    })
    h.store.updateJob(p3.id, { state: 'parked', parkedBy: 'allowance' })

    expect(h.host.listParkedJobs().map((j) => j.id)).toEqual([p1.id, p2.id, p3.id])
    expect(h.host.listParkedJobs('pip').map((j) => j.id)).toEqual([p1.id, p3.id])
    expect(h.host.listParkedJobs('orin').map((j) => j.id)).toEqual([p2.id])
  })

  it('cancels an unstarted parked job by deleting it, dismissing open asks, and cancelling its open route', async () => {
    h.host.pause('pip')
    const j = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Unstarted' })
    await h.host.pump()
    expect(job(j.id)).toMatchObject({ state: 'parked', parkedBy: 'pause' })

    // Attach an open spend ask and an open route for this job.
    h.host.fileAsk(j.id, { kind: 'spend', why: 'Over allowance' }, 'host')
    h.store.insertRoute({
      id: 'route-1',
      spaceId: SPACE.id,
      cardId: 'card-1',
      title: 'Card 1',
      state: 'claimed',
      familiar: 'pip',
      jobId: j.id,
      createdAt: NOW,
      updatedAt: NOW
    })

    expect(h.host.cancelJob(j.id)).toBe(true)
    expect(h.store.getJob(j.id)).toBeNull()
    expect(h.store.listAsks(['open'])).toHaveLength(0)
    expect(h.store.listAsks(['dismissed'])).toHaveLength(1)
    expect(h.store.getRoute('route-1')?.state).toBe('cancelled')
  })

  it('cancels a started parked job by marking it cancelled, releasing worktree hooks, and firing no stuck ask', async () => {
    const j = await queue()
    expect(job(j.id).state).toBe('running')
    h.host.pause('pip')
    expect(job(j.id)).toMatchObject({ state: 'parked', parkedBy: 'pause' })

    expect(h.host.cancelJob(j.id)).toBe(true)
    const cancelled = job(j.id)
    expect(cancelled).toMatchObject({
      state: 'cancelled',
      waitReason: 'Cleared by you',
      endedAt: NOW
    })
    expect(cancelled.parkedBy).toBeUndefined()
    expect(h.released).toContain(j.worktree)
    expect(h.transitions.at(-1)).toBe('parked>cancelled')
    expect(h.store.listAsks(['open'])).toHaveLength(0)

    // Cancelling a terminal or running job returns false.
    expect(h.host.cancelJob(j.id)).toBe(false)
    const active = await queue('orin')
    expect(h.host.cancelJob(active.id)).toBe(false)
  })

  it('clearParkedJobs clears matching jobs in bulk by familiar and reasons', async () => {
    h.host.pause()
    const a = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Pip pause' })
    const b = await h.host.startJob({ familiar: 'orin', spaceId: SPACE.id, message: 'Orin pause' })
    await h.host.pump()
    const c = await h.host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Pip lost' })
    h.store.updateJob(c.id, { state: 'parked', parkedBy: 'lost' })

    // Clear only pip's pause-parked job.
    expect(h.host.clearParkedJobs({ familiar: 'pip', reasons: ['pause'] })).toBe(1)
    expect(h.store.getJob(a.id)).toBeNull()
    expect(h.store.getJob(b.id)?.state).toBe('parked')
    expect(h.store.getJob(c.id)?.state).toBe('parked')

    // Clear all remaining parked jobs (both pause and lost).
    expect(h.host.clearParkedJobs()).toBe(2)
    expect(h.host.listParkedJobs()).toEqual([])
  })
})

describe('resolveJobModel & Squad model/effort dispatch (WS52-3)', () => {
  const defaults = {
    defaultAgent: 'claude-sonnet',
    defaultEffort: 'medium' as const,
    chatDefaultModel: 'claude-opus-4.8'
  }

  it('enforces Card → Router → Familiar → Squad Default → chat.defaultModel precedence', () => {
    // 1. Card wins over everything
    expect(
      resolveJobModel(
        { agent: 'codex-gpt-5.4', effort: 'max' },
        { agent: 'claude-opus-4.8', effort: 'high' },
        defaults,
        { agent: 'claude-haiku', effort: 'low', reason: 'cheap' }
      )
    ).toEqual({
      agentId: 'codex-gpt-5.4',
      brand: 'openai',
      model: 'codex-gpt-5.4',
      effort: 'xhigh', // clamped from Claude-only 'max'
      source: 'card'
    })

    // 2. Smart Routing hook wins over Familiar & Squad default when card is unset
    expect(
      resolveJobModel({}, { agent: 'claude-opus-4.8', effort: 'high' }, defaults, {
        agent: 'claude-haiku',
        effort: 'low',
        reason: 'cheap tier'
      })
    ).toEqual({
      agentId: 'claude-haiku',
      brand: 'claude',
      model: 'claude-haiku',
      effort: 'low',
      source: 'router',
      routeReason: 'cheap tier'
    })

    // 3. Familiar override wins over Squad default
    expect(
      resolveJobModel({}, { agent: 'claude-opus-4.8', effort: 'ultracode' }, defaults)
    ).toEqual({
      agentId: 'claude-opus-4.8',
      brand: 'claude',
      model: 'claude-opus-4.8',
      effort: 'ultracode',
      source: 'familiar'
    })

    // 4. Squad default when card & Familiar are unset
    expect(resolveJobModel({}, { agent: null }, defaults)).toEqual({
      agentId: 'claude-sonnet',
      brand: 'claude',
      model: 'claude-sonnet',
      effort: 'medium',
      source: 'squad-default'
    })

    // 5. chat.defaultModel fallback only when Squad default is empty
    expect(
      resolveJobModel(
        {},
        { agent: null },
        { defaultAgent: '', defaultEffort: null, chatDefaultModel: 'claude-opus-4.8' }
      )
    ).toEqual({
      agentId: 'claude-opus-4.8',
      brand: 'claude',
      model: 'claude-opus-4.8',
      effort: null,
      source: 'chat-default'
    })
  })

  it('passes card agent & clamped effort to dispatch and falls back to Squad default', async () => {
    const dispatches: HubDispatchInput[] = []
    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb)
    const host = new SquadHost({
      store,
      squad: () => ({
        familiars: [familiar('pip', { agent: null })],
        broken: [],
        removedBuiltIns: []
      }),
      caps: () => ({
        maxDomains: 10,
        maxConcurrent: 2,
        allowanceUsdPerWeek: 5,
        quotaReserve: 0.8,
        maxTries: 3
      }),
      defaults: () => ({
        defaultAgent: 'claude-sonnet',
        defaultEffort: 'medium',
        chatDefaultModel: 'claude-opus-4.8'
      }),
      space: (id) => (id === SPACE.id ? SPACE : null),
      card: async (_spaceId, cardId) =>
        cardId === 'card-codex'
          ? {
              id: 'card-codex',
              title: 'Run on Codex',
              body: 'Details',
              agent: 'codex-gpt-5.4',
              effort: 'ultracode'
            }
          : { id: cardId, title: 'Default card', body: 'Details' },
      dispatch: async (input) => {
        dispatches.push(input)
        return {
          ok: true,
          chatId: `chat-${dispatches.length}`,
          agent: input.agentId ?? 'Claude Sonnet',
          brand: input.agent ?? 'claude',
          worktree: true,
          woke: false
        }
      },
      readChat: () => ({ report: { status: 'running' }, costUsd: 0, lastReply: null }),
      stopChat: () => undefined,
      now: () => clock
    })

    await host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-codex' })
    await host.pump()
    expect(dispatches[0]).toMatchObject({
      agentId: 'codex-gpt-5.4',
      agent: 'openai',
      model: 'codex-gpt-5.4',
      effort: 'xhigh'
    })

    // End first job and run an unset card: gets Squad default agent & effort (never undefined)
    store.updateJob(store.listJobs()[0].id, { state: 'done', endedAt: clock })
    await host.startJob({ familiar: 'pip', spaceId: SPACE.id, cardId: 'card-default' })
    await host.pump()
    expect(dispatches[1]).toMatchObject({
      agentId: 'claude-sonnet',
      agent: 'claude',
      model: 'claude-sonnet',
      effort: 'medium'
    })
  })

  it('SquadAllowance enforces weekly USD allowance before a Familiar has ever run', async () => {
    const dispatches: HubDispatchInput[] = []
    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb)
    // Prior spend by another job already hit the $5 weekly cap.
    store.insertJob({
      id: 'prior-spend',
      familiar: 'orin',
      spaceId: SPACE.id,
      trigger: 'message',
      title: 'Prior',
      brief: 'Prior',
      branch: 'orin/prior',
      worktree: null,
      chatId: 'c0',
      state: 'done',
      brand: 'openrouter',
      costUsd: 5,
      costBaseUsd: 0,
      paid: true,
      tries: 0,
      verifyTries: 0,
      createdAt: NOW
    })

    const host = new SquadHost({
      store,
      squad: () => ({
        familiars: [familiar('pip', { agent: null })],
        broken: [],
        removedBuiltIns: []
      }),
      caps: () => ({
        maxDomains: 10,
        maxConcurrent: 2,
        allowanceUsdPerWeek: 5,
        quotaReserve: 0.8,
        maxTries: 3
      }),
      defaults: () => ({
        defaultAgent: 'openrouter:anthropic/claude-sonnet-5.5',
        defaultEffort: 'medium',
        chatDefaultModel: 'claude-sonnet'
      }),
      space: (id) => (id === SPACE.id ? SPACE : null),
      card: async () => null,
      dispatch: async (input) => {
        dispatches.push(input)
        return {
          ok: true,
          chatId: 'c1',
          agent: 'OR',
          brand: 'openrouter',
          worktree: true,
          woke: false
        }
      },
      readChat: () => null,
      stopChat: () => undefined,
      now: () => NOW
    })

    // Pip has NEVER run a job before, yet its Squad default is OpenRouter (API-billed):
    // blockFor() must catch the exhausted weekly allowance on its very first job!
    const job = await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'First job' })
    await host.pump()
    expect(dispatches).toHaveLength(0)
    expect(store.getJob(job.id)?.state).toBe('queued')
    expect(store.getJob(job.id)?.waitReason).toMatch(/allowance is spent/i)
  })
})

describe('Smart Model Routing & persisted job model metadata (WS52-4, SH5)', () => {
  it('persists resolved agentId, effort, and routeReason across all 4 tiers and Hub jobs', async () => {
    const dispatches: HubDispatchInput[] = []
    const hubDispatches: HubJobDispatchInput[] = []
    const routeCalls: string[] = []
    let routerResult: {
      agent?: string
      effort?: 'low' | 'medium' | 'high'
      reason?: string
    } | null = { agent: 'claude-haiku', effort: 'low', reason: 'Smart Routing (cheap)' }

    const db = openDb()
    const store = new SquadStore(db as unknown as FamiliarDb)
    const host = new SquadHost({
      store,
      squad: () => ({
        familiars: [
          familiar('pip', { agent: 'claude-opus-4.8', effort: 'high' }),
          familiar('orin', { agent: null })
        ],
        broken: [],
        removedBuiltIns: []
      }),
      caps: () => ({
        maxDomains: 10,
        maxConcurrent: 4,
        allowanceUsdPerWeek: 5,
        quotaReserve: 0.8,
        maxTries: 3
      }),
      defaults: () => ({
        defaultAgent: 'claude-sonnet',
        defaultEffort: 'medium',
        chatDefaultModel: 'claude-opus-4.8'
      }),
      routeModel: async (j) => {
        routeCalls.push(j.title)
        return routerResult
      },
      space: (id) => (id === SPACE.id ? SPACE : null),
      card: async (_spaceId, cardId) =>
        cardId === 'card-override'
          ? {
              id: 'card-override',
              title: 'Explicit card',
              body: 'Details',
              agent: 'codex-gpt-5.4',
              effort: 'high'
            }
          : { id: cardId, title: 'Routed card', body: 'Fix small typo' },
      dispatch: async (input) => {
        dispatches.push(input)
        return {
          ok: true,
          chatId: `chat-${dispatches.length}`,
          agent: input.agentId ?? 'Claude',
          brand: input.agent ?? 'claude',
          worktree: true,
          woke: false
        }
      },
      dispatchHub: async (input) => {
        hubDispatches.push(input)
        return {
          ok: true,
          chatId: `hub-${hubDispatches.length}`,
          agent: input.agentId ?? 'Claude',
          brand: input.agent ?? 'claude',
          worktree: false,
          woke: false
        }
      },
      readChat: () => ({ report: { status: 'running' }, costUsd: 0, lastReply: null }),
      stopChat: () => undefined,
      now: () => clock
    })

    // 1. Card override skips Smart Routing and persists routeReason: 'Card'
    const cardJob = await host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      cardId: 'card-override'
    })
    await host.pump()
    expect(routeCalls).toEqual([])
    expect(store.getJob(cardJob.id)).toMatchObject({
      agentId: 'codex-gpt-5.4',
      effort: 'high',
      routeReason: 'Card'
    })
    store.updateJob(cardJob.id, { state: 'done', endedAt: clock })

    // 2. Smart Routing beats Familiar Default (claude-opus-4.8) & Squad Default
    const routedJob = await host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      cardId: 'card-routed'
    })
    await host.pump()
    expect(routeCalls).toEqual(['Routed card'])
    expect(store.getJob(routedJob.id)).toMatchObject({
      agentId: 'claude-haiku',
      effort: 'low',
      routeReason: 'Smart Routing (cheap)'
    })
    store.updateJob(routedJob.id, { state: 'done', endedAt: clock })

    // 2b. Hub brief job also uses Smart Routing and persists metadata
    const briefJob = await host.startJob({
      familiar: 'orin',
      spaceId: HUB_JOB_SPACE,
      schedule: { trigger: { schedule: 'weekdays 08:00', section: 'Morning pass' }, slot: NOW }
    })
    await host.pump()
    expect(hubDispatches[0]).toMatchObject({ agentId: 'claude-haiku', effort: 'low' })
    expect(store.getJob(briefJob.id)).toMatchObject({
      agentId: 'claude-haiku',
      effort: 'low',
      routeReason: 'Smart Routing (cheap)'
    })
    store.updateJob(briefJob.id, { state: 'done', endedAt: clock })

    // 3. When Smart Routing returns null, Familiar Default wins over Squad Default
    routerResult = null
    const familiarJob = await host.startJob({
      familiar: 'pip',
      spaceId: SPACE.id,
      message: 'Use familiar default'
    })
    await host.pump()
    expect(store.getJob(familiarJob.id)).toMatchObject({
      agentId: 'claude-opus-4.8',
      effort: 'high',
      routeReason: 'Familiar default'
    })
    store.updateJob(familiarJob.id, { state: 'done', endedAt: clock })

    // 4. When Smart Routing returns null and Familiar is unset, Squad Default wins
    const squadJob = await host.startJob({
      familiar: 'orin',
      spaceId: SPACE.id,
      message: 'Use squad default'
    })
    await host.pump()
    expect(store.getJob(squadJob.id)).toMatchObject({
      agentId: 'claude-sonnet',
      effort: 'medium',
      routeReason: 'Familiars default'
    })
  })

  it('falls through to Familiar/Squad defaults without failing the job when routeModel throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const dispatches: HubDispatchInput[] = []
      const db = openDb()
      const store = new SquadStore(db as unknown as FamiliarDb)
      const host = new SquadHost({
        store,
        squad: () => ({
          familiars: [familiar('pip', { agent: null })],
          broken: [],
          removedBuiltIns: []
        }),
        caps: () => ({
          maxDomains: 10,
          maxConcurrent: 2,
          allowanceUsdPerWeek: 5,
          quotaReserve: 0.8,
          maxTries: 3
        }),
        defaults: () => ({
          defaultAgent: 'claude-sonnet',
          defaultEffort: 'medium',
          chatDefaultModel: 'claude-opus-4.8'
        }),
        routeModel: async () => {
          throw new Error('router unreachable')
        },
        space: (id) => (id === SPACE.id ? SPACE : null),
        card: async () => null,
        dispatch: async (input) => {
          dispatches.push(input)
          return {
            ok: true,
            chatId: 'chat-fallback',
            agent: input.agentId ?? 'Claude Sonnet',
            brand: input.agent ?? 'claude',
            worktree: true,
            woke: false
          }
        },
        readChat: () => ({ report: { status: 'running' }, costUsd: 0, lastReply: null }),
        stopChat: () => undefined,
        now: () => clock
      })

      const j = await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Fallback job' })
      await host.pump()
      expect(dispatches).toHaveLength(1)
      expect(dispatches[0]).toMatchObject({ agentId: 'claude-sonnet', effort: 'medium' })
      expect(store.getJob(j.id)).toMatchObject({
        state: 'running',
        agentId: 'claude-sonnet',
        effort: 'medium',
        routeReason: 'Familiars default'
      })
    } finally {
      warn.mockRestore()
    }
  })
})
