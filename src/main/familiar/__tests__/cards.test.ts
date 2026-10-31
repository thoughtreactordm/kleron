import { beforeEach, describe, expect, it } from 'vitest'
import type { Approval, Chain, FamiliarBrief, InboxItem, Run } from '../../../shared/familiar/types'
import { HOST_EXECUTOR, briefRequestId, cardAttachments } from '../../../shared/familiar/types'
import { deriveCards, syncCards } from '../cards'
import type { FamiliarStore } from '../store'
import { openStore, seedAccess, type AccessFixture } from './storeHarness'

const TODAY = '2026-10-28'

function projectAccess(): AccessFixture {
  return {
    id: 'm1',
    name: 'Kleron',
    kind: 'project',
    projectRoot: '/repo',
    status: 'active',
    body: '# Goals',
    schedule: null,
    allowance: { runsPerDay: 4, runTimeoutMinutes: 10, dailyCapUsd: 1 },
    agent: null,
    routingProfile: null,
    tierOverrides: {},
    channels: ['desktop'],
    checks: [],
    approvedAt: 1,
    createdAt: 1,
    updatedAt: 1
  }
}

function run(over: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    accessId: 'm1',
    trigger: 'goal',
    goalRef: '01CARD',
    state: 'queued',
    worktree: null,
    recovery: null,
    costUsd: 0,
    summary: null,
    createdAt: 10,
    startedAt: null,
    finishedAt: null,
    ...over
  }
}

function approval(over: Partial<Approval> = {}): Approval {
  return {
    id: 'a1',
    runId: 'r1',
    action: 'push',
    brand: 'claude',
    tool: 'Bash',
    summary: 'Push familiar/ws31-1 to origin',
    grant: { kind: 'git', action: 'push', target: 'familiar/ws31-1', remote: 'origin' },
    payload: {},
    payloadHash: 'h',
    status: 'pending',
    createdAt: 30,
    decidedAt: null,
    deliveries: [],
    ...over
  }
}

const brief = (over: Partial<FamiliarBrief> = {}): FamiliarBrief => ({
  day: TODAY,
  narrative: '',
  markdown: '# Brief\n\nTwo runs landed while you were away.\n\n## Runs\n- r1',
  sources: [],
  createdAt: 40,
  ...over
})

function chain(over: Partial<Chain> = {}): Chain {
  return {
    id: 'c1',
    ownershipId: 'o1',
    base: { branch: 'main', sha: 'abc' },
    phaseBranch: 'familiar/ws31-1',
    baseline: null,
    status: 'parked',
    steps: [],
    coordinatorTurns: 0,
    createdAt: 5,
    ...over
  }
}

