import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ExecHandle,
  ExecStatus,
  Executor,
  LoopGraph,
  LoopRunEvent,
  NodeExecution
} from '../../../shared/loop'
import { LOOP_GRAPH_VERSION } from '../../../shared/loop'
import { createMemoryLoopRunService, type LoopRunService } from './LoopRunService'
import { createExecutorRegistry, type ExecutorRegistry } from './executors/ExecutorRegistry'
import { OuroRuntime, createOuroRuntime, predicateTripped } from './OuroRuntime'
import type { BoardCardSnapshot, BoardKanbanPort } from './OuroRuntime'

/** Sync fake: first poll → done. Async fake: first poll → pending, second → done. */
function createFakeExecutor(
  id: string,
  opts: {
    mode?: 'sync' | 'async'
    tokens?: number
    /** Hold dispatch until signal aborts (for kill tests). */
    hangUntilAbort?: boolean
    onDispatch?: (execution: NodeExecution) => void
  } = {}
): Executor & { cancelled: string[]; dispatches: NodeExecution[] } {
  const cancelled: string[] = []
  const dispatches: NodeExecution[] = []
  const polls = new Map<string, number>()
  const mode = opts.mode ?? 'sync'

  return {
    id,
    cancelled,
    dispatches,
    async dispatch(execution: NodeExecution): Promise<ExecHandle> {
      dispatches.push(execution)
      opts.onDispatch?.(execution)
      if (opts.hangUntilAbort) {
        await new Promise<void>((_, reject) => {
          if (execution.signal?.aborted) {
            reject(new Error('aborted'))
            return
          }
          const onAbort = (): void => {
            execution.signal?.removeEventListener('abort', onAbort)
            reject(new Error('aborted'))
          }
          execution.signal?.addEventListener('abort', onAbort)
          // Never resolve unless aborted — kill path.
        })
      }
      const handleId = `${id}:${execution.runId}:${execution.nodeId}:${execution.iteration}:${dispatches.length}`
      polls.set(handleId, 0)
      return {
        id: handleId,
        executorId: id,
        ...(mode === 'async' ? { remoteId: `remote-${handleId}` } : {})
      }
    },
    async poll(handle: ExecHandle): Promise<ExecStatus> {
      const n = (polls.get(handle.id) ?? 0) + 1
      polls.set(handle.id, n)
      if (mode === 'async' && n === 1) {
        return { handleId: handle.id, status: 'pending' }
      }
      return {
        handleId: handle.id,
        status: 'done',
        output: `ok:${handle.id}`,
        summary: 'fake completed',
        tokensUsed: opts.tokens ?? 10,
        costUsd: 0.001,
        exitCode: 0
      }
    },
    async cancel(handle: ExecHandle): Promise<void> {
      cancelled.push(handle.id)
    }
  }
}

function makeTaskGuardLoopBackGraph(maxIterations: number): LoopGraph {
  return {
    version: LOOP_GRAPH_VERSION,
    id: 'fix-until-green',
    name: 'Fix until green',
    entryNodeId: 'task',
    defaults: { maxIterations },
    nodes: [
      {
        id: 'task',
        kind: 'task',
        prompt: 'fix the failing tests',
        executorId: 'fake-local',
        position: { x: 0, y: 0 }
      },
      {
        id: 'guard',
        kind: 'guard',
        guard: { deterministic: [], onTrigger: 'pause' },
        position: { x: 0, y: 80 }
      },
      {
        id: 'loop',
        kind: 'loop-back',
        targetNodeId: 'task',
        position: { x: 0, y: 160 }
      }
    ],
    edges: [
      { id: 'e1', source: 'task', target: 'guard' },
      { id: 'e2', source: 'guard', target: 'loop' }
    ]
  }
}

