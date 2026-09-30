import { describe, it, expect, beforeEach } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useAgentRunsStore } from '../agentRuns'
import { useChatStore } from '../chat'
import { useWorktreesStore } from '../worktrees'
import type { HandoffData, AgentCostData, StreamEvent } from '@shared/streamEvents'
import type { WorktreeInfo } from '../../types/worktree'

// ---------------------------------------------------------------------------
// C1 regression guards: a first-class AgentRun must appear for every
// stream-session agent (worktree AND FAFO); worktree is a *property* of a run;
// metrics from the parser feed attribute to the owning conversation, never leak
// across concurrent runs.
// ---------------------------------------------------------------------------

function cost(agentId: string, costUsd: number): AgentCostData {
  return {
    agentId,
    inputTokens: 0,
    outputTokens: 0,
    costUsd,
    cacheCreateTokens: 0,
    cacheReadTokens: 0
  }
}

function handoff(convId: string, files: string[], costUsd: number): HandoffData {
  return {
    agentId: streamTerminal(convId),
    agentLabel: 'Claude',
    completedAt: 2_000,
    filesChanged: files.map((path) => ({ path, action: 'modified' as const })),
    decisions: [],
    warnings: [],
    cost: cost(streamTerminal(convId), costUsd)
  }
}

function worktree(convId: string, overrides: Partial<WorktreeInfo> = {}): WorktreeInfo {
  return {
    id: `wt-${convId}`,
    branch: `wt/${convId}`,
    path: `/tmp/${convId}`,
    status: 'running',
    agentLabel: 'Claude',
    terminalId: '',
    conversationId: convId,
    createdAt: '2026-06-01T00:00:00Z',
    ...overrides
  }
}

describe('agentRuns store — run derivation', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    // Subscribe the store to the (mocked) parser feed.
    useAgentRunsStore().init()
  })

  it('materializes a run for a stream-session agent from the parser feed', () => {
    const runs = useAgentRunsStore()
    expect(runs.runs).toHaveLength(0)

    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('conv-a'), { agentLabel: 'Claude' })
    )

    expect(runs.runs).toHaveLength(1)
    const run = runs.runs[0]
    expect(run.conversationId).toBe('conv-a')
    expect(run.terminalId).toBe('stream:conv-a')
    expect(run.agentLabel).toBe('Claude')
  })

  it('materializes a run for a registered one-shot (non-stream) agent', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    // Focus a real conversation, then register a one-shot terminal under it the
    // way a kickoff does (this records the terminal→conversation owner + model).
    chat.currentConversationId = 'conv-oneshot'
    chat.startAgentMessage('term-cursor', 'Cursor', 'simple-icons:cursor', 'composer-2')

    mock.emitParserEvent(streamEvent('agent:started', 'term-cursor', { agentLabel: 'Cursor' }))

    const run = runs.byConversationId('conv-oneshot')
    expect(run).toBeDefined()
    expect(run!.agentLabel).toBe('Cursor')
    expect(run!.model).toBe('composer-2')
  })

  it('ignores an unregistered non-stream terminal (cannot attribute to a conversation)', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', 'term-unknown', { agentLabel: 'Cursor' }))
    expect(runs.runs).toHaveLength(0)
  })

  it('starts a new run when the model changes mid-conversation; the prior run is frozen done', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('multi')

    // First model: opus — accrues some cost.
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))
    mock.emitParserCost(cost(term, 0.4))

    // Switch to a different model (the next turn registers the new model).
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))

    const forConv = runs.runs.filter((r) => r.conversationId === 'multi')
    expect(forConv.map((r) => r.model).sort()).toEqual(['claude-opus-4-8', 'claude-sonnet-4-6'])

    const opus = forConv.find((r) => r.model === 'claude-opus-4-8')!
    const sonnet = forConv.find((r) => r.model === 'claude-sonnet-4-6')!
    // Prior model's run keeps its metrics but is frozen done; only the current
    // model can be live.
    expect(opus.status).toBe('done')
    expect(opus.costUsd).toBe(0.4)
    expect(sonnet.status).toBe('running')
    // byConversationId prefers the live (current-model) run for the sidebar badge.
    expect(runs.byConversationId('multi')!.model).toBe('claude-sonnet-4-6')
  })

  it('FAFO run reports (main) with no worktree id', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('fafo'), { agentLabel: 'Claude' })
    )

    const run = runs.byConversationId('fafo')
    expect(run).toBeDefined()
    expect(run!.worktreeId).toBeUndefined()
    expect(run!.branch).toBe('(main)')
  })

  it('worktree run exposes the worktree as a property of the run', () => {
    const runs = useAgentRunsStore()
    useWorktreesStore().add(worktree('conv-wt'))

    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('conv-wt'), { agentLabel: 'Claude' })
    )

    const run = runs.byConversationId('conv-wt')
    expect(run).toBeDefined()
    expect(run!.worktreeId).toBe('wt-conv-wt')
    expect(run!.branch).toBe('wt/conv-wt')
  })

  it('surfaces a rehydrated worktree binding as a run even with no feed activity', () => {
    const runs = useAgentRunsStore()
    useWorktreesStore().add(worktree('rehydrated'))
    // No parser events emitted — the worktree binding alone must yield a run.
    const run = runs.byConversationId('rehydrated')
    expect(run).toBeDefined()
    expect(run!.worktreeId).toBe('wt-rehydrated')
    expect(run!.agentLabel).toBe('Claude') // falls back to worktree.agentLabel
  })

  it('reflects live session status from the chat store', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()

    // Drive a live stream turn: startAgentMessage keys state by convId.
    chat.startAgentMessage(streamTerminal('live'), 'Claude')
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('live'), { agentLabel: 'Claude' })
    )

    expect(runs.byConversationId('live')!.status).toBe('running')
    expect(runs.runningRuns.map((r) => r.conversationId)).toContain('live')

    // Completing the turn (error path) flips it to history.
    chat.completeAgentMessage(streamTerminal('live'), true, 'error')
    expect(runs.byConversationId('live')!.status).toBe('error')
    expect(runs.historyRuns.map((r) => r.conversationId)).toContain('live')
  })
})