describe('syncCards', () => {
  let store: FamiliarStore
  const sync = (): ReturnType<typeof syncCards> =>
    syncCards({ store, inbox: store.listInbox(TODAY), goalTitle: () => 'Summary card model' })

  beforeEach(() => {
    store = openStore().store
    seedAccess(store, projectAccess())
  })

  it('keeps one card per run across state changes', () => {
    store.insertRun(run())
    expect(sync().map((c) => [c.id, c.updates.at(-1)?.headline])).toEqual([
      ['run:r1', 'Queued: Summary card model']
    ])

    store.updateRun('r1', { state: 'running', startedAt: 20 })
    sync()
    store.updateRun('r1', {
      state: 'interrupted',
      finishedAt: 50,
      recovery: { stopReason: 'Kleron quit', branch: 'wt/familiar-01CARD' }
    })
    const stopped = sync()
    expect(stopped).toHaveLength(1)
    const card = stopped[0]
    expect(card.kind).toBe('run')
    expect(card.updates.map((u) => [u.author, u.at, u.headline])).toEqual([
      ['host', 10, 'Queued: Summary card model'],
      ['host', 20, 'Working on Summary card model'],
      ['host', 50, 'Stopped: Summary card model']
    ])
    expect(card.updates.at(-1)).toMatchObject({
      body: 'Kleron quit',
      next: 'Resume, discard or continue it in chat.'
    })
    // A stopped run keeps the inbox's actions.
    expect(card.item?.actions).toEqual(['resume', 'discard', 'continue', 'open'])
    expect(card.run?.state).toBe('interrupted')

    // Re-syncing with nothing new adds nothing.
    expect(sync()[0].updates).toHaveLength(3)

    // Resolved, it leaves the inbox; the card stays and says so.
    store.updateRun('r1', {
      recovery: { stopReason: 'Kleron quit', resolution: 'discarded' }
    })
    const settled = sync()
    expect(settled).toHaveLength(1)
    expect(settled[0].item).toBeNull()
    expect(settled[0].updates.at(-1)?.headline).toBe('Discarded: Summary card model')
  })

  it("leaves a supervisor turn's steer card to the turn: no host lines while it runs or after", () => {
    const told = { supervise: { text: 'Stop the docs upkeep' } }
    store.insertRun(run({ trigger: 'steer', goalRef: null, recovery: told }))
    store.upsertCard({
      id: 'run:r1',
      kind: 'steer',
      runId: 'r1',
      accessId: 'm1',
      createdAt: 10,
      update: { at: 10, author: 'host', headline: 'You told Pip: “Stop the docs upkeep”' }
    })
    store.updateRun('r1', { state: 'running', startedAt: 20 })
    sync()
    store.updateRun('r1', { state: 'done', finishedAt: 30, summary: 'Stopped it.' })
    store.upsertCard({
      id: 'run:r1',
      kind: 'steer',
      runId: 'r1',
      accessId: 'm1',
      createdAt: 10,
      update: { at: 30, author: 'supervisor', headline: 'Pip did one thing' }
    })
    const [card] = sync()
    expect(card).toMatchObject({ id: 'run:r1', kind: 'steer', item: null })
    expect(card.updates.map((u) => [u.author, u.headline])).toEqual([
      ['host', 'You told Pip: “Stop the docs upkeep”'],
      ['supervisor', 'Pip did one thing']
    ])
    expect(card.run?.state).toBe('done')
  })

  it('upserts a run card by its run, whatever id the writer used', () => {
    store.insertRun(run())
    store.upsertCard({
      id: 'some-ulid',
      kind: 'run',
      runId: 'r1',
      accessId: 'm1',
      createdAt: 10,
      update: { at: 15, author: 'agent', headline: 'Reading the spec' }
    })
    const cards = sync()
    expect(cards.map((c) => c.id)).toEqual(['some-ulid'])
    expect(cards[0].updates.map((u) => u.author)).toEqual(['agent', 'host'])
  })

  it("keeps the host's attachments when re-deriving the same words without them (SK9)", () => {
    store.insertRun(run({ state: 'done', startedAt: 20, finishedAt: 30, summary: 'Wrote it.' }))
    const artifact = {
      kind: 'artifact' as const,
      artifactId: '01abc-notes',
      artifactType: 'markdown' as const,
      title: 'Notes',
      version: 1
    }
    const done = { headline: 'Done: Summary card model', body: 'Wrote it.' }
    const draft = (
      attachments?: (typeof artifact)[]
    ): Parameters<FamiliarStore['upsertCard']>[0] => ({
      id: 'run:r1',
      kind: 'run',
      runId: 'r1',
      accessId: 'm1',
      createdAt: 10,
      update: { at: 30, author: 'host', ...done, ...(attachments && { attachments }) }
    })
    expect(store.upsertCard(draft([artifact])).changed).toBe(true)
    const [card] = sync()
    expect(card.updates).toHaveLength(1)
    expect(card.updates[0].attachments).toEqual([artifact])
    // The same words with something new attached are news.
    expect(store.upsertCard(draft([artifact, { ...artifact, version: 2 }])).changed).toBe(true)
    expect(
      cardAttachments(store.getCard('run:r1')!).map((a) => a.kind === 'artifact' && a.version)
    ).toEqual([1, 2])
  })

  it('nests an approval under its run card', () => {
    store.insertRun(run({ state: 'waiting-approval', startedAt: 20 }))
    store.insertApproval(approval())
    const cards = sync()
    expect(cards.map((c) => [c.id, c.kind])).toEqual([
      ['approval:a1', 'action'],
      ['run:r1', 'run']
    ])
    const action = cards[0]
    expect(action).toMatchObject({ runId: 'r1', approvalId: 'a1', accessId: 'm1' })
    expect(action.updates.at(-1)).toMatchObject({
      author: 'host',
      headline: 'Push familiar/ws31-1 to origin',
      next: 'Approve or deny it.'
    })
    expect(action.item?.actions).toEqual(['approve', 'deny', 'open'])
    expect(cards[1].updates.at(-1)?.headline).toBe('Waiting for your approval: Summary card model')

    store.decideApproval('a1', 'approved', 60)
    const decided = sync().find((c) => c.id === 'approval:a1')!
    expect(decided.item).toBeNull()
    expect(decided.updates.at(-1)).toMatchObject({
      at: 60,
      headline: 'Approved: Push familiar/ws31-1 to origin'
    })
  })

  it("moves a pending approval's card with it to the run that resumes its run", () => {
    store.insertRun(run({ state: 'waiting-approval', startedAt: 20 }))
    store.insertApproval(approval())
    sync()
    store.insertRun(run({ id: 'r2', trigger: 'resume', state: 'waiting-approval', createdAt: 40 }))
    store.updateRun('r1', { recovery: { resolution: 'resumed', resumedBy: 'r2' } })
    expect(store.moveApprovals('r1', 'r2')).toBe(1)
    const cards = sync()
    // The feed nests an approval under its card's run, so the card has to follow.
    expect(cards.find((c) => c.id === 'approval:a1')).toMatchObject({ runId: 'r2' })
    expect(cards.find((c) => c.id === 'approval:a1')?.item?.actions).toContain('approve')
  })

  it('pins the digest until it is marked read', () => {
    store.insertRun(run({ state: 'running', startedAt: 90 }))
    store.saveBrief(brief())
    let cards = sync()
    expect(cards.map((c) => [c.id, c.kind, c.pinned])).toEqual([
      [`brief:${TODAY}`, 'digest', true],
      ['run:r1', 'run', false]
    ])
    expect(cards[0].updates.at(-1)).toMatchObject({
      headline: `Brief for ${TODAY}`,
      body: 'Two runs landed while you were away.'
    })

    expect(store.markCardRead(`brief:${TODAY}`, 100)?.readAt).toBe(100)
    expect(store.markCardRead(`brief:${TODAY}`, 200)?.readAt).toBe(100)
    cards = sync()
    expect(cards.map((c) => [c.id, c.pinned])).toEqual([
      ['run:r1', false],
      [`brief:${TODAY}`, false]
    ])
  })

  it("quotes the narrative's opening paragraph when the brief has one", () => {
    store.saveBrief(
      brief({ narrative: 'I fixed the tray badge for you.\n\nOne approval waits on you.' })
    )
    expect(sync()[0].updates.at(-1)).toMatchObject({ body: 'I fixed the tray badge for you.' })
  })

  it('puts the brief on its request, pinned until read, and never derives a digest for it (P2)', () => {
    store.insertRun(run({ state: 'running', startedAt: 90 }))
    store.saveBrief(brief({ narrative: 'Two runs landed.' }))
    const id = briefRequestId(TODAY)
    store.upsertCard({
      id,
      kind: 'request',
      runId: null,
      accessId: 'm1',
      request: {
        source: 'schedule',
        filing: { by: 'explicit', directiveId: 'dir_m1' },
        pins: [],
        origin: { schedule: { sourceId: 'brief', slotAt: 40 } },
        digest: { day: TODAY }
      },
      createdAt: 40,
      update: { at: 40, author: 'host', headline: `Brief for ${TODAY}`, body: 'Two runs landed.' }
    })
    let cards = sync()
    expect(cards.map((c) => [c.id, c.kind, c.pinned, c.item?.kind ?? null])).toEqual([
      [id, 'request', true, 'brief'],
      ['run:r1', 'run', false, null]
    ])
    expect(store.getCard(`brief:${TODAY}`)).toBeNull()

    store.markCardRead(id, 100)
    cards = sync()
    expect(cards.map((c) => [c.id, c.pinned])).toEqual([
      ['run:r1', false],
      [id, false]
    ])
  })

  it('gives a host run (an upkeep scan) no card of its own: its request says what it found', () => {
    const recovery = { stage: 'collecting', executor: HOST_EXECUTOR }
    store.insertRun(run({ trigger: 'schedule', goalRef: null, state: 'running', recovery }))
    expect(sync()).toEqual([])
    store.updateRun('r1', { state: 'done', finishedAt: 20 })
    expect(sync()).toEqual([])
  })

  it('lists a live card however old it is', () => {
    store.insertRun(run({ id: 'old', createdAt: 1 }))
    for (let i = 0; i < 3; i++) {
      store.upsertCard({
        id: `steer:${i}`,
        kind: 'steer',
        runId: null,
        accessId: null,
        createdAt: 100 + i,
        update: { at: 100 + i, author: 'supervisor', headline: `Steered ${i}` }
      })
    }
    const cards = syncCards({ store, inbox: store.listInbox(TODAY) }, 2)
    expect(cards.map((c) => c.id)).toEqual(['steer:2', 'steer:1', 'run:old'])
  })
})