describe('OuroRuntime', () => {
  let runs: LoopRunService
  let registry: ExecutorRegistry
  let events: LoopRunEvent[]
  let graph: LoopGraph
  let runtime: OuroRuntime
  let fake: ReturnType<typeof createFakeExecutor>

  beforeEach(() => {
    ;({ service: runs } = createMemoryLoopRunService())
    registry = createExecutorRegistry()
    fake = createFakeExecutor('fake-local')
    registry.register(fake)
    events = []
    graph = makeTaskGuardLoopBackGraph(3)
    runtime = createOuroRuntime({
      runs,
      graphs: {
        read: (id) =>
          id === graph.id
            ? graph
            : (() => {
                throw new Error('missing')
              })()
      },
      executors: registry,
      emit: (e) => events.push(e),
      pollIntervalMs: 1,
      sleep: async () => undefined
    })
  })

  async function startAndDrive(g: LoopGraph = graph): Promise<string> {
    const run = runs.create({ graphId: g.id })
    runs.start(run.id)
    await runtime.drive(run.id)
    return run.id
  }

  it('AC: Task→Guard→LoopBack loops N times and stops on the cap', async () => {
    const runId = await startAndDrive()
    const run = runs.read(runId)

    expect(run.state.status).toBe('done')
    expect(run.state.iteration).toBe(3)
    // One task visit per loop + the visits that complete the final cycle.
    // iteration fires on LoopBack: 0→1, 1→2, 2→3(stop) ⇒ 3 task visits.
    expect(fake.dispatches).toHaveLength(3)
    expect(fake.dispatches.map((d) => d.iteration)).toEqual([0, 1, 2])

    const iterations = runs.listIterations(runId)
    const kinds = iterations.map((i) => i.nodeKind)
    expect(kinds.filter((k) => k === 'task')).toHaveLength(3)
    expect(kinds.filter((k) => k === 'guard')).toHaveLength(3)
    expect(kinds.filter((k) => k === 'loop-back')).toHaveLength(3)

    expect(events.some((e) => e.type === 'run-done')).toBe(true)
    expect(events.some((e) => e.type === 'node-entered')).toBe(true)
    expect(events.some((e) => e.type === 'run-done' && e.reason?.includes('max iterations'))).toBe(
      true
    )
  })

  it('AC: kill aborts mid-run', async () => {
    const hanging = createFakeExecutor('hang', { hangUntilAbort: true })
    registry.clear()
    registry.register(hanging)
    graph = {
      ...makeTaskGuardLoopBackGraph(10),
      nodes: [
        {
          id: 'task',
          kind: 'task',
          prompt: 'slow',
          executorId: 'hang',
          position: { x: 0, y: 0 }
        }
      ],
      edges: [],
      entryNodeId: 'task'
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e),
      pollIntervalMs: 1,
      sleep: async () => undefined
    })

    const run = runs.create({ graphId: graph.id })
    runs.start(run.id)
    const driving = runtime.drive(run.id)

    // Wait until dispatch has started, then kill.
    await vi.waitFor(() => expect(hanging.dispatches.length).toBe(1))
    const killed = await runtime.kill(run.id)
    expect(killed.state.status).toBe('killed')

    await driving
    expect(runs.read(run.id).state.status).toBe('killed')
    expect(events.some((e) => e.type === 'run-killed')).toBe(true)
  })

  it('AC: state persisted throughout (survives runtime restart)', async () => {
    const runId = await startAndDrive()
    const before = runs.read(runId)
    const iterations = runs.listIterations(runId)
    expect(before.state.status).toBe('done')
    expect(before.state.iteration).toBe(3)
    expect(before.state.budgetSpent.tokens).toBeGreaterThan(0)
    expect(iterations.length).toBeGreaterThan(0)

    // Simulate app restart: new runtime, same durable store.
    const restarted = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })
    const loaded = runs.read(runId)
    expect(loaded.state).toEqual(before.state)
    expect(runs.listIterations(runId)).toHaveLength(iterations.length)
    // Driving a terminal run is a no-op.
    await expect(restarted.drive(runId)).resolves.toMatchObject({
      state: { status: 'done', iteration: 3 }
    })
  })

  it('polls awaiting-remote instead of blocking dispatch', async () => {
    const cloud = createFakeExecutor('fake-cloud', { mode: 'async', tokens: 5 })
    registry.clear()
    registry.register(cloud)
    graph = {
      version: LOOP_GRAPH_VERSION,
      id: 'cloud-once',
      name: 'Cloud once',
      entryNodeId: 'task',
      defaults: { maxIterations: 1 },
      nodes: [
        {
          id: 'task',
          kind: 'task',
          prompt: 'remote',
          executorId: 'fake-cloud',
          position: { x: 0, y: 0 }
        }
      ],
      edges: []
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e),
      pollIntervalMs: 1,
      sleep: async () => undefined
    })

    const runId = await startAndDrive(graph)
    expect(runs.read(runId).state.status).toBe('done')
    expect(cloud.dispatches).toHaveLength(1)
    expect(runs.read(runId).state.budgetSpent.tokens).toBe(5)
    expect(events.some((e) => e.state.status === 'awaiting-remote')).toBe(true)
  })

  it('BranchNode routes on the last guard verdict', async () => {
    const branchGraph: LoopGraph = {
      version: LOOP_GRAPH_VERSION,
      id: 'branchy',
      name: 'Branchy',
      entryNodeId: 'guard',
      defaults: { maxIterations: 1 },
      nodes: [
        {
          id: 'guard',
          kind: 'guard',
          // Trip immediately via iterations max 0? iteration starts at 0, max 0 → tripped.
          guard: {
            deterministic: [{ kind: 'iterations', max: 0 }],
            onTrigger: 'continue'
          },
          position: { x: 0, y: 0 }
        },
        {
          id: 'branch',
          kind: 'branch',
          routes: { continue: 'notify-ok', pause: 'notify-pause' },
          defaultTargetId: 'notify-ok',
          position: { x: 0, y: 80 }
        },
        {
          id: 'notify-ok',
          kind: 'notify',
          message: 'continued',
          channel: 'toast',
          position: { x: 0, y: 160 }
        },
        {
          id: 'notify-pause',
          kind: 'notify',
          message: 'paused-path',
          channel: 'toast',
          position: { x: 120, y: 160 }
        }
      ],
      edges: [
        { id: 'e1', source: 'guard', target: 'branch' },
        { id: 'e2', source: 'branch', target: 'notify-ok', label: 'continue' },
        { id: 'e3', source: 'branch', target: 'notify-pause', label: 'pause' }
      ]
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => branchGraph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(branchGraph)
    expect(runs.read(runId).state.status).toBe('done')
    const kinds = runs.listIterations(runId).map((i) => `${i.nodeId}:${i.status}`)
    expect(kinds).toContain('notify-ok:done')
    expect(kinds.some((k) => k.startsWith('notify-pause'))).toBe(false)
  })

  it('stops when LoopBack until predicate trips before the cap', async () => {
    graph = {
      ...makeTaskGuardLoopBackGraph(10),
      nodes: [
        {
          id: 'task',
          kind: 'task',
          prompt: 'fix',
          executorId: 'fake-local',
          position: { x: 0, y: 0 }
        },
        {
          id: 'guard',
          kind: 'guard',
          guard: { deterministic: [], onTrigger: 'pause' },
          position: { x: 0, y: 80 }
        },
        {
          id: 'loop',
          kind: 'loop-back',
          targetNodeId: 'task',
          until: { kind: 'iterations', max: 2 },
          position: { x: 0, y: 160 }
        }
      ]
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive()
    expect(runs.read(runId).state.status).toBe('done')
    expect(runs.read(runId).state.iteration).toBe(2)
    expect(fake.dispatches).toHaveLength(2)
  })

  it('enforces token budget hard cap', async () => {
    graph = {
      ...makeTaskGuardLoopBackGraph(50),
      defaults: { maxIterations: 50, tokenBudget: 25 }
    }
    // Each task uses 10 tokens → after 3rd task budget is 30 ≥ 25.
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive()
    const run = runs.read(runId)
    expect(run.state.status).toBe('done')
    expect(run.state.budgetSpent.tokens).toBeGreaterThanOrEqual(25)
    expect(events.some((e) => e.reason?.includes('token budget'))).toBe(true)
  })

  it('AC (LM-10): pauses on a tripped predicate with a recorded reason', async () => {
    graph = {
      version: LOOP_GRAPH_VERSION,
      id: 'guard-pause-pred',
      name: 'Guard pause pred',
      entryNodeId: 'guard',
      defaults: { maxIterations: 5 },
      nodes: [
        {
          id: 'guard',
          kind: 'guard',
          guard: {
            deterministic: [{ kind: 'iterations', max: 0 }],
            onTrigger: 'pause',
            message: 'predicate halt'
          },
          position: { x: 0, y: 0 }
        }
      ],
      edges: []
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    const run = runs.read(runId)
    expect(run.state.status).toBe('paused')
    expect(run.state.pauseReason).toBe('predicate halt')
    const guardIter = runs.listIterations(runId).find((i) => i.nodeKind === 'guard')
    expect(guardIter?.reason).toBe('predicate halt')
    expect(events.some((e) => e.type === 'run-paused' && e.reason === 'predicate halt')).toBe(true)
  })

  it('AC (LM-10): pauses on a stop judge verdict with a recorded reason', async () => {
    const judge: Executor = {
      id: 'delegate',
      async dispatch(execution: NodeExecution): Promise<ExecHandle> {
        expect(execution.context?.role).toBe('judge')
        return { id: 'judge-1', executorId: 'delegate' }
      },
      async poll(handle: ExecHandle): Promise<ExecStatus> {
        return {
          handleId: handle.id,
          status: 'done',
          summary: 'stop: output still failing',
          output: '{"verdict":"stop","reason":"output still failing"}'
        }
      },
      async cancel(): Promise<void> {
        /* no-op */
      }
    }
    registry.register(judge)

    graph = {
      version: LOOP_GRAPH_VERSION,
      id: 'guard-pause-judge',
      name: 'Guard pause judge',
      entryNodeId: 'guard',
      defaults: { maxIterations: 5, judgeModel: 'ollama:qwen3:8b' },
      nodes: [
        {
          id: 'guard',
          kind: 'guard',
          guard: {
            deterministic: [],
            onTrigger: 'pause',
            judge: { model: 'ollama:qwen3:8b', rubric: 'Stop when red.' }
          },
          position: { x: 0, y: 0 }
        }
      ],
      edges: []
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e),
      sleep: async () => undefined
    })

    const runId = await startAndDrive(graph)
    const run = runs.read(runId)
    expect(run.state.status).toBe('paused')
    expect(run.state.pauseReason).toBe('output still failing')
    const guardIter = runs.listIterations(runId).find((i) => i.nodeKind === 'guard')
    expect(guardIter?.reason).toBe('output still failing')
    expect(guardIter?.verdict).toBe('stop')
    expect(events.some((e) => e.type === 'run-paused' && e.reason === 'output still failing')).toBe(
      true
    )
  })

  // ── LM-11 — Checkpoint controller ──────────────────────────────────────────

  function makeHumanGateGraph(): LoopGraph {
    return {
      version: LOOP_GRAPH_VERSION,
      id: 'human-gate',
      name: 'Human gate',
      entryNodeId: 'task',
      defaults: { maxIterations: 3 },
      nodes: [
        {
          id: 'task',
          kind: 'task',
          prompt: 'do work',
          executorId: 'fake-local',
          position: { x: 0, y: 0 }
        },
        {
          id: 'human',
          kind: 'human',
          prompt: 'Approve the change?',
          position: { x: 0, y: 80 }
        },
        {
          id: 'after',
          kind: 'task',
          prompt: 'finish',
          executorId: 'fake-local',
          position: { x: 0, y: 160 }
        }
      ],
      edges: [
        { id: 'e1', source: 'task', target: 'human' },
        { id: 'e2', source: 'human', target: 'after' },
        { id: 'e3', source: 'human', target: 'after', label: 'approve' },
        { id: 'e4', source: 'human', target: 'after', label: 'edit-and-continue' }
      ]
    }
  }

  it('AC (LM-11): run halts at a HumanNode', async () => {
    graph = makeHumanGateGraph()
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    const run = runs.read(runId)
    expect(run.state.status).toBe('paused')
    expect(run.state.activeNodeId).toBe('human')
    expect(run.state.pauseReason).toBe('Approve the change?')
    expect(events.some((e) => e.type === 'run-paused')).toBe(true)
  })

  it('AC (LM-11): IPC decision (approve) resumes past the gate', async () => {
    graph = makeHumanGateGraph()
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    expect(runs.read(runId).state.status).toBe('paused')

    const after = await runtime.decide(runId, { decision: 'approve' })
    expect(after.state.status).toBe('done')
    expect(after.state.activeNodeId).toBe('after')
    expect(fake.dispatches.map((d) => d.nodeId)).toEqual(['task', 'after'])
    const humanIter = runs.listIterations(runId).find((i) => i.nodeId === 'human')
    expect(humanIter?.verdict).toBe('approve')
    expect(events.some((e) => e.type === 'run-resumed' && e.reason === 'checkpoint:approve')).toBe(
      true
    )
  })

  it('AC (LM-11): reject at a terminal gate fails the run', async () => {
    graph = {
      version: LOOP_GRAPH_VERSION,
      id: 'reject-gate',
      name: 'Reject gate',
      entryNodeId: 'human',
      defaults: { maxIterations: 1 },
      nodes: [
        {
          id: 'human',
          kind: 'human',
          prompt: 'Ship it?',
          position: { x: 0, y: 0 }
        }
      ],
      edges: []
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    const after = await runtime.decide(runId, { decision: 'reject', note: 'nope' })
    expect(after.state.status).toBe('failed')
    expect(after.state.error).toBe('nope')
  })

  it('AC (LM-11): edit-and-continue carries edited text into the next task', async () => {
    graph = makeHumanGateGraph()
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    await runtime.decide(runId, {
      decision: 'edit-and-continue',
      editedText: 'revised prompt body'
    })

    const afterDispatch = fake.dispatches.find((d) => d.nodeId === 'after')
    expect(afterDispatch?.context?.lastOutput).toBe('revised prompt body')
    const humanIter = runs.listIterations(runId).find((i) => i.nodeId === 'human')
    expect(humanIter?.verdict).toBe('edit-and-continue')
    expect(humanIter?.output).toBe('revised prompt body')
  })

  it('AC (LM-11): soft resume rejects at a checkpoint (must use decide)', async () => {
    graph = makeHumanGateGraph()
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    await expect(runtime.resume(runId)).rejects.toThrow(/Use decide\(\)/)
  })

  it('AC (LM-11): paused state is restorable after restart via decide', async () => {
    graph = makeHumanGateGraph()
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    const paused = runs.read(runId)
    expect(paused.state.status).toBe('paused')
    expect(paused.state.activeNodeId).toBe('human')
    expect(paused.state.pauseReason).toBe('Approve the change?')

    // Simulate app restart: fresh runtime, same durable store.
    const restarted = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })
    const loaded = runs.read(runId)
    expect(loaded.state).toEqual(paused.state)

    const after = await restarted.decide(runId, { decision: 'approve' })
    expect(after.state.status).toBe('done')
    expect(fake.dispatches.filter((d) => d.nodeId === 'after')).toHaveLength(1)
  })

  it('AC (LM-11): decide(approve) resumes a paused guard gate', async () => {
    graph = {
      version: LOOP_GRAPH_VERSION,
      id: 'guard-then-task',
      name: 'Guard then task',
      entryNodeId: 'guard',
      defaults: { maxIterations: 2 },
      nodes: [
        {
          id: 'guard',
          kind: 'guard',
          guard: {
            deterministic: [{ kind: 'iterations', max: 0 }],
            onTrigger: 'pause',
            message: 'needs review'
          },
          position: { x: 0, y: 0 }
        },
        {
          id: 'task',
          kind: 'task',
          prompt: 'continue after gate',
          executorId: 'fake-local',
          position: { x: 0, y: 80 }
        }
      ],
      edges: [{ id: 'e1', source: 'guard', target: 'task' }]
    }
    runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })

    const runId = await startAndDrive(graph)
    expect(runs.read(runId).state.status).toBe('paused')
    expect(runs.read(runId).state.activeNodeId).toBe('guard')

    const after = await runtime.decide(runId, { decision: 'approve' })
    expect(after.state.status).toBe('done')
    expect(fake.dispatches.map((d) => d.nodeId)).toEqual(['task'])
  })
})

