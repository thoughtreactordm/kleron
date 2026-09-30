import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOOP_EXECUTOR_IDS,
  LOOP_GRAPH_VERSION,
  type LoopGraph,
  type LoopRun
} from '../../shared/loop'

const listGraphs = vi.fn()
const getGraph = vi.fn()
const createGraph = vi.fn()
const updateGraph = vi.fn()
const deleteGraph = vi.fn()
const listRuns = vi.fn()
const getRun = vi.fn()
const listIterations = vi.fn()
const runOuroLoop = vi.fn()
const pauseOuroRun = vi.fn()
const resumeOuroRun = vi.fn()
const decideOuroRun = vi.fn()
const stopOuroRun = vi.fn()
const killOuroRun = vi.fn()
const deleteOuroRun = vi.fn()

vi.mock('../services/loop/LoopGraphService', () => ({
  loopGraphService: {
    list: (...a: unknown[]) => listGraphs(...a),
    get: (...a: unknown[]) => getGraph(...a),
    create: (...a: unknown[]) => createGraph(...a),
    update: (...a: unknown[]) => updateGraph(...a),
    delete: (...a: unknown[]) => deleteGraph(...a)
  }
}))

vi.mock('../services/loop/loopRunHost', () => ({
  loopRunService: {
    list: (...a: unknown[]) => listRuns(...a),
    get: (...a: unknown[]) => getRun(...a),
    listIterations: (...a: unknown[]) => listIterations(...a)
  }
}))

vi.mock('../services/loop/ouroLifecycle', () => ({
  runOuroLoop: (...a: unknown[]) => runOuroLoop(...a),
  pauseOuroRun: (...a: unknown[]) => pauseOuroRun(...a),
  resumeOuroRun: (...a: unknown[]) => resumeOuroRun(...a),
  decideOuroRun: (...a: unknown[]) => decideOuroRun(...a),
  stopOuroRun: (...a: unknown[]) => stopOuroRun(...a),
  killOuroRun: (...a: unknown[]) => killOuroRun(...a),
  deleteOuroRun: (...a: unknown[]) => deleteOuroRun(...a)
}))

import { CURATED_KLERON_TOOL_NAMES } from '../adapters/http-agentic/tools/curatedKleronToolNames'
import { OURO_TOOL_NAMES, OURO_TOOLS } from './ouroTools'

function tool(name: string): (typeof OURO_TOOLS)[number] {
  const t = OURO_TOOLS.find((x) => x.name === name)
  if (!t) throw new Error(`missing ${name}`)
  return t
}

/** Minimal tool context — avoids importing the electron-bound tool handlers. */
function ctx(opts?: { allow?: boolean; message?: string; throwDecision?: boolean }): {
  conversationId: string
  brand: 'claude'
  emit: ReturnType<typeof vi.fn>
  requestDecision: ReturnType<typeof vi.fn>
} {
  return {
    conversationId: 'c1',
    brand: 'claude' as const,
    emit: vi.fn(),
    requestDecision: vi.fn(async () => {
      if (opts?.throwDecision) throw new Error('decision cancelled')
      return {
        requestId: 'req-1',
        behavior: (opts?.allow === false ? 'deny' : 'allow') as 'allow' | 'deny',
        message: opts?.message
      }
    })
  }
}

function sampleGraph(): LoopGraph {
  return {
    version: LOOP_GRAPH_VERSION,
    id: 'demo',
    name: 'Demo',
    defaults: { maxIterations: 3 },
    nodes: [
      {
        id: 't1',
        kind: 'task',
        position: { x: 0, y: 0 },
        prompt: 'hi',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
      },
      {
        id: 'h1',
        kind: 'human',
        position: { x: 100, y: 0 },
        prompt: 'ok?'
      }
    ],
    edges: [{ id: 'e1', source: 't1', target: 'h1' }],
    createdAt: 't0',
    updatedAt: 't0'
  }
}

function sampleRun(status: LoopRun['state']['status'] = 'running'): LoopRun {
  return {
    id: 'run-1',
    graphId: 'demo',
    state: {
      status,
      iteration: 0,
      budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
      activeNodeId: 't1',
      ...(status === 'paused' ? { pauseReason: 'checkpoint' } : {})
    },
    createdAt: 't0',
    updatedAt: 't1',
    startedAt: 't1'
  }
}

