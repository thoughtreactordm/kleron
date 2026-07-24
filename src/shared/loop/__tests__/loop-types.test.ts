/**
 * LM-01 smoke: barrel is electron-free and importable under vitest
 * (see vitest-no-electron-stub). Structural sanity only — no runtime.
 */
import { describe, expect, it } from 'vitest'
import {
  LOOP_CHANGED_CHANNEL,
  LOOP_EXECUTOR_IDS,
  LOOP_EXECUTOR_OPTIONS,
  LOOP_GRAPH_VERSION,
  LOOP_RUN_EVENT_CHANNEL,
  OURO_CONVERSATION_PREFIX,
  REMOTE_EXEC_CONTRACTS,
  isOuroConversationId,
  isOuroStreamTerminalId,
  loopExecutorLabel,
  loopExecutorOption,
  remoteExecContract,
  type Executor,
  type GuardSpec,
  type LoopGraph,
  type LoopNode,
  type LoopRunEvent,
  type RunState
} from '../index'

describe('shared/loop barrel', () => {
  it('exports schema + executor id + IPC channel constants', () => {
    expect(LOOP_GRAPH_VERSION).toBe(1)
    expect(LOOP_CHANGED_CHANNEL).toBe('loop:changed')
    expect(LOOP_RUN_EVENT_CHANNEL).toBe('loop:run-event')
    expect(LOOP_EXECUTOR_IDS.LOCAL_AGENT).toBe('local-agent')
    expect(LOOP_EXECUTOR_IDS.DELEGATE).toBe('delegate')
    expect(LOOP_EXECUTOR_IDS.CLAUDE_CLOUD).toBe('claude-cloud')
    expect(LOOP_EXECUTOR_IDS.CODEX_CLOUD).toBe('codex-cloud')
    expect(OURO_CONVERSATION_PREFIX).toBe('ouro-')
    expect(isOuroConversationId('ouro-local-agent:run1')).toBe(true)
    expect(isOuroStreamTerminalId('stream:ouro-local-agent:run1')).toBe(true)
    expect(isOuroStreamTerminalId('stream:real-chat-id')).toBe(false)
  })

  it('exports LM-19 executor picker catalog covering all registry ids', () => {
    const ids = LOOP_EXECUTOR_OPTIONS.map((o) => o.id)
    expect(ids).toEqual(Object.values(LOOP_EXECUTOR_IDS))
    expect(loopExecutorOption(LOOP_EXECUTOR_IDS.LOCAL_AGENT)?.locality).toBe('local')
    expect(loopExecutorOption(LOOP_EXECUTOR_IDS.CLAUDE_CLOUD)?.locality).toBe('cloud')
    expect(loopExecutorLabel(LOOP_EXECUTOR_IDS.DELEGATE)).toBe('Local model')
    expect(loopExecutorLabel('unknown-exec')).toBe('unknown-exec')
  })

  it('accepts a minimal LoopRunEvent payload', () => {
    const event: LoopRunEvent = {
      type: 'run-started',
      runId: '01TEST',
      graphId: 'fix-until-green',
      state: {
        status: 'running',
        iteration: 0,
        budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
        activeNodeId: 't1'
      },
      at: new Date().toISOString()
    }
    expect(event.type).toBe('run-started')
    expect(event.state.status).toBe('running')
  })

  it('accepts a minimal Task→Guard→LoopBack graph', () => {
    const nodes: LoopNode[] = [
      {
        id: 't1',
        kind: 'task',
        position: { x: 0, y: 0 },
        prompt: 'fix the failing test',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
      },
      {
        id: 'g1',
        kind: 'guard',
        position: { x: 200, y: 0 },
        guard: {
          deterministic: [{ kind: 'iterations', max: 5 }, { kind: 'testsPass' }],
          judge: {
            model: 'ollama:qwen3:8b',
            rubric: 'Stop when tests are green.',
            returns: ['continue', 'stop', 'escalate']
          },
          onTrigger: 'pause'
        } satisfies GuardSpec
      },
      {
        id: 'b1',
        kind: 'branch',
        position: { x: 400, y: 0 },
        routes: { continue: 'lb1', stop: 'done-sink', escalate: 't1' }
      },
      {
        id: 'lb1',
        kind: 'loop-back',
        position: { x: 400, y: 160 },
        targetNodeId: 't1',
        maxIterations: 5
      }
    ]

    const graph: LoopGraph = {
      version: LOOP_GRAPH_VERSION,
      id: 'fix-until-green',
      name: 'Fix until green',
      nodes,
      edges: [
        { id: 'e1', source: 't1', target: 'g1' },
        { id: 'e2', source: 'g1', target: 'b1' },
        { id: 'e3', source: 'b1', target: 'lb1', kind: 'branch', label: 'continue' },
        { id: 'e4', source: 'lb1', target: 't1' }
      ],
      defaults: { maxIterations: 10, tokenBudget: 200_000 },
      entryNodeId: 't1'
    }

    expect(graph.nodes).toHaveLength(4)
    expect(graph.version).toBe(1)
  })

  it('types an Executor dispatch→poll→cancel contract', async () => {
    const fake: Executor = {
      id: 'fake',
      async dispatch() {
        return { id: 'h1', executorId: 'fake' }
      },
      async poll() {
        return { handleId: 'h1', status: 'done', output: 'ok' }
      },
      async cancel() {
        return
      }
    }

    const handle = await fake.dispatch({
      runId: 'r1',
      nodeId: 't1',
      iteration: 0,
      prompt: 'hi'
    })
    const status = await fake.poll(handle)
    expect(status.status).toBe('done')

    const run: RunState = {
      status: 'idle',
      iteration: 0,
      budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
      activeNodeId: null
    }
    expect(run.status).toBe('idle')
  })

  it('exposes RemoteExecContract recipes from the LM-16 spike', () => {
    expect(REMOTE_EXEC_CONTRACTS.length).toBeGreaterThanOrEqual(3)
    const bg = remoteExecContract('claude', 'claude-local-bg')
    expect(bg?.liveSmokeProven).toBe(true)
    expect(bg?.commands.dispatch).toContain('--bg')
    const codex = remoteExecContract('codex', 'codex-cloud')
    expect(codex?.commands.dispatch).toContain('codex cloud exec')
    expect(codex?.liveSmokeProven).toBe(false)
    expect(codex?.statusMap.ready).toBe('done')
    expect(codex?.statusMap.pending).toBe('pending')
    expect(codex?.statusMap.error).toBe('failed')
  })
})
