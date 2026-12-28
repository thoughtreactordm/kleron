// Main-process registry that resolves executors by id; the Executor contract lives in
// `shared/executors`. Cloud executors MUST return promptly from dispatch with a pending handle,
// since the registry does not block or poll.

import type { Executor } from '../../../shared/executors'

export class ExecutorRegistry {
  private readonly byId = new Map<string, Executor>()

  register(executor: Executor): void {
    const id = executor.id?.trim()
    if (!id) throw new Error('Executor id is required')
    if (this.byId.has(id)) {
      throw new Error(`Executor already registered: ${id}`)
    }
    this.byId.set(id, executor)
  }

  resolve(id: string): Executor {
    const executor = this.tryResolve(id)
    if (!executor) throw new Error(`Unknown executor: ${id}`)
    return executor
  }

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

  unregister(id: string): boolean {
    const key = id?.trim()
    if (!key) return false
    return this.byId.delete(key)
  }

  clear(): void {
    this.byId.clear()
  }
}

/** Registers the given executors in order; with no argument it is an empty registry. */
export function createExecutorRegistry(executors: readonly Executor[] = []): ExecutorRegistry {
  const registry = new ExecutorRegistry()
  for (const executor of executors) {
    registry.register(executor)
  }
  return registry
}
