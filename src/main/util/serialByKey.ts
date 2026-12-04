// =============================================================================
// serialByKey — run async tasks one at a time per key.
// =============================================================================
// The board and wiki services read a file, change it and write it back. With
// sync fs that ran in one tick; with fs.promises two edits to the same root
// could interleave and one would be lost. Each service queues its writes on its
// PM root, so writes to one root land in call order and different roots don't
// wait on each other.
// =============================================================================

/**
 * A queue keyed by string. `run(key, task)` starts `task` once every earlier
 * task on `key` has settled, and resolves or rejects with `task`'s own result.
 * A failed task doesn't block the ones after it.
 */
export function createKeyedSerial(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>()
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = tails.get(key) ?? Promise.resolve()
    // Run after the previous task whether it resolved or rejected.
    const result = prev.then(task, task)
    // The tail never rejects, so a failure doesn't poison the next task.
    const tail = result.then(
      () => undefined,
      () => undefined
    )
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return result
  }
}