describe('chain cards (spec-familiar-chains §4.8)', () => {
  let store: FamiliarStore
  const feed = {
    workstream: 'WS31',
    merged: 0,
    total: 3,
    current: null
  }
  const names: Record<string, string> = { t1: 'WS31-1', t2: 'WS31-2', t3: 'WS31-3' }
  const sync = (now = 1_000): ReturnType<typeof syncCards> =>
    syncCards({
      store,
      inbox: store.listInbox(TODAY),
      chains: store.listChains(),
      describeChain: (c) => ({
        accessId: 'm1',
        feed: { chain: c, ...feed },
        events: {
          cardName: (id) => names[id] ?? id,
          getRun: (id) => store.getRun(id),
          handoff: (id) => (id === 't1' ? 'Card types live in shared/familiar/types.ts.' : null)
        }
      }),
      now: () => now
    })
  const chainCard = (cards: ReturnType<typeof syncCards>): ReturnType<typeof syncCards>[number] =>
    cards.find((c) => c.kind === 'chain')!

  beforeEach(() => {
    store = openStore().store
    seedAccess(store, projectAccess())
    store.insertOwnership({
      id: 'o1',
      accessId: 'm1',
      projectRoot: '/repo',
      workstream: 'WS31',
      status: 'active',
      createdAt: 1
    })
  })

  it('keeps one card per chain, adding each step as it merges with its handoff note', () => {
    store.insertRun(
      run({ id: 's1', state: 'running', startedAt: 20, recovery: { chain: { chainId: 'c1' } } })
    )
    store.insertChain(
      chain({
        status: 'running',
        steps: [{ taskId: 't1', runIds: ['s1'], outcome: 'pending', startedAt: 20 }]
      })
    )
    let card = chainCard(sync())
    expect(card.id).toBe('chain:c1')
    expect(card.chain?.workstream).toBe('WS31')
    expect(card.updates.map((u) => u.headline)).toEqual([
      'Started familiar/ws31-1',
      'Working on WS31-1'
    ])

    store.updateChainStep('c1', 't1', { outcome: 'merged', endedAt: 40 })
    sync()
    sync()
    card = chainCard(sync())
    expect(card.updates.map((u) => u.headline)).toEqual([
      'Started familiar/ws31-1',
      'Working on WS31-1',
      'Merged WS31-1'
    ])
    expect(card.updates.at(-1)).toMatchObject({
      author: 'host',
      key: 'merged:t1',
      body: 'Card types live in shared/familiar/types.ts.'
    })
    expect(store.listCards().filter((c) => c.kind === 'chain')).toHaveLength(1)
  })

  it('puts a park on the chain card, with its step run under it carrying no actions', () => {
    store.insertRun(
      run({
        id: 's2',
        state: 'failed',
        finishedAt: 60,
        recovery: { chain: { chainId: 'c1' }, branch: 'wt/x' }
      })
    )
    store.insertChain(
      chain({
        status: 'parked',
        waitReason: 'WS31-2 failed twice',
        steps: [
          {
            taskId: 't2',
            runIds: ['s2'],
            outcome: 'failed',
            failure: { kind: 'checks', output: 'lint: 2 new errors' },
            startedAt: 30,
            endedAt: 60
          }
        ]
      })
    )
    const cards = sync(2_000)
    const card = chainCard(cards)
    expect(card.item?.kind).toBe('chain')
    expect(card.item?.actions).toContain('skip-card')
    expect(card.updates.at(-1)).toMatchObject({
      headline: 'Parked on WS31-2',
      body: 'WS31-2 failed twice',
      at: 2_000
    })
    const step = cards.find((c) => c.id === 'run:s2')!
    expect(step.item).toBeNull()
    // A later sync doesn't restamp the park.
    expect(chainCard(sync(3_000)).updates.at(-1)?.at).toBe(2_000)
  })

  it('leaves an old stopped chain without a card alone', () => {
    store.insertChain(chain({ status: 'stopped' }))
    expect(sync().some((c) => c.kind === 'chain')).toBe(false)
  })
})

