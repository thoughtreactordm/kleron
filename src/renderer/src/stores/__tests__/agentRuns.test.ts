import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useAgentRunsStore } from '../agentRuns'
import { useChatStore } from '../chat'
import { useWorktreesStore } from '../worktrees'
import type { HandoffData, AgentCostData, StreamEvent } from '@shared/streamEvents'
import type { WorktreeInfo } from '../../types/worktree'
import type { AgentRun } from '@shared/agents/run'

// Regression guards: every stream-session agent gets a first-class AgentRun, worktree and FAFO
// alike. Worktree is a property of a run, and parser metrics attribute to the owning conversation
// and never leak across concurrent runs.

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

  it('shows the icon of the agent that ran each run, not the conversation icon', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('switched')
    // Created with Claude selected, then switched to Kiro before the first send.
    chat.conversations = [
      {
        id: 'switched',
        title: 'Switched',
        pinned: false,
        agentIcon: 'simple-icons:anthropic',
        createdAt: 0,
        updatedAt: 0,
        messageCount: 0,
        lastMessagePreview: null,
        titleManuallySet: false
      }
    ]

    chat.startAgentMessage(term, 'Kiro', 'i-tabler-ghost', 'claude-sonnet-4.5')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Kiro' }))
    expect(runs.byConversationId('switched')!.agentIcon).toBe('i-tabler-ghost')

    // A later Claude run gets its own icon; the frozen Kiro run keeps the ghost.
    chat.startAgentMessage(term, 'Claude', 'simple-icons:anthropic', 'claude-opus-5-5')
    mock.emitParserEvent(streamEvent('agent:started', term, { agentLabel: 'Claude' }))
    const icons = Object.fromEntries(
      runs.runs.filter((r) => r.conversationId === 'switched').map((r) => [r.model, r.agentIcon])
    )
    expect(icons).toEqual({
      'claude-sonnet-4.5': 'i-tabler-ghost',
      'claude-opus-5-5': 'simple-icons:anthropic'
    })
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
    expect(runs.runningGroups.map((g) => g.conversationId)).toContain('live')

    // Completing the turn (error path) flips it to history.
    chat.completeAgentMessage(streamTerminal('live'), true, 'error')
    expect(runs.byConversationId('live')!.status).toBe('error')
    expect(runs.historyGroups.map((g) => g.conversationId)).toContain('live')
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

  it('goes on counting when a chat is resumed in a new session', () => {
    const runs = useAgentRunsStore()
    const usage = (turnCount: number, sessionStartedAt: number): void =>
      mock.emitParserEvent(
        streamEvent('agent:usage', streamTerminal('d'), { turnCount, sessionStartedAt })
      )
    usage(1, 100)
    // The turn's end is not a second turn, and neither is another report of the same count.
    mock.emitParserEvent(streamEvent('turn:end', streamTerminal('d')))
    usage(1, 100)
    usage(2, 100)
    expect(runs.byConversationId('d')!.turnCount).toBe(2)

    usage(0, 200)
    expect(runs.byConversationId('d')!.turnCount).toBe(2)
    usage(1, 200)
    expect(runs.byConversationId('d')!.turnCount).toBe(3)
    expect(runs.turnsFor('d')).toBe(3)
  })

  it('counts on from a session that reports no start time', () => {
    const runs = useAgentRunsStore()
    const session = (): void => {
      mock.emitParserEvent(streamEvent('agent:started', streamTerminal('k')))
      mock.emitParserEvent(streamEvent('agent:usage', streamTerminal('k'), { turnCount: 1 }))
      mock.emitParserEvent(streamEvent('turn:end', streamTerminal('k')))
    }
    session()
    session()
    expect(runs.byConversationId('k')!.turnCount).toBe(2)
  })
})

