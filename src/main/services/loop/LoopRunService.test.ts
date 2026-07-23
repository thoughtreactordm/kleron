import { beforeEach, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import type { IterationRecord } from '../../../shared/loop'
import { LoopRunService, createMemoryLoopRunService } from './LoopRunService'
import type { MemoryLoopRunStore } from './LoopRunStore'

describe('LoopRunService', () => {
  let service: LoopRunService
  let store: MemoryLoopRunStore

  beforeEach(() => {
    ;({ service, store } = createMemoryLoopRunService())
  })

  const startFresh = (graphId = 'fix-until-green'): string => {
    const run = service.create({ graphId })
    service.start(run.id, 't1')
    return run.id
  }

  describe('create / persist', () => {
    it('persists a run row with idle RunState', () => {
      const run = service.create({ graphId: 'fix-until-green' })
      expect(run.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      expect(run.graphId).toBe('fix-until-green')
      expect(run.state).toEqual({
        status: 'idle',
        iteration: 0,
        budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
        activeNodeId: null
      })

      const loaded = store.getRun(run.id)
      expect(loaded).toEqual(run)
      expect(service.read(run.id).state.status).toBe('idle')
    })

    it('rejects a missing graphId and no open project', () => {
      expect(() => service.create({ graphId: '  ' })).toThrow(/graphId/)
      const orphan = createMemoryLoopRunService(() => null).service
      expect(() => orphan.create({ graphId: 'g' })).toThrow(/No project is open/)
    })
  })

  describe('lifecycle', () => {
    it('start → pause → resume → stop', () => {
      const id = startFresh()
      let run = service.read(id)
      expect(run.state.status).toBe('running')
      expect(run.state.activeNodeId).toBe('t1')
      expect(run.startedAt).toBeDefined()

      run = service.pause(id, 'waiting on human')
      expect(run.state.status).toBe('paused')
      expect(run.state.pauseReason).toBe('waiting on human')

      run = service.resume(id)
      expect(run.state.status).toBe('running')
      expect(run.state.pauseReason).toBeUndefined()
      expect(run.state.activeNodeId).toBe('t1')

      run = service.stop(id)
      expect(run.state.status).toBe('done')
      expect(run.endedAt).toBeDefined()
    })

    it('kill aborts from running and from idle', () => {
      const runningId = startFresh()
      expect(service.kill(runningId).state.status).toBe('killed')

      const idle = service.create({ graphId: 'g' })
      expect(service.kill(idle.id).state.status).toBe('killed')
    })

    it('rejects illegal transitions', () => {
      const idle = service.create({ graphId: 'g' })
      expect(() => service.pause(idle.id)).toThrow(/Cannot pause/)
      expect(() => service.resume(idle.id)).toThrow(/Cannot resume/)
      expect(() => service.stop(idle.id)).toThrow(/Cannot stop/)

      const id = startFresh()
      service.stop(id)
      expect(() => service.start(id)).toThrow(/Cannot start/)
      expect(() => service.resume(id)).toThrow(/Cannot resume/)
    })
  })

  describe('resume after restart', () => {
    it('restores RunState (status/iteration/activeNode) from the store', () => {
      const id = startFresh()
      service.saveState(id, {
        iteration: 3,
        activeNodeId: 'g1',
        budgetSpent: { tokens: 1200, costUsd: 0.04, wallClockMs: 5000 },
        status: 'paused',
        pauseReason: 'checkpoint'
      })

      // Simulate app restart: new service instance, same durable store.
      const restarted = new LoopRunService(
        () => '/tmp/kleron-loop-test',
        () => store
      )

      const before = restarted.read(id)
      expect(before.state.status).toBe('paused')
      expect(before.state.iteration).toBe(3)
      expect(before.state.activeNodeId).toBe('g1')
      expect(before.state.budgetSpent.tokens).toBe(1200)
      expect(before.state.pauseReason).toBe('checkpoint')

      const resumed = restarted.resume(id)
      expect(resumed.state.status).toBe('running')
      expect(resumed.state.iteration).toBe(3)
      expect(resumed.state.activeNodeId).toBe('g1')
      expect(resumed.state.budgetSpent).toEqual({
        tokens: 1200,
        costUsd: 0.04,
        wallClockMs: 5000
      })
      expect(resumed.state.pauseReason).toBeUndefined()
    })

    it('can resume a crash-interrupted running row', () => {
      const id = startFresh()
      service.saveState(id, { iteration: 1, activeNodeId: 'lb1' })
      // Row still says running — as if the process died mid-tick.
      expect(service.read(id).state.status).toBe('running')

      const resumed = service.resume(id)
      expect(resumed.state.status).toBe('running')
      expect(resumed.state.iteration).toBe(1)
      expect(resumed.state.activeNodeId).toBe('lb1')
    })
  })

  describe('iteration history', () => {
    it('records and lists iteration rows for a run', () => {
      const id = startFresh()
      const first: IterationRecord = {
        id: ulid(),
        runId: id,
        iteration: 0,
        nodeId: 't1',
        nodeKind: 'task',
        startedAt: '2026-07-23T12:00:00.000Z',
        endedAt: '2026-07-23T12:00:05.000Z',
        status: 'done',
        executorId: 'local-agent',
        output: 'fixed one test',
        tokensUsed: 400
      }
      const second: IterationRecord = {
        id: ulid(),
        runId: id,
        iteration: 0,
        nodeId: 'g1',
        nodeKind: 'guard',
        startedAt: '2026-07-23T12:00:05.000Z',
        endedAt: '2026-07-23T12:00:06.000Z',
        status: 'done',
        verdict: 'continue',
        reason: 'tests still failing'
      }

      service.upsertIteration(first)
      service.upsertIteration(second)

      const history = service.listIterations(id)
      expect(history).toHaveLength(2)
      expect(history[0].nodeId).toBe('t1')
      expect(history[1].verdict).toBe('continue')

      // Upsert updates in place.
      service.upsertIteration({ ...second, reason: 'still red', status: 'done' })
      expect(service.listIterations(id)[1].reason).toBe('still red')
    })
  })

  describe('saveState', () => {
    it('patches budget / awaiting-remote without a lifecycle verb', () => {
      const id = startFresh()
      const updated = service.saveState(id, {
        status: 'awaiting-remote',
        pendingExecHandleId: 'cloud-abc',
        budgetSpent: { tokens: 50, costUsd: 0.01, wallClockMs: 100 }
      })
      expect(updated.state.status).toBe('awaiting-remote')
      expect(updated.state.pendingExecHandleId).toBe('cloud-abc')
      expect(updated.state.budgetSpent.tokens).toBe(50)
    })
  })
})
