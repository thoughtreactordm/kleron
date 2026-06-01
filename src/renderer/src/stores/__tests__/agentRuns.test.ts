import { describe, it, expect, beforeEach } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useAgentRunsStore } from '../agentRuns'
import { useChatStore } from '../chat'
import { useWorktreesStore } from '../worktrees'
import type { HandoffData, AgentCostData } from '@shared/streamEvents'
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

  it('ignores one-shot / ollama terminals (no stream: prefix)', () => {
    const runs = useAgentRunsStore()
    mock.emitParserEvent(streamEvent('agent:started', 'term-1', { agentLabel: 'Cursor' }))
    mock.emitParserEvent(streamEvent('agent:started', 'ollama:abc', { agentLabel: 'Ollama' }))
    expect(runs.runs).toHaveLength(0)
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