// A streamed event for one run must not hand every other run card a new object, or the Agents
// panel re-patches its whole list on each event.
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
    const history = runs.historyGroups

    mock.emitParserEvent(streamEvent('agent:reasoning', streamTerminal('live')))

    expect(runs.historyGroups).toBe(history)
  })

  it('gives the live run a new object carrying its new metrics', () => {
    const runs = useAgentRunsStore()
    seedRuns()
    const before = runs.byConversationId('live')!

    mock.emitParserCost(cost(streamTerminal('live'), 0.3))

    const after = runs.byConversationId('live')!
    expect(after).not.toBe(before)
    expect(after.costUsd).toBe(0.3)
    expect(runs.conversationGroups.find((g) => g.conversationId === 'live')!.runs).toContain(after)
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

// Streamed chunks advance a run's activity time at most once a second, but a turn-ending event
// always records the exact time.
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

    expect(runs.runningGroups).toHaveLength(1)
    expect(runs.historyGroups).toHaveLength(1)

    runs.clearHistory()

    expect(runs.historyGroups).toHaveLength(0)
    expect(runs.runningGroups.map((g) => g.conversationId)).toEqual(['live'])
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

describe('agentRuns store — conversation groups', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  /** One conversation that ran opus (with cost) then switched to sonnet. */
  function seedModelSwitch(convId: string): void {
    const chat = useChatStore()
    const term = streamTerminal(convId)
    // Cost rides on parser events with explicit times: ingestCost stamps the
    // wall clock, which would out-date the harness's near-epoch timestamps.
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('turn:end', term, { costUsd: 0.4, timestamp: 10_000 }))
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(streamEvent('turn:end', term, { costUsd: 0.25, timestamp: 20_000 }))
  }

  function askUser(convId: string): void {
    useChatStore().ingestPermissionRequest(streamTerminal(convId), {
      requestId: `ask-${convId}`,
      toolName: 'AskUserQuestion',
      toolInput: {}
    })
  }

  it('folds a model switch into one group with both models and the summed cost', () => {
    const runs = useAgentRunsStore()
    seedModelSwitch('multi')

    expect(runs.runs.filter((r) => r.conversationId === 'multi')).toHaveLength(2)
    expect(runs.conversationGroups).toHaveLength(1)
    const group = runs.conversationGroups[0]
    expect(group.runs).toHaveLength(2)
    expect(group.models).toEqual(['claude-sonnet-4-6', 'claude-opus-4-8'])
    expect(group.costUsd).toBeCloseTo(0.65)
    expect(group.startedAt).toBe(group.runs.map((r) => r.startedAt!).sort()[0])
    expect(group.updatedAt).toBe(group.runs[0].updatedAt)
  })

  it('sums token counts across a conversation’s runs per field', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('tok')
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(
      streamEvent('agent:usage', term, {
        inputTokens: 1_000,
        outputTokens: 200,
        cacheReadTokens: 5_000,
        timestamp: 10_000
      })
    )
    // Cumulative snapshots: the later one replaces, never adds to, the earlier.
    mock.emitParserEvent(
      streamEvent('agent:usage', term, {
        inputTokens: 1_500,
        outputTokens: 300,
        cacheReadTokens: 8_000,
        timestamp: 11_000
      })
    )
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    mock.emitParserEvent(
      streamEvent('agent:usage', term, { inputTokens: 500, outputTokens: 50, timestamp: 20_000 })
    )

    const group = runs.conversationGroups.find((g) => g.conversationId === 'tok')!
    expect(group.inputTokens).toBe(2_000)
    expect(group.outputTokens).toBe(350)
    // Only the opus run reported cache reads; nobody reported cache writes.
    expect(group.cacheReadTokens).toBe(8_000)
    expect(group.cacheCreateTokens).toBeUndefined()
  })

  it('leaves tokens undefined for a run whose brand reports none', () => {
    const runs = useAgentRunsStore()
    seedModelSwitch('no-tokens')
    const group = runs.conversationGroups.find((g) => g.conversationId === 'no-tokens')!
    expect(group.runs.every((r) => r.inputTokens === undefined)).toBe(true)
    expect(group.inputTokens).toBeUndefined()
    expect(group.outputTokens).toBeUndefined()
  })

  it('takes the live run’s status over a newer frozen run', () => {
    const runs = useAgentRunsStore()
    seedModelSwitch('multi')
    // The superseded opus run is 'done'; the current sonnet run is live.
    expect(runs.conversationGroups[0].status).toBe('running')
    expect(runs.runningGroups.map((g) => g.conversationId)).toEqual(['multi'])
    expect(runs.historyGroups).toHaveLength(0)
  })

  it('falls back to the newest run’s status when nothing is live', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    seedModelSwitch('multi')
    chat.completeAgentMessage(streamTerminal('multi'), true, 'error')

    expect(runs.conversationGroups[0].status).toBe('error')
    expect(runs.historyGroups.map((g) => g.conversationId)).toEqual(['multi'])
    expect(runs.runningGroups).toHaveLength(0)
  })

  it('lists only displayable models, without duplicates', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('enum')
    chat.startAgentMessage(term, 'Antigravity', undefined, 'MODEL_PLACEHOLDER_M318')
    mock.emitParserEvent(streamEvent('agent:started', term))
    chat.startAgentMessage(term, 'Antigravity', undefined, 'inherit')
    mock.emitParserEvent(streamEvent('agent:started', term))
    chat.startAgentMessage(term, 'Antigravity', undefined, 'gemini-3-pro')
    mock.emitParserEvent(streamEvent('agent:started', term))

    const group = runs.conversationGroups[0]
    expect(group.runs).toHaveLength(3)
    expect(group.models).toEqual(['gemini-3-pro'])
  })

  it('orders groups by newest activity and hides the (main) branch', () => {
    const runs = useAgentRunsStore()
    useWorktreesStore().add(worktree('older'))
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('older'), { timestamp: 5_000 })
    )
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('newer'), { timestamp: 9_000 })
    )

    expect(runs.conversationGroups.map((g) => g.conversationId)).toEqual(['newer', 'older'])
    const [newer, older] = runs.conversationGroups
    expect(newer.branch).toBeUndefined()
    expect(newer.worktreeId).toBeUndefined()
    expect(older.branch).toBe('wt/older')
    expect(older.worktreeId).toBe('wt-older')
  })

  it('shows a conversation that needs input only under needsInputGroups', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    const term = streamTerminal('ask')
    chat.startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
    mock.emitParserEvent(streamEvent('agent:started', term))
    askUser('ask')

    expect(runs.needsInputGroups.map((g) => g.conversationId)).toEqual(['ask'])
    expect(runs.runningGroups).toHaveLength(0)
    expect(runs.idleGroups).toHaveLength(0)
    expect(runs.historyGroups).toHaveLength(0)
  })

  it('keeps an untouched group’s object when another conversation streams', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(
      streamEvent('agent:started', streamTerminal('quiet'), { timestamp: 1_000 })
    )
    mock.emitParserEvent(streamEvent('agent:started', streamTerminal('busy'), { timestamp: 2_000 }))
    const quiet = runs.conversationGroups.find((g) => g.conversationId === 'quiet')
    const busy = runs.conversationGroups.find((g) => g.conversationId === 'busy')

    mock.emitParserCost(cost(streamTerminal('busy'), 1))

    expect(runs.conversationGroups.find((g) => g.conversationId === 'quiet')).toBe(quiet)
    expect(runs.conversationGroups.find((g) => g.conversationId === 'busy')).not.toBe(busy)
  })

  it('deleteConversationRuns removes every run for the conversation', () => {
    const runs = useAgentRunsStore()
    seedModelSwitch('multi')

    runs.deleteConversationRuns('multi')

    expect(runs.conversationGroups).toHaveLength(0)
    expect(mock.api.chatDeleteAgentRun).toHaveBeenCalledWith('multi', 'claude-opus-4-8')
    expect(mock.api.chatDeleteAgentRun).toHaveBeenCalledWith('multi', 'claude-sonnet-4-6')
  })

  it('clearHistory removes whole finished conversations and spares live ones', () => {
    const runs = useAgentRunsStore()
    const chat = useChatStore()
    seedModelSwitch('finished')
    chat.completeAgentMessage(streamTerminal('finished'), true, 'error')
    seedModelSwitch('live')

    runs.clearHistory()

    expect(runs.conversationGroups.map((g) => g.conversationId)).toEqual(['live'])
    expect(runs.conversationGroups[0].runs).toHaveLength(2)
  })

  it('reports a failed run delete through notifyError', async () => {
    const toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', streamTerminal('conv-f')))
    ;(mock.api.chatDeleteAgentRun as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('disk full')
    )

    runs.deleteRun('conv-f', '')
    await vi.waitFor(() => expect(toast).toHaveBeenCalled())

    expect(toast.mock.calls[0][0]).toMatchObject({
      title: "Couldn't delete the agent run record",
      description: expect.stringContaining('may come back when the project reloads')
    })
    vi.unstubAllGlobals()
  })
})