describe('agentRuns store — metric attribution', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  it('attributes cost / turns / files to the owning conversation only', () => {
    const runs = useAgentRunsStore()

    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('a'), { agentLabel: 'Claude' })
    )
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('b'), { agentLabel: 'Claude' })
    )

    // Conversation a: cost, two completed turns, a 3-file handoff.
    mock.emitParserCost(cost(streamTerminal('a'), 0.5))
    mock.emitParserEvent(streamEvent('turn:end', streamTerminal('a')))
    mock.emitParserEvent(streamEvent('turn:end', streamTerminal('a')))
    mock.emitParserHandoff(handoff('a', ['x.ts', 'y.ts', 'z.ts'], 0.5))

    // Conversation b: a single cost update, no turns, no files.
    mock.emitParserCost(cost(streamTerminal('b'), 1.25))

    const a = runs.byConversationId('a')!
    const b = runs.byConversationId('b')!

    expect(a.costUsd).toBe(0.5)
    expect(a.turnCount).toBe(2)
    expect(a.filesChanged).toBe(3)

    expect(b.costUsd).toBe(1.25)
    expect(b.turnCount).toBe(0)
    expect(b.filesChanged).toBe(0)
  })

  it('prefers the CLI authoritative turnCount over counting turn:end', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(
      streamEvent('turn:end', streamTerminal('c'), { agentLabel: 'Claude', turnCount: 7 })
    )
    expect(runs.byConversationId('c')!.turnCount).toBe(7)
  })

  it('clear() drops all run metrics', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('a'), { agentLabel: 'Claude' })
    )
    expect(runs.runs).toHaveLength(1)
    runs.clear()
    expect(runs.runs).toHaveLength(0)
  })
})

