// =============================================================================
// ExecutorRegistry — resolve Ouro node executors by id (LM-06).
// =============================================================================
// The Executor contract lives in shared/loop (LM-01) so vitest and the runtime
// share one shape. This registry is the main-process seam: LocalAgent /
// Delegate / ClaudeCloud / CodexCloud register here; OuroRuntime (LM-09)
// resolves by TaskNode.executorId (or graph defaults).
//
// Cloud executors MUST return promptly from dispatch with a pending handle —
// the registry itself does not block or poll; that is the runtime's job.
// =============================================================================

import type { Executor } from '../../../../shared/loop'

export class ExecutorRegistry {
  private readonly byId = new Map<string, Executor>()

  /** Register an executor. Throws if `executor.id` is already taken. */
  register(executor: Executor): void {
    const id = executor.id?.trim()
    if (!id) throw new Error('Executor id is required')
    if (this.byId.has(id)) {
      throw new Error(`Executor already registered: ${id}`)
    }
    this.byId.set(id, executor)
  }

  /** Resolve an executor by id, or throw. */
  resolve(id: string): Executor {
    const executor = this.tryResolve(id)
    if (!executor) throw new Error(`Unknown executor: ${id}`)
    return executor
  }

  /** Resolve an executor by id, or `null` when missing. */
  tryResolve(id: string): Executor | null {
    const key = id?.trim()
    if (!key) return null
    return this.byId.get(key) ?? null
  }

  has(id: string): boolean {
    return this.tryResolve(id) !== null
  }

  /** Registered executor ids (insertion order). */
  ids(): string[] {
    return [...this.byId.keys()]
  }

  /** Remove a registration. Returns true when something was removed. */
  unregister(id: string): boolean {
    const key = id?.trim()
    if (!key) return false
    return this.byId.delete(key)
  }

  clear(): void {
    this.byId.clear()
  }
}

/** Empty registry — callers register built-ins (LM-07+) or fakes in tests. */
export function createExecutorRegistry(executors: readonly Executor[] = []): ExecutorRegistry {
  const registry = new ExecutorRegistry()
  for (const executor of executors) {
    registry.register(executor)
  }
  return registry
}