describe('agentRuns store — tool and time activity (WS9-27)', () => {
  let mock: ApiMock
  const term = streamTerminal('act')

  beforeEach(() => {
    vi.useFakeTimers()
    // Waits are stamped with the wall clock; keep it on the events' clock.
    vi.setSystemTime(0)
    mock = setupHarness()
    useAgentRunsStore().init()
    useChatStore().startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function emit(
    type: StreamEvent['type'],
    timestamp: number,
    extra: Partial<StreamEvent> = {}
  ): void {
    mock.emitParserEvent(streamEvent(type, term, { timestamp, ...extra }))
  }

  function run(): AgentRun {
    return useAgentRunsStore().byConversationId('act')!
  }

  it('counts each call once per call id, and an error once per call id', () => {
    emit('agent:tool-use', 1_000, { callId: 'a', toolName: 'Read' })
    emit('agent:tool-result', 1_100, { callId: 'a' })
    emit('agent:shell-cmd', 1_200, { callId: 'b', toolName: 'Bash' })
    emit('agent:tool-result', 1_300, { callId: 'b', isError: true })
    emit('agent:tool-result', 1_301, { callId: 'b', isError: true })
    emit('agent:file-edit', 1_400, { callId: 'c', toolName: 'Edit' })
    // A result with no announcement still counts as a call.
    emit('agent:tool-result', 1_500, { callId: 'd', isError: true })

    expect(run().toolCalls).toBe(4)
    expect(run().toolErrors).toBe(2)
  })

  it('counts only results for events without a call id (Codex)', () => {
    emit('agent:tool-use', 1_000, { toolName: 'web_fetch' })
    emit('agent:tool-use', 1_100, { toolName: 'web_fetch' })
    emit('agent:tool-result', 1_200, { isError: false })
    emit('agent:tool-result', 1_300, { isError: true })

    expect(run().toolCalls).toBe(2)
    expect(run().toolErrors).toBe(1)
  })

  it('sums busy time per turn, leaving idle gaps out', () => {
    emit('turn:start', 1_000)
    emit('turn:end', 4_000)
    emit('turn:start', 10_000)
    expect(run().busySince).toBe(new Date(10_000).toISOString())
    emit('turn:end', 12_000)

    expect(run().busyMs).toBe(5_000)
    expect(run().busySince).toBeUndefined()
  })

  it('times a wait on input and pauses the busy clock while it is open', async () => {
    const chat = useChatStore()
    emit('turn:start', 1_000)
    vi.setSystemTime(3_000)
    chat.ingestPermissionRequest(term, {
      requestId: 'q',
      toolName: 'AskUserQuestion',
      toolInput: {}
    })
    await nextTick()
    expect(run().waitingSince).toBe(new Date(3_000).toISOString())
    expect(run().busySince).toBeUndefined()

    vi.setSystemTime(8_000)
    chat.clearPermissions('act')
    await nextTick()
    emit('turn:end', 9_000)

    const r = run()
    expect(r.waitingMs).toBe(5_000)
    expect(r.busyMs).toBe(3_000)
    const wall = Date.parse(r.updatedAt!) - Date.parse(r.startedAt!)
    expect(r.busyMs! + r.waitingMs!).toBeLessThanOrEqual(wall)
  })

  it('shows no waiting time for a Codex run that never waited', () => {
    emit('agent:usage', 1_000, { usageSource: 'codex', inputTokens: 10 })
    expect(run().waitingMs).toBeUndefined()
    expect(run().busyMs).toBe(0)
  })

  it('sums activity across a conversation’s runs', () => {
    emit('agent:tool-use', 1_000, { callId: 'a' })
    emit('turn:start', 1_000)
    emit('turn:end', 2_000)
    useChatStore().startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-sonnet-4-6')
    emit('agent:tool-use', 3_000, { callId: 'b' })
    emit('turn:start', 3_000)
    emit('turn:end', 6_000)

    const group = useAgentRunsStore().conversationGroups[0]
    expect(group.toolCalls).toBe(2)
    expect(group.busyMs).toBe(4_000)
  })
})

describe('agentRuns store — worktree churn (WS9-28)', () => {
  let mock: ApiMock
  const term = streamTerminal('churn')

  beforeEach(() => {
    vi.useFakeTimers()
    mock = setupHarness()
    useAgentRunsStore().init()
    useChatStore().startAgentMessage(term, 'Claude', 'simple-icons:claude', 'claude-opus-4-8')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const churnMock = (): ReturnType<typeof vi.fn> =>
    mock.api.worktreeChurn as ReturnType<typeof vi.fn>

  it('reads churn once per burst of turn ends, debounced, never on other events', async () => {
    useWorktreesStore().add(worktree('churn'))
    await nextTick()
    await vi.runAllTimersAsync()
    churnMock().mockClear()
    churnMock().mockResolvedValue({ files: 9, additions: 412, deletions: 38 })

    mock.emitParserEvent(streamEvent('agent:tool-use', term, { callId: 'a' }))
    await vi.runAllTimersAsync()
    expect(churnMock()).not.toHaveBeenCalled()

    mock.emitParserEvent(streamEvent('turn:end', term))
    mock.emitParserEvent(streamEvent('turn:waiting', term))
    await vi.runAllTimersAsync()
    expect(churnMock()).toHaveBeenCalledTimes(1)
    expect(churnMock().mock.calls[0][0]).toBe('wt-churn')

    const run = useAgentRunsStore().byConversationId('churn')!
    expect([run.diffFiles, run.linesAdded, run.linesRemoved]).toEqual([9, 412, 38])
  })

  it('re-reads on worktree status change and keeps the last numbers once it is gone', async () => {
    const worktrees = useWorktreesStore()
    worktrees.add(worktree('churn'))
    mock.emitParserEvent(streamEvent('turn:start', term))
    churnMock().mockResolvedValue({ files: 2, additions: 10, deletions: 1 })
    await nextTick()
    await vi.runAllTimersAsync()

    churnMock().mockClear()
    churnMock().mockResolvedValue({ files: 3, additions: 20, deletions: 4 })
    worktrees.updateStatus('wt-churn', 'discarding')
    await nextTick()
    await vi.runAllTimersAsync()
    expect(churnMock()).toHaveBeenCalledTimes(1)

    // Gone: a transient failure keeps the last-known numbers.
    churnMock().mockRejectedValue(new Error('Worktree wt-churn no longer exists.'))
    worktrees.remove('wt-churn')
    mock.emitParserEvent(streamEvent('turn:end', term))
    await vi.runAllTimersAsync()

    const run = useAgentRunsStore().byConversationId('churn')!
    expect([run.diffFiles, run.linesAdded, run.linesRemoved]).toEqual([3, 20, 4])
    expect(run.branch).toBe('wt/churn')
  })

  it('never reads churn for a main-checkout run', async () => {
    mock.emitParserEvent(streamEvent('turn:end', term))
    await vi.runAllTimersAsync()
    expect(churnMock()).not.toHaveBeenCalled()
    expect(useAgentRunsStore().byConversationId('churn')!.linesAdded).toBeUndefined()
  })
})