describe('kleron_ouro_* tools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers the full Ouro family names', () => {
    expect(OURO_TOOL_NAMES).toEqual([
      'kleron_ouro_list_loops',
      'kleron_ouro_get_loop',
      'kleron_ouro_list_runs',
      'kleron_ouro_get_run',
      'kleron_ouro_list_iterations',
      'kleron_ouro_create_loop',
      'kleron_ouro_update_loop',
      'kleron_ouro_delete_loop',
      'kleron_ouro_run_loop',
      'kleron_ouro_pause_run',
      'kleron_ouro_resume_run',
      'kleron_ouro_decide_run',
      'kleron_ouro_stop_run',
      'kleron_ouro_kill_run',
      'kleron_ouro_delete_run'
    ])
  })

  it('exposes the same Ouro family through the http-agentic curated catalog names', () => {
    for (const name of OURO_TOOL_NAMES) {
      expect(CURATED_KLERON_TOOL_NAMES.has(name)).toBe(true)
    }
  })

  it('read tools return summaries / full graphs / iterations without requesting approval', async () => {
    const graph = sampleGraph()
    listGraphs.mockReturnValue([graph])
    getGraph.mockReturnValue(graph)
    listRuns.mockReturnValue([sampleRun('done'), sampleRun('running')])
    getRun.mockReturnValue(sampleRun('paused'))
    listIterations.mockReturnValue([{ id: 'i1', runId: 'run-1', nodeId: 't1' }])

    const c = ctx()
    const list = await tool('kleron_ouro_list_loops').handler({}, c)
    expect(list.isError).toBeFalsy()
    expect(JSON.parse(list.content)).toEqual([
      expect.objectContaining({ id: 'demo', nodeCount: 2, edgeCount: 1 })
    ])
    expect(c.requestDecision).not.toHaveBeenCalled()

    const full = await tool('kleron_ouro_get_loop').handler({ loopId: 'demo' }, c)
    expect(JSON.parse(full.content).nodes).toHaveLength(2)

    const runs = await tool('kleron_ouro_list_runs').handler({ loopId: 'demo' }, c)
    const parsedRuns = JSON.parse(runs.content) as { status: string }[]
    // Newest first by updatedAt — both share t1; stable enough that length matches.
    expect(parsedRuns).toHaveLength(2)

    const one = await tool('kleron_ouro_get_run').handler({ runId: 'run-1' }, c)
    expect(JSON.parse(one.content).state.status).toBe('paused')

    const iters = await tool('kleron_ouro_list_iterations').handler({ runId: 'run-1' }, c)
    expect(JSON.parse(iters.content)[0].id).toBe('i1')
    expect(c.requestDecision).not.toHaveBeenCalled()
  })

  it('mutations request approval; denial changes no state', async () => {
    const denied = ctx({ allow: false, message: 'nope' })
    for (const name of [
      'kleron_ouro_create_loop',
      'kleron_ouro_update_loop',
      'kleron_ouro_delete_loop',
      'kleron_ouro_run_loop',
      'kleron_ouro_pause_run',
      'kleron_ouro_resume_run',
      'kleron_ouro_decide_run',
      'kleron_ouro_stop_run',
      'kleron_ouro_kill_run',
      'kleron_ouro_delete_run'
    ] as const) {
      const result = await tool(name).handler(
        name === 'kleron_ouro_create_loop'
          ? { name: 'X' }
          : name === 'kleron_ouro_update_loop'
            ? { loopId: 'demo', name: 'Y' }
            : name === 'kleron_ouro_decide_run'
              ? { runId: 'run-1', decision: 'approve' }
              : name === 'kleron_ouro_run_loop'
                ? { loopId: 'demo' }
                : name === 'kleron_ouro_pause_run'
                  ? { runId: 'run-1', reason: 'hold' }
                  : { runId: 'run-1', loopId: 'demo' },
        denied
      )
      expect(result.isError).toBe(true)
      expect(result.content).toMatch(/declined/i)
    }
    expect(createGraph).not.toHaveBeenCalled()
    expect(updateGraph).not.toHaveBeenCalled()
    expect(deleteGraph).not.toHaveBeenCalled()
    expect(runOuroLoop).not.toHaveBeenCalled()
    expect(pauseOuroRun).not.toHaveBeenCalled()
    expect(resumeOuroRun).not.toHaveBeenCalled()
    expect(decideOuroRun).not.toHaveBeenCalled()
    expect(stopOuroRun).not.toHaveBeenCalled()
    expect(killOuroRun).not.toHaveBeenCalled()
    expect(deleteOuroRun).not.toHaveBeenCalled()
  })

  it('create + update round-trip all supported node kinds through the service', async () => {
    const graph = sampleGraph()
    // Expand to every kind once.
    graph.nodes = [
      {
        id: 't1',
        kind: 'task',
        position: { x: 0, y: 0 },
        prompt: 'p',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
      },
      {
        id: 'g1',
        kind: 'guard',
        position: { x: 1, y: 0 },
        guard: { deterministic: [{ kind: 'iterations', max: 2 }], onTrigger: 'pause' }
      },
      {
        id: 'b1',
        kind: 'branch',
        position: { x: 2, y: 0 },
        routes: { continue: 't1' }
      },
      {
        id: 'lb1',
        kind: 'loop-back',
        position: { x: 3, y: 0 },
        targetNodeId: 't1'
      },
      {
        id: 'bs1',
        kind: 'board-source',
        position: { x: 4, y: 0 },
        sourceStatus: 'todo'
      },
      {
        id: 'h1',
        kind: 'human',
        position: { x: 5, y: 0 },
        prompt: 'gate'
      },
      {
        id: 'n1',
        kind: 'notify',
        position: { x: 6, y: 0 },
        message: 'ping',
        channel: 'push'
      }
    ]
    createGraph.mockReturnValue(graph)
    updateGraph.mockReturnValue(graph)

    const allowed = ctx({ allow: true })
    const created = await tool('kleron_ouro_create_loop').handler(
      {
        name: graph.name,
        id: graph.id,
        nodes: graph.nodes,
        edges: graph.edges,
        defaults: graph.defaults
      },
      allowed
    )
    expect(created.isError).toBeFalsy()
    expect(createGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'demo',
        nodes: expect.arrayContaining([expect.objectContaining({ kind: 'board-source' })])
      })
    )

    const updated = await tool('kleron_ouro_update_loop').handler(
      { loopId: 'demo', nodes: graph.nodes, edges: graph.edges },
      allowed
    )
    expect(updated.isError).toBeFalsy()
    expect(updateGraph).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ nodes: graph.nodes, edges: graph.edges })
    )
  })

  it('run_loop returns promptly; kill/terminal/unknown errors surface as tool errors', async () => {
    runOuroLoop.mockReturnValue(sampleRun('running'))
    const allowed = ctx({ allow: true })
    const started = await tool('kleron_ouro_run_loop').handler({ loopId: 'demo' }, allowed)
    expect(started.isError).toBeFalsy()
    expect(JSON.parse(started.content).status).toBe('running')
    expect(runOuroLoop).toHaveBeenCalledWith('demo', undefined)

    killOuroRun.mockResolvedValue({
      ...sampleRun('killed'),
      state: { ...sampleRun().state, status: 'killed' }
    })
    const killed = await tool('kleron_ouro_kill_run').handler({ runId: 'run-1' }, allowed)
    expect(JSON.parse(killed.content).status).toBe('killed')

    resumeOuroRun.mockRejectedValue(
      new Error(
        'Run "run-1" is paused at a checkpoint. Use decide() with approve / reject / edit-and-continue.'
      )
    )
    const resumeBlocked = await tool('kleron_ouro_resume_run').handler({ runId: 'run-1' }, allowed)
    expect(resumeBlocked.isError).toBe(true)
    expect(resumeBlocked.content).toMatch(/checkpoint/i)

    decideOuroRun.mockResolvedValue(sampleRun('running'))
    const decided = await tool('kleron_ouro_decide_run').handler(
      { runId: 'run-1', decision: 'approve' },
      allowed
    )
    expect(decided.isError).toBeFalsy()
    expect(decideOuroRun).toHaveBeenCalledWith('run-1', {
      decision: 'approve',
      editedText: undefined,
      note: undefined
    })

    const missingEdit = await tool('kleron_ouro_decide_run').handler(
      { runId: 'run-1', decision: 'edit-and-continue' },
      allowed
    )
    expect(missingEdit.isError).toBe(true)
    expect(missingEdit.content).toMatch(/editedText/)

    getGraph.mockReturnValue(null)
    const missing = await tool('kleron_ouro_get_loop').handler({ loopId: 'nope' }, allowed)
    expect(missing.isError).toBe(true)
    expect(missing.content).toMatch(/No loop graph/)
  })

  it('delete_loop / delete_run honour approval and return { deleted }', async () => {
    deleteGraph.mockReturnValue(true)
    deleteOuroRun.mockReturnValue(true)
    const allowed = ctx({ allow: true })
    const delLoop = await tool('kleron_ouro_delete_loop').handler({ loopId: 'demo' }, allowed)
    expect(JSON.parse(delLoop.content)).toEqual({ deleted: true })
    const delRun = await tool('kleron_ouro_delete_run').handler({ runId: 'run-1' }, allowed)
    expect(JSON.parse(delRun.content)).toEqual({ deleted: true })
  })
})