// WS25-17: a streamed event for one run must not hand every other run card a new
// object, or the Agents panel re-patches its whole list on each event.
describe('agentRuns store — structural sharing', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  /** One finished run (`done`) and one live run (`live`), both with metrics. */
  function seedRuns(): void {
    const chat = useChatStore()
    const done = streamTerminal('done')
    chat.startAgentMessage(done, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', done, { agentLabel: 'Claude' }))
    chat.completeAgentMessage(done, true, 'error')

    const live = streamTerminal('live')
    chat.startAgentMessage(live, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(streamEvent('agent:started', live, { agentLabel: 'Claude' }))
  }

  it('keeps the object for a run the event did not touch', () => {
    const runs = useAgentRunsStore()
    seedRuns()
    const before = runs.byConversationId('done')!

    mock.emitParserEvent(streamEvent('agent:reasoning', streamTerminal('live')))
    mock.emitParserCost(cost(streamTerminal('live'), 0.3))

    expect(runs.byConversationId('done')).toBe(before)
  })

  it('keeps the history array when only the live run changed', () => {
    const runs = useAgentRunsStore()
    seedRuns()
    const history = runs.historyRuns

    mock.emitParserEvent(streamEvent('agent:reasoning', streamTerminal('live')))

    expect(runs.historyRuns).toBe(history)
  })

  it('gives the live run a new object carrying its new metrics', () => {
    const runs = useAgentRunsStore()
    seedRuns()
    const before = runs.byConversationId('live')!

    mock.emitParserCost(cost(streamTerminal('live'), 0.3))

    const after = runs.byConversationId('live')!
    expect(after).not.toBe(before)
    expect(after.costUsd).toBe(0.3)
    expect(runs.runningRuns).toContain(after)
  })

  it('keeps the runs array when a recompute changes nothing', () => {
    const runs = useAgentRunsStore()
    seedRuns()
    const list = runs.runs

    // A conversation with no run: `runs` recomputes, but no run's fields differ.
    const chat = useChatStore()
    chat.conversations.push({ ...chat.conversations[0], id: 'no-run', title: 'No run' })

    expect(runs.runs).toBe(list)
  })
})

// WS25-17: streamed chunks advance a run's activity time at most once a second,
// but a turn-ending event always records the exact time.
describe('agentRuns store — activity time', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  const term = streamTerminal('clock')
  const at = (timestamp: number): Partial<StreamEvent> => ({ agentLabel: 'Claude', timestamp })

  it('keeps the live run object for chunks within the same second', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', term, at(10_100)))
    const before = runs.byConversationId('clock')!

    mock.emitParserEvent(streamEvent('agent:reasoning', term, at(10_400)))
    mock.emitParserEvent(streamEvent('agent:reasoning', term, at(10_900)))

    expect(runs.byConversationId('clock')).toBe(before)
    expect(before.updatedAt).toBe(new Date(10_100).toISOString())
  })

  it('advances activity time once the second changes', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', term, at(10_100)))
    mock.emitParserEvent(streamEvent('agent:reasoning', term, at(11_200)))

    expect(runs.byConversationId('clock')!.updatedAt).toBe(new Date(11_200).toISOString())
  })

  it('stamps the exact time on a turn-ending event within the same second', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', term, at(10_100)))
    mock.emitParserEvent(streamEvent('turn:end', term, at(10_800)))

    expect(runs.byConversationId('clock')!.updatedAt).toBe(new Date(10_800).toISOString())
  })

  it('stamps the exact time on a handoff within the same second', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', term, at(10_100)))
    mock.emitParserHandoff({ ...handoff('clock', ['a.ts'], 0.1), completedAt: 10_800 })

    expect(runs.byConversationId('clock')!.updatedAt).toBe(new Date(10_800).toISOString())
  })
})

describe('agentRuns store — deletion', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  it('deleteRun removes a single run from the panel and SQLite, keeping the conversation', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('conv-d')

    // A finished (terminal) run.
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))
    chat.completeAgentMessage(term, true, 'error')
    expect(runs.byConversationId('conv-d')).toBeDefined()

    runs.deleteRun('conv-d', 'claude-opus-4-8')

    expect(runs.byConversationId('conv-d')).toBeUndefined()
    expect(mock.api.chatDeleteAgentRun).toHaveBeenCalledWith('conv-d', 'claude-opus-4-8')
  })

  it('clearHistory deletes terminal runs but keeps active ones', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()

    // One live run, one finished run.
    const live = streamTerminal('live')
    chat.startAgentMessage(live, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', live, { agentLabel: 'Claude' }))

    const done = streamTerminal('done')
    chat.startAgentMessage(done, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(streamEvent('agent:started', done, { agentLabel: 'Claude' }))
    chat.completeAgentMessage(done, true, 'error')

    expect(runs.runningRuns).toHaveLength(1)
    expect(runs.historyRuns).toHaveLength(1)

    runs.clearHistory()

    expect(runs.historyRuns).toHaveLength(0)
    expect(runs.runningRuns.map((r) => r.conversationId)).toEqual(['live'])
  })

  it('dropConversation prunes all of a conversation’s runs (ghost fix on delete)', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('gone')

    // Two models used in one conversation → two runs.
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))
    expect(runs.runs.filter((r) => r.conversationId === 'gone')).toHaveLength(2)

    // Simulate conversation deletion: chat store forgets it, store prunes metrics.
    chat.deleteConversation('gone')
    runs.dropConversation('gone')

    expect(runs.runs.filter((r) => r.conversationId === 'gone')).toHaveLength(0)
  })
})