describe('OuroRuntime BoardSource (LM-20)', () => {
  let runs: LoopRunService
  let registry: ExecutorRegistry
  let events: LoopRunEvent[]
  let progress: string[]
  let fake: ReturnType<typeof createFakeExecutor>

  function makeKanban(
    initial: Array<{
      taskId: string
      title: string
      status: string
      body?: string
      workstream?: string
    }>
  ): BoardKanbanPort & {
    cards: Map<string, BoardCardSnapshot>
    moves: Array<{ taskId: string; status: string }>
  } {
    const cards = new Map<string, BoardCardSnapshot>()
    for (const c of initial) {
      cards.set(c.taskId, {
        taskId: c.taskId,
        title: c.title,
        status: c.status,
        body: c.body ?? '',
        workstream: c.workstream
      })
    }
    const moves: Array<{ taskId: string; status: string }> = []
    return {
      cards,
      moves,
      listCards(filter) {
        return [...cards.values()].filter((c) => {
          if (filter?.status && c.status !== filter.status) return false
          if (filter?.workstream && c.workstream !== filter.workstream) return false
          return true
        })
      },
      getCard(taskId) {
        return cards.get(taskId) ?? null
      },
      moveCard(taskId, status) {
        const card = cards.get(taskId)
        if (!card) throw new Error(`No card ${taskId}`)
        const next = { ...card, status }
        cards.set(taskId, next)
        moves.push({ taskId, status })
        return next
      }
    }
  }

  function boardPipelineGraph(opts?: {
    stages?: string[]
    workstream?: string
    maxIterations?: number
  }): LoopGraph {
    return {
      version: LOOP_GRAPH_VERSION,
      id: 'card-pipeline',
      name: 'Card pipeline',
      entryNodeId: 'board',
      defaults: { maxIterations: opts?.maxIterations ?? 20 },
      nodes: [
        {
          id: 'board',
          kind: 'board-source',
          sourceStatus: 'todo',
          ...(opts?.workstream ? { workstream: opts.workstream } : {}),
          ...(opts?.stages ? { stageStatuses: opts.stages } : {}),
          position: { x: 0, y: 0 }
        },
        {
          id: 'task',
          kind: 'task',
          prompt: 'Work the active card',
          executorId: 'fake-local',
          position: { x: 0, y: 80 }
        },
        {
          id: 'loop',
          kind: 'loop-back',
          targetNodeId: 'board',
          position: { x: 0, y: 160 }
        }
      ],
      edges: [
        { id: 'e1', source: 'board', target: 'task' },
        { id: 'e2', source: 'task', target: 'loop' }
      ]
    }
  }

  beforeEach(() => {
    ;({ service: runs } = createMemoryLoopRunService())
    registry = createExecutorRegistry()
    fake = createFakeExecutor('fake-local')
    registry.register(fake)
    events = []
    progress = []
  })

  async function startAndDrive(g: LoopGraph, kanban: BoardKanbanPort): Promise<string> {
    const runtime = createOuroRuntime({
      runs,
      graphs: { read: () => g },
      executors: registry,
      emit: (e) => events.push(e),
      kanban,
      onProgress: (m) => progress.push(m),
      pollIntervalMs: 1,
      sleep: async () => undefined
    })
    const run = runs.create({ graphId: g.id })
    runs.start(run.id)
    await runtime.drive(run.id)
    return run.id
  }

  it('AC: processes each card, moves across stages, reports progress', async () => {
    const kanban = makeKanban([
      { taskId: 'c1', title: 'First', status: 'todo', body: 'do first' },
      { taskId: 'c2', title: 'Second', status: 'todo', body: 'do second' }
    ])
    const graph = boardPipelineGraph({
      stages: ['in-progress', 'done']
    })

    const runId = await startAndDrive(graph, kanban)

    expect(runs.read(runId).state.status).toBe('done')
    expect(kanban.moves).toEqual([
      { taskId: 'c1', status: 'in-progress' },
      { taskId: 'c1', status: 'done' },
      { taskId: 'c2', status: 'in-progress' },
      { taskId: 'c2', status: 'done' }
    ])
    expect(kanban.getCard('c1')?.status).toBe('done')
    expect(kanban.getCard('c2')?.status).toBe('done')

    expect(progress).toEqual([
      'Board: First → in-progress (stage 1/2)',
      'Board: First → done (stage 2/2)',
      'Board: Second → in-progress (stage 1/2)',
      'Board: Second → done (stage 2/2)'
    ])

    // One Task dispatch per stage (card × stage), with board card in context.
    expect(fake.dispatches).toHaveLength(4)
    expect(fake.dispatches[0]?.context?.boardCard).toMatchObject({
      taskId: 'c1',
      title: 'First'
    })
    expect(String(fake.dispatches[0]?.context?.input)).toContain('First')
    expect(fake.dispatches[2]?.context?.boardCard).toMatchObject({ taskId: 'c2' })

    const boardIters = runs
      .listIterations(runId)
      .filter((i) => i.nodeKind === 'board-source' && i.status === 'done')
    expect(boardIters.map((i) => i.summary).filter((s) => s?.startsWith('Board:'))).toEqual(
      progress
    )
    expect(boardIters.at(-1)?.summary).toMatch(/exhausted/)
  })

  it('filters source column by workstream', async () => {
    const kanban = makeKanban([
      { taskId: 'a', title: 'A', status: 'todo', workstream: 'WS13' },
      { taskId: 'b', title: 'B', status: 'todo', workstream: 'WS10' }
    ])
    const graph = boardPipelineGraph({
      stages: ['done'],
      workstream: 'WS13',
      maxIterations: 5
    })

    await startAndDrive(graph, kanban)

    expect(kanban.moves).toEqual([{ taskId: 'a', status: 'done' }])
    expect(kanban.getCard('b')?.status).toBe('todo')
    expect(fake.dispatches).toHaveLength(1)
  })

  it('finishes cleanly when the source column is empty', async () => {
    const kanban = makeKanban([])
    const graph = boardPipelineGraph({ stages: ['done'] })

    const runId = await startAndDrive(graph, kanban)

    expect(runs.read(runId).state.status).toBe('done')
    expect(fake.dispatches).toHaveLength(0)
    expect(progress).toHaveLength(0)
  })

  it('fails when BoardSource runs without a kanban port', async () => {
    const graph = boardPipelineGraph({ stages: ['done'] })
    const runtime = createOuroRuntime({
      runs,
      graphs: { read: () => graph },
      executors: registry,
      emit: (e) => events.push(e)
    })
    const run = runs.create({ graphId: graph.id })
    runs.start(run.id)
    await runtime.drive(run.id)

    expect(runs.read(run.id).state.status).toBe('failed')
    expect(runs.read(run.id).state.error).toMatch(/KanbanService/)
  })
})

describe('predicateTripped', () => {
  it('evaluates iterations / token / regex predicates', () => {
    const state = {
      status: 'running' as const,
      iteration: 3,
      budgetSpent: { tokens: 100, costUsd: 1, wallClockMs: 0 },
      activeNodeId: 't'
    }
    expect(predicateTripped({ kind: 'iterations', max: 3 }, state, {}, Date.now)).toBe(true)
    expect(predicateTripped({ kind: 'iterations', max: 4 }, state, {}, Date.now)).toBe(false)
    expect(predicateTripped({ kind: 'tokenBudget', max: 100 }, state, {}, Date.now)).toBe(true)
    expect(
      predicateTripped(
        { kind: 'regex', pattern: 'PASS' },
        state,
        { lastOutput: 'tests PASS' },
        Date.now
      )
    ).toBe(true)
  })
})
