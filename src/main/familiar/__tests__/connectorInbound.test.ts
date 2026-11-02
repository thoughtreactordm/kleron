import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Approval, FamiliarCard, ProjectAccess, Run } from '../../../shared/familiar/types'
import { ConnectorHub } from '../connectors/hub'
import { createInboundHandler, type InboundDeps } from '../connectors/inbound'
import { approvalActionId, renderNotice } from '../connectors/render'
import type {
  ChatConnector,
  ConnectorBinding,
  ConnectorConfig,
  ConnectorRef,
  ConnectorStatus,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from '../connectors/types'
import type { FamiliarStore } from '../store'
import { openStore } from './storeHarness'

const closers: (() => void)[] = []
afterEach(() => {
  while (closers.length) closers.pop()!()
})

const BINDING: ConnectorBinding = {
  provider: 'discord',
  guildId: 'g1',
  channelId: 'c1',
  ownerUserId: 'u1',
  pairedAt: 1
}

const APPROVAL: Approval = {
  id: 'ap1',
  runId: 'run1',
  action: 'push',
  brand: 'claude',
  tool: 'Bash',
  summary: 'git push origin familiar/ws31-70',
  why: 'Tests and lint pass.',
  impact: 'A new branch on origin.',
  grant: { kind: 'git', action: 'push', target: 'familiar/ws31-70', remote: 'origin' },
  payload: {},
  payloadHash: 'abcdef0123456789',
  status: 'pending',
  createdAt: 1,
  decidedAt: null,
  deliveries: []
}

const run = (over: Partial<Run>): Run =>
  ({
    id: 'run1',
    accessId: 'acc1',
    trigger: 'goal',
    goalRef: null,
    state: 'running',
    worktree: null,
    recovery: null,
    costUsd: 0,
    summary: null,
    createdAt: 1,
    startedAt: 1,
    finishedAt: null,
    ...over
  }) as Run

const CARD = {
  id: 'request:r1',
  kind: 'request',
  runId: 'run1',
  accessId: 'acc1',
  updates: [{ at: 1, author: 'owner', headline: 'Fix the flaky login test' }],
  readAt: null,
  createdAt: 1,
  updatedAt: 1
} as FamiliarCard

const ACCESS = { id: 'acc1', name: 'Kleron' } as ProjectAccess

interface Harness {
  handle: (e: InboundEvent) => Promise<void>
  deps: InboundDeps
  config: ConnectorConfig
  approvals: Map<string, Approval>
  accesses: ProjectAccess[]
  runs: Run[]
  refs: ConnectorRef[]
  posted: OutboundMessage[]
  engine: {
    approve: ReturnType<typeof vi.fn>
    deny: ReturnType<typeof vi.fn>
    supervise: ReturnType<typeof vi.fn>
    replyToRequest: ReturnType<typeof vi.fn>
  }
}

function harness(): Harness {
  const approvals = new Map<string, Approval>([[APPROVAL.id, { ...APPROVAL }]])
  const runs: Run[] = [run({ requestId: CARD.id })]
  const refs: ConnectorRef[] = []
  const posted: OutboundMessage[] = []
  // Every access here is active; `kind` is all the fake filters on.
  const accesses: ProjectAccess[] = [{ ...ACCESS, kind: 'project' } as ProjectAccess]
  const config: ConnectorConfig = {
    enabled: true,
    provider: 'discord',
    detail: 'summaries',
    allowApprove: true,
    events: { approval: true, parked: true, finished: true, brief: true }
  }
  const decide = (status: 'approved' | 'denied'): ReturnType<typeof vi.fn> =>
    vi.fn((id: string) => {
      const a = approvals.get(id)!
      const next = { ...a, status, decidedAt: new Date(2026, 10, 1, 14, 2).getTime() }
      approvals.set(id, next)
      return next
    })
  const engine = {
    approve: decide('approved'),
    deny: decide('denied'),
    supervise: vi.fn(),
    replyToRequest: vi.fn()
  }
  const deps: InboundDeps = {
    store: {
      getApproval: (id) => approvals.get(id) ?? null,
      getRun: (id) => runs.find((r) => r.id === id) ?? null,
      getCard: (id) => (id === CARD.id ? CARD : null),
      getBrief: () => null,
      getAccess: (id) => (id === ACCESS.id ? ACCESS : null),
      listAccesses: (f = {}) => accesses.filter((a) => !f.kind || a.kind === f.kind),
      findConnectorRef: (_p, by) =>
        refs.find((r) => 'threadId' in by && r.threadId === by.threadId && r.kind === 'request') ??
        null,
      listApprovals: (f = {}) =>
        [...approvals.values()].filter((a) => !f.status || a.status === f.status),
      listRuns: (q = {}) => runs.filter((r) => !q.states || q.states.includes(r.state))
    } as InboundDeps['store'],
    engine: () => engine as unknown as ReturnType<InboundDeps['engine']>,
    pauseAccesses: vi.fn(() => [ACCESS]),
    resumeAccesses: vi.fn(() => []),
    settings: () => config,
    name: () => 'Pip',
    post: async (msg) => {
      posted.push(msg)
    }
  }
  const handler = createInboundHandler(deps)
  return {
    handle: (e) => handler(e, BINDING),
    deps,
    config,
    approvals,
    accesses,
    runs,
    refs,
    posted,
    engine
  }
}

/** A button click; `acks` collects what the message was edited to. */
function click(actionId: string): { event: InboundEvent; acks: OutboundMessage[] } {
  const acks: OutboundMessage[] = []
  return {
    acks,
    event: {
      kind: 'action',
      actionId,
      userId: 'u1',
      ref: { provider: 'discord', channelId: 'c1', messageId: 'm1' },
      ack: async (outcome) => {
        acks.push(outcome)
      }
    }
  }
}

function command(
  name: 'tell' | 'status' | 'pause' | 'resume',
  args: Record<string, string> = {}
): { event: InboundEvent; replies: OutboundMessage[] } {
  const replies: OutboundMessage[] = []
  return {
    replies,
    event: {
      kind: 'command',
      name,
      args,
      userId: 'u1',
      channelId: 'c1',
      reply: async (msg) => {
        replies.push(msg)
      }
    }
  }
}

const text = (
  body: string,
  over: Partial<Extract<InboundEvent, { kind: 'text' }>> = {}
): InboundEvent =>
  ({ kind: 'text', text: body, userId: 'u1', channelId: 'c1', ...over }) as InboundEvent

const lastLine = (msg: OutboundMessage): string => msg.lines[msg.lines.length - 1]

describe('connector inbound: approval buttons (C9)', () => {
  it('approves through RunEngine with via connector and edits the message to the outcome, without buttons', async () => {
    const h = harness()
    const { event, acks } = click(approvalActionId(APPROVAL, true))
    await h.handle(event)
    expect(h.engine.approve).toHaveBeenCalledWith('ap1', 'connector')
    expect(acks).toHaveLength(1)
    expect(acks[0].actions).toBeUndefined()
    expect(acks[0].title).toBe('Pip wants to push')
    expect(lastLine(acks[0])).toBe('Approved from Discord, 14:02.')
    expect(acks[0].mentionOwner).toBeUndefined()
  })

  it('denies through RunEngine with via connector', async () => {
    const h = harness()
    const { event, acks } = click(approvalActionId(APPROVAL, false))
    await h.handle(event)
    expect(h.engine.deny).toHaveBeenCalledWith('ap1', 'connector')
    expect(h.engine.approve).not.toHaveBeenCalled()
    expect(lastLine(acks[0])).toBe('Denied from Discord, 14:02.')
  })

  it.each(['approved', 'denied', 'expired'] as const)(
    'refuses an approval already %s, saying so',
    async (status) => {
      const h = harness()
      h.approvals.set('ap1', { ...APPROVAL, status })
      const { event, acks } = click(approvalActionId(APPROVAL, true))
      await h.handle(event)
      expect(h.engine.approve).not.toHaveBeenCalled()
      expect(acks[0].actions).toBeUndefined()
      expect(lastLine(acks[0])).toBe(`Already ${status}.`)
    }
  )

  it('refuses a button whose hash no longer matches the approval', async () => {
    const h = harness()
    const { event, acks } = click('fa:ap1:a:00000000')
    await h.handle(event)
    expect(h.engine.approve).not.toHaveBeenCalled()
    expect(acks[0].actions).toBeUndefined()
    expect(lastLine(acks[0])).toMatch(/doesn't match the request any more/)
  })

  it('refuses an approval that is gone, and a button that is not an approval', async () => {
    const h = harness()
    const gone = click('fa:nope:a:abcdef01')
    await h.handle(gone.event)
    expect(gone.acks[0].title).toMatch(/nope is gone from Kleron/)
    const odd = click('something-else')
    await h.handle(odd.event)
    expect(odd.acks[0].title).toMatch(/doesn't know this button/)
    expect(h.engine.approve).not.toHaveBeenCalled()
    expect(h.engine.deny).not.toHaveBeenCalled()
  })

  it('refuses clicks on old buttons once allowApprove is off', async () => {
    const h = harness()
    h.config.allowApprove = false
    const { event, acks } = click(approvalActionId(APPROVAL, true))
    await h.handle(event)
    expect(h.engine.approve).not.toHaveBeenCalled()
    expect(acks[0].actions).toBeUndefined()
    expect(lastLine(acks[0])).toMatch(/Deciding from Discord is off/)
  })

  it('edits in the error when RunEngine refuses (an expired run)', async () => {
    const h = harness()
    h.engine.approve.mockImplementation(() => {
      throw new Error('Run run1 has already ended, so approval #ap1 expired.')
    })
    const { event, acks } = click(approvalActionId(APPROVAL, true))
    await h.handle(event)
    expect(lastLine(acks[0])).toMatch(/^Not approved: Run run1 has already ended/)
  })

  it('keeps an edit to the title and the outcome at counts detail', async () => {
    const h = harness()
    h.config.detail = 'counts'
    const { event, acks } = click(approvalActionId(APPROVAL, true))
    await h.handle(event)
    expect(acks[0]).toEqual({
      title: 'Pip needs your approval',
      lines: ['Approved from Discord, 14:02.']
    })
  })
})

describe('connector inbound: Tells and thread replies (C10)', () => {
  it('turns a plain message in the channel into a Tell from the connector, posting nothing back', async () => {
    const h = harness()
    await h.handle(text('  Check the nightly build  '))
    expect(h.engine.supervise).toHaveBeenCalledWith({
      text: 'Check the nightly build',
      origin: 'connector'
    })
    expect(h.posted).toEqual([])
  })

  it("sends a reply in a request's thread to replyToRequest", async () => {
    const h = harness()
    h.refs.push({
      provider: 'discord',
      kind: 'request',
      itemId: CARD.id,
      channelId: 'c1',
      messageId: 'm1',
      threadId: 't1',
      createdAt: 1
    })
    await h.handle(text('Also run the e2e suite', { threadId: 't1' }))
    expect(h.engine.replyToRequest).toHaveBeenCalledWith(
      CARD.id,
      'Also run the e2e suite',
      'connector'
    )
    expect(h.engine.supervise).not.toHaveBeenCalled()
  })

  it("replies RunEngine's error in the request's thread instead of swallowing it", async () => {
    const h = harness()
    h.refs.push({
      provider: 'discord',
      kind: 'request',
      itemId: CARD.id,
      channelId: 'c1',
      messageId: 'm1',
      threadId: 't1',
      createdAt: 1
    })
    h.engine.replyToRequest.mockImplementation(() => {
      throw new Error('Keep it under 4000 characters.')
    })
    await h.handle(text('x'.repeat(5000), { threadId: 't1' }))
    expect(h.posted).toEqual([
      { threadKey: CARD.id, title: 'Keep it under 4000 characters.', lines: [] }
    ])
  })

  it("replies a Tell's error in the channel", async () => {
    const h = harness()
    h.engine.supervise.mockImplementation(() => {
      throw new Error('Keep it under 4000 characters.')
    })
    await h.handle(text('too long'))
    expect(h.posted).toEqual([{ title: 'Keep it under 4000 characters.', lines: [] }])
  })

  it("doesn't act on a reply in a thread that isn't a request, and says so", async () => {
    const h = harness()
    await h.handle(text('hello?', { threadId: 'other' }))
    expect(h.engine.replyToRequest).not.toHaveBeenCalled()
    expect(h.engine.supervise).not.toHaveBeenCalled()
    expect(h.posted[0].title).toMatch(/isn't a Pip request/)
  })

  it('ignores attachments with a short reply, and still acts on the text', async () => {
    const h = harness()
    await h.handle(text('', { attachments: 1 }))
    expect(h.engine.supervise).not.toHaveBeenCalled()
    expect(h.posted[0].title).toMatch(/Type what you want instead/)

    await h.handle(text('Summarise this', { attachments: 2 }))
    expect(h.engine.supervise).toHaveBeenCalledWith({ text: 'Summarise this', origin: 'connector' })
    expect(h.posted[1].title).toMatch(/only your text went through/)
  })

  it('does not echo the owner: a finished notice after a connector reply carries the supervisor update only', () => {
    const h = harness()
    const card = {
      ...CARD,
      updates: [
        ...CARD.updates,
        { at: 2, author: 'supervisor', headline: 'Found the race' },
        { at: 3, author: 'owner', headline: 'Also run the e2e suite' }
      ]
    } as FamiliarCard
    const rendered = renderNotice(
      { kind: 'report', title: 'Done', body: '', itemId: CARD.id, connector: 'finished' },
      'finished',
      {
        store: { ...h.deps.store, getCard: () => card },
        config: h.config,
        name: 'Pip'
      }
    )
    expect(rendered.message.lines).toEqual(['Found the race'])
    expect(JSON.stringify(rendered.message)).not.toContain('e2e suite')
  })
})

describe('connector inbound: commands', () => {
  it('/tell opens a request from the connector and confirms ephemerally', async () => {
    const h = harness()
    const { event, replies } = command('tell', { text: 'Draft the release notes' })
    await h.handle(event)
    expect(h.engine.supervise).toHaveBeenCalledWith({
      text: 'Draft the release notes',
      origin: 'connector'
    })
    expect(replies[0].title).toMatch(/^Told Pip\./)
  })

  it("/tell replies RunEngine's error", async () => {
    const h = harness()
    h.engine.supervise.mockImplementation(() => {
      throw new Error('Say what Familiar should do.')
    })
    const { event, replies } = command('tell', { text: ' ' })
    await h.handle(event)
    expect(replies).toEqual([{ title: 'Say what Familiar should do.', lines: [] }])
  })

  const OSCINE = { id: 'acc2', name: 'Oscine', kind: 'project' } as ProjectAccess

  it('/tell with several projects and none picked asks for one by name', async () => {
    const h = harness()
    h.accesses.push(OSCINE)
    const { event, replies } = command('tell', { text: 'Draft the release notes' })
    await h.handle(event)
    expect(h.engine.supervise).not.toHaveBeenCalled()
    expect(replies[0].title).toBe(
      'Several projects could take this. Run /tell again with project: Kleron or Oscine.'
    )
  })

  it('/tell unpinned still goes through with a personal access', async () => {
    const h = harness()
    h.accesses.push(OSCINE, { id: 'p', name: 'Me', kind: 'personal' } as ProjectAccess)
    await h.handle(command('tell', { text: 'Plan my week' }).event)
    expect(h.engine.supervise).toHaveBeenCalledWith({ text: 'Plan my week', origin: 'connector' })
  })

  it.each([
    ['the id autocomplete fills in', 'acc2'],
    ['a typed name', ' oscine ']
  ])('/tell project: pins the access from %s', async (_, project) => {
    const h = harness()
    h.accesses.push(OSCINE)
    await h.handle(command('tell', { text: 'Tag the new albums', project }).event)
    expect(h.engine.supervise).toHaveBeenCalledWith({
      text: 'Tag the new albums',
      origin: 'connector',
      scope: { accessId: 'acc2' },
      pins: [{ kind: 'access', id: 'acc2', label: '@access Oscine' }]
    })
  })

  it('/tell project: an unknown name lists the ones there are', async () => {
    const h = harness()
    h.accesses.push(OSCINE)
    const { event, replies } = command('tell', { text: 'x', project: 'Nope' })
    await h.handle(event)
    expect(h.engine.supervise).not.toHaveBeenCalled()
    expect(replies[0].title).toBe(
      'No active project is called Nope. Run /tell again with project: Kleron or Oscine.'
    )
  })

  it('channel text with several projects points at /tell project', async () => {
    const h = harness()
    h.accesses.push(OSCINE)
    await h.handle(text('Summarise this'))
    expect(h.engine.supervise).not.toHaveBeenCalled()
    expect(h.posted.at(-1)?.title).toBe(
      'Several projects could take this. Use /tell with project: Kleron or Oscine.'
    )
  })

  it("autocompletes /tell's project from the active projects", async () => {
    const h = harness()
    h.accesses.push(OSCINE, { id: 'p', name: 'Osc personal', kind: 'personal' } as ProjectAccess)
    const respond = vi.fn(async () => {})
    await h.handle({
      kind: 'suggest',
      name: 'tell',
      option: 'project',
      query: 'OSC',
      userId: 'u1',
      channelId: 'c1',
      respond
    })
    expect(respond).toHaveBeenCalledWith([{ name: 'Oscine', value: 'acc2' }])
  })

  it("/status lists what waits on you and what's running", async () => {
    const h = harness()
    h.runs.push(run({ id: 'run2', state: 'parked', summary: 'Upgrade Electron' }))
    h.runs.push(run({ id: 'run3', state: 'queued' }))
    const { event, replies } = command('status')
    await h.handle(event)
    expect(replies[0].title).toBe('Pip: status')
    expect(replies[0].lines).toEqual([
      '1 approval and 1 parked run wait on you.',
      '• Approve: git push origin familiar/ws31\\-70 (#ap1)',
      '• Parked: Upgrade Electron \\(Kleron\\)',
      '1 run running, 1 queued.',
      '• Fix the flaky login test \\(Kleron\\)'
    ])
  })

  it('/pause and /resume call FamiliarHost and say what changed', async () => {
    const h = harness()
    const pause = command('pause')
    await h.handle(pause.event)
    expect(h.deps.pauseAccesses).toHaveBeenCalledTimes(1)
    expect(pause.replies[0].title).toMatch(/^Paused Kleron\. No new runs start/)
    const resume = command('resume')
    await h.handle(resume.event)
    expect(h.deps.resumeAccesses).toHaveBeenCalledTimes(1)
    expect(resume.replies[0].title).toMatch(/Nothing to resume/)
  })
})

describe('connector inbound: through the hub', () => {
  class Fake implements ChatConnector {
    readonly provider = 'discord' as const
    sent: OutboundMessage[] = []
    onInbound: ((e: InboundEvent) => void) | null = null
    async start(onInbound: (e: InboundEvent) => void): Promise<void> {
      this.onInbound = onInbound
    }
    async stop(): Promise<void> {
      this.onInbound = null
    }
    async send(msg: OutboundMessage): Promise<MessageRef> {
      this.sent.push(msg)
      return {
        provider: 'discord',
        channelId: 'c1',
        messageId: `m${this.sent.length}`,
        threadId: 't9'
      }
    }
    edits = 0
    async edit(): Promise<void> {
      this.edits++
    }
    status(): ConnectorStatus {
      return { state: 'connected' }
    }
  }

  async function wired(): Promise<{
    h: Harness
    hub: ConnectorHub
    adapter: Fake
    store: FamiliarStore
  }> {
    const { db, store } = openStore()
    closers.push(() => db.close())
    store.saveConnectorBinding(BINDING)
    const h = harness()
    const adapter = new Fake()
    const hub = new ConnectorHub({
      store,
      settings: () => h.config,
      createAdapter: () => adapter,
      inbound: createInboundHandler({ ...h.deps, post: (msg) => hub.post(msg) })
    })
    await hub.sync()
    return { h, hub, adapter, store }
  }

  it("ignores another user's click: nothing is decided and the message isn't touched", async () => {
    const { h, adapter } = await wired()
    const stranger = click(approvalActionId(APPROVAL, true))
    adapter.onInbound!({ ...stranger.event, userId: 'u2' } as InboundEvent)
    const owner = click(approvalActionId(APPROVAL, true))
    adapter.onInbound!(owner.event)
    await vi.waitFor(() => expect(owner.acks).toHaveLength(1))
    expect(stranger.acks).toEqual([])
    expect(h.engine.approve).toHaveBeenCalledTimes(1)
  })

  it("posts an error in the request's thread through the adapter and keeps the thread mapped", async () => {
    const { h, hub, adapter, store } = await wired()
    h.engine.supervise.mockImplementation(() => {
      throw new Error('Keep it under 4000 characters.')
    })
    adapter.onInbound!(text('too long'))
    await vi.waitFor(() => expect(adapter.sent).toHaveLength(1))
    expect(adapter.sent[0].title).toBe('Keep it under 4000 characters.')
    // A post into a request's thread records the thread, so later replies find the request.
    await hub.post({ threadKey: CARD.id, title: 'x', lines: [] })
    expect(store.findConnectorRef('discord', { threadId: 't9' })?.itemId).toBe(CARD.id)
  })
})