describe('deriveCards', () => {
  it('maps every inbox item kind to a card', () => {
    const stopped = run({ id: 'r2', state: 'parked', recovery: { stopReason: 'Budget hit' } })
    const failed = run({ id: 'r3', state: 'failed', finishedAt: 70 })
    const landRun = run({ id: 'r4', state: 'parked' })
    const runs: Record<string, Run> = { r1: run(), r2: stopped, r3: failed, r4: landRun }
    const items: { [K in InboxItem['kind']]: Extract<InboxItem, { kind: K }> } = {
      approval: {
        kind: 'approval',
        id: 'approval:a1',
        createdAt: 30,
        approval: approval(),
        actions: ['approve', 'deny', 'open']
      },
      run: {
        kind: 'run',
        id: 'run:r2',
        createdAt: 20,
        run: stopped,
        actions: ['resume', 'discard', 'open']
      },
      chain: {
        kind: 'chain',
        id: 'chain:c1',
        createdAt: 70,
        chain: chain(),
        step: {
          taskId: '01STEP',
          runIds: ['r3'],
          outcome: 'failed',
          failure: { kind: 'checks', output: 'lint: 2 new errors' },
          startedAt: 60,
          endedAt: 70
        },
        run: failed,
        card: { ref: 'WS31-2', title: 'Agent-authored cards' },
        dependents: [],
        actions: ['retry', 'skip-card', 'stop-chain', 'open']
      },
      episode: {
        kind: 'episode',
        id: 'episode:c2',
        createdAt: 80,
        chain: chain({
          id: 'c2',
          landing: {
            baseSha: 'b',
            tip: 't',
            title: 'WS31',
            body: '',
            summary: 'Land WS31',
            runIds: ['r4'],
            failure: { kind: 'conflict', output: 'src/a.ts' }
          }
        }),
        projectRoot: '/repo',
        cards: [],
        actions: ['retry', 'stop-chain', 'open']
      },
      'catch-up': {
        kind: 'catch-up',
        id: 'catch-up:s1',
        createdAt: 90,
        offer: { sourceId: 's1', label: 'Stale branches · kleron', slotAt: 85, offeredAt: 90 },
        actions: ['run-now', 'skip']
      },
      brief: {
        kind: 'brief',
        id: `brief:${TODAY}`,
        createdAt: 40,
        brief: brief(),
        actions: ['open']
      }
    }

    const derived = deriveCards(Object.values(items), [], (id) => runs[id] ?? null)
    const byId = Object.fromEntries(derived.map((d) => [d.draft.id, d]))
    expect(Object.keys(byId).sort()).toEqual(
      ['approval:a1', 'run:r1', 'run:r2', 'run:r3', 'catch-up:s1', `brief:${TODAY}`].sort()
    )
    expect(byId['approval:a1'].draft).toMatchObject({ kind: 'action', runId: 'r1' })
    expect(byId['run:r1'].item).toBeNull()
    expect(byId['run:r2'].draft.update).toMatchObject({
      headline: 'Stopped: 01CARD',
      body: 'Budget hit',
      next: 'Resume or discard it.'
    })
    // A chain parked on a failed step derives its step run's card; the park's
    // actions and the chain's landing ride on the chain's card (syncCards).
    expect(byId['run:r3'].item).toBeNull()
    expect(byId['run:r3'].draft.update).toMatchObject({
      headline: 'Failed: Agent-authored cards',
      body: 'lint: 2 new errors'
    })
    expect(byId['run:r3'].draft.update.next).toBeUndefined()
    expect(byId['catch-up:s1'].draft).toMatchObject({ kind: 'action', runId: null })
    expect(byId['catch-up:s1'].draft.update.headline).toBe('Missed: Stale branches · kleron')
    expect(byId[`brief:${TODAY}`].draft.kind).toBe('digest')
    for (const d of derived) expect(d.draft.update.author).toBe('host')
  })
})
