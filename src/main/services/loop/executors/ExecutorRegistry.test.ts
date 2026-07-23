import { beforeEach, describe, expect, it } from 'vitest'
import type { ExecHandle, ExecStatus, Executor, NodeExecution } from '../../../../shared/loop'
import { ExecutorRegistry, createExecutorRegistry } from './ExecutorRegistry'

/**
 * In-memory fake used only by LM-06 tests.
 * - `mode: 'sync'` — first poll returns `done`
 * - `mode: 'async'` — dispatch returns a pending-capable handle; first poll
 *   is `pending`, second is `done` (cloud-shaped)
 */
function createFakeExecutor(
  id: string,
  mode: 'sync' | 'async' = 'sync'
): Executor & { cancelled: string[] } {
  const cancelled: string[] = []
  const polls = new Map<string, number>()

  return {
    id,
    cancelled,
    async dispatch(execution: NodeExecution): Promise<ExecHandle> {
      const handleId = `${id}:${execution.runId}:${execution.nodeId}:${execution.iteration}`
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
        output: 'fake-ok',
        summary: 'fake completed'
      }
    },
    async cancel(handle: ExecHandle): Promise<void> {
      cancelled.push(handle.id)
    }
  }
}

describe('ExecutorRegistry', () => {
  let registry: ExecutorRegistry

  beforeEach(() => {
    registry = createExecutorRegistry()
  })

  it('resolves a registered executor by id', () => {
    const fake = createFakeExecutor('fake-local')
    registry.register(fake)

    expect(registry.has('fake-local')).toBe(true)
    expect(registry.resolve('fake-local')).toBe(fake)
    expect(registry.tryResolve('fake-local')).toBe(fake)
    expect(registry.ids()).toEqual(['fake-local'])
  })

  it('throws on unknown id and on duplicate register', () => {
    expect(() => registry.resolve('missing')).toThrow(/Unknown executor: missing/)
    expect(registry.tryResolve('missing')).toBeNull()

    registry.register(createFakeExecutor('dup'))
    expect(() => registry.register(createFakeExecutor('dup'))).toThrow(
      /Executor already registered: dup/
    )
    expect(() => registry.register({ ...createFakeExecutor('x'), id: '  ' })).toThrow(
      /Executor id is required/
    )
  })

  it('round-trips fake dispatch → poll → done', async () => {
    const fake = createFakeExecutor('fake-sync', 'sync')
    registry.register(fake)
    const executor = registry.resolve('fake-sync')

    const handle = await executor.dispatch({
      runId: 'r1',
      nodeId: 't1',
      iteration: 0,
      prompt: 'do the thing'
    })
    expect(handle.executorId).toBe('fake-sync')
    expect(handle.remoteId).toBeUndefined()

    const status = await executor.poll(handle)
    expect(status).toEqual({
      handleId: handle.id,
      status: 'done',
      output: 'fake-ok',
      summary: 'fake completed'
    })

    await executor.cancel(handle)
    expect(fake.cancelled).toEqual([handle.id])
  })

  it('supports async handles (pending then done) without blocking dispatch', async () => {
    const fake = createFakeExecutor('fake-cloud', 'async')
    const seeded = createExecutorRegistry([fake])
    const executor = seeded.resolve('fake-cloud')

    const handle = await executor.dispatch({
      runId: 'r2',
      nodeId: 't2',
      iteration: 1,
      prompt: 'cloud task'
    })
    // Cloud-shaped: remote id present; dispatch returned promptly.
    expect(handle.remoteId).toBeDefined()

    const first = await executor.poll(handle)
    expect(first.status).toBe('pending')

    const second = await executor.poll(handle)
    expect(second.status).toBe('done')
    expect(second.output).toBe('fake-ok')
  })

  it('unregister and clear remove registrations', () => {
    registry.register(createFakeExecutor('a'))
    registry.register(createFakeExecutor('b'))
    expect(registry.unregister('a')).toBe(true)
    expect(registry.has('a')).toBe(false)
    expect(registry.unregister('a')).toBe(false)

    registry.clear()
    expect(registry.ids()).toEqual([])
  })
})
