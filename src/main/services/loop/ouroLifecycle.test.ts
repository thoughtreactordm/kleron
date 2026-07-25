import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoopRun } from '../../../shared/loop'

const emitLoopRunEvent = vi.fn()
const loopGraphRead = vi.fn()
const loopRunCreate = vi.fn()
const loopRunStart = vi.fn()
const loopRunStop = vi.fn()
const loopRunDelete = vi.fn()
const runtimeDrive = vi.fn()
const runtimeFailRun = vi.fn()
const runtimePause = vi.fn()
const runtimeResume = vi.fn()
const runtimeDecide = vi.fn()
const runtimeKill = vi.fn()

vi.mock('./emitLoopRunEvent', () => ({
  emitLoopRunEvent: (...args: unknown[]) => emitLoopRunEvent(...args)
}))

vi.mock('./LoopGraphService', () => ({
  loopGraphService: {
    read: (...args: unknown[]) => loopGraphRead(...args)
  }
}))

vi.mock('./loopRunHost', () => ({
  loopRunService: {
    create: (...args: unknown[]) => loopRunCreate(...args),
    start: (...args: unknown[]) => loopRunStart(...args),
    stop: (...args: unknown[]) => loopRunStop(...args),
    delete: (...args: unknown[]) => loopRunDelete(...args)
  }
}))

vi.mock('./ouroRuntimeHost', () => ({
  getOuroRuntime: () => ({
    drive: (...args: unknown[]) => runtimeDrive(...args),
    failRun: (...args: unknown[]) => runtimeFailRun(...args),
    pause: (...args: unknown[]) => runtimePause(...args),
    resume: (...args: unknown[]) => runtimeResume(...args),
    decide: (...args: unknown[]) => runtimeDecide(...args),
    kill: (...args: unknown[]) => runtimeKill(...args)
  })
}))

import {
  createOuroRun,
  decideOuroRun,
  killOuroRun,
  pauseOuroRun,
  resumeOuroRun,
  runOuroLoop,
  startOuroRun,
  stopOuroRun
} from './ouroLifecycle'

function idleRun(id = 'run-1', graphId = 'loop-a'): LoopRun {
  return {
    id,
    graphId,
    state: {
      status: 'idle',
      iteration: 0,
      budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
      activeNodeId: null
    },
    createdAt: 't0',
    updatedAt: 't0'
  }
}

function runningRun(id = 'run-1', graphId = 'loop-a'): LoopRun {
  const run = idleRun(id, graphId)
  run.state.status = 'running'
  run.startedAt = 't1'
  run.updatedAt = 't1'
  return run
}

describe('ouroLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    runtimeDrive.mockResolvedValue(runningRun())
  })

  it('createOuroRun persists and emits run-created', () => {
    const created = idleRun()
    loopRunCreate.mockReturnValue(created)
    expect(createOuroRun({ graphId: 'loop-a' })).toEqual(created)
    expect(emitLoopRunEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'run-created', runId: 'run-1', graphId: 'loop-a' })
    )
  })

  it('startOuroRun returns promptly while drive continues; pump failure calls failRun', async () => {
    const started = runningRun()
    loopRunStart.mockReturnValue(started)
    let rejectDrive!: (err: Error) => void
    runtimeDrive.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectDrive = reject
      })
    )

    const returned = startOuroRun('run-1')
    expect(returned).toEqual(started)
    expect(emitLoopRunEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'run-started', runId: 'run-1' })
    )

    rejectDrive(new Error('pump crashed'))
    await vi.waitFor(() => {
      expect(runtimeFailRun).toHaveBeenCalledWith('run-1', 'pump crashed')
    })
  })

  it('runOuroLoop validates the graph, creates, and starts without awaiting drive', () => {
    loopGraphRead.mockReturnValue({ id: 'loop-a' })
    const created = idleRun()
    const started = runningRun()
    loopRunCreate.mockReturnValue(created)
    loopRunStart.mockReturnValue(started)
    runtimeDrive.mockReturnValue(new Promise(() => {}))

    expect(runOuroLoop('loop-a', 'task')).toEqual(started)
    expect(loopGraphRead).toHaveBeenCalledWith('loop-a')
    expect(loopRunCreate).toHaveBeenCalledWith({ graphId: 'loop-a' })
    expect(loopRunStart).toHaveBeenCalledWith('run-1', 'task')
  })

  it('runOuroLoop errors on unknown loop before creating a run', () => {
    loopGraphRead.mockImplementation(() => {
      throw new Error('No loop graph found with id "missing".')
    })
    expect(() => runOuroLoop('missing')).toThrow(/No loop graph found/)
    expect(loopRunCreate).not.toHaveBeenCalled()
  })

  it('pause / resume / decide / stop / kill delegate to the shared runtime path', async () => {
    const paused = runningRun()
    paused.state.status = 'paused'
    runtimePause.mockReturnValue(paused)
    runtimeResume.mockResolvedValue(runningRun())
    runtimeDecide.mockResolvedValue(runningRun())
    runtimeKill.mockResolvedValue({
      ...runningRun(),
      state: { ...runningRun().state, status: 'killed' }
    })
    loopRunStop.mockReturnValue({
      ...runningRun(),
      state: { ...runningRun().state, status: 'done' }
    })

    expect(pauseOuroRun('run-1', 'hold')).toEqual(paused)
    await expect(resumeOuroRun('run-1')).resolves.toMatchObject({ id: 'run-1' })
    await expect(decideOuroRun('run-1', { decision: 'approve' })).resolves.toMatchObject({
      id: 'run-1'
    })
    expect(stopOuroRun('run-1').state.status).toBe('done')
    await expect(killOuroRun('run-1')).resolves.toMatchObject({
      state: { status: 'killed' }
    })
    expect(runtimeResume).toHaveBeenCalledWith('run-1')
    expect(runtimeDecide).toHaveBeenCalledWith('run-1', { decision: 'approve' })
  })
})
