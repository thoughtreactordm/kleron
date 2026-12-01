import { describe, expect, it, vi } from 'vitest'
import { createModelCatalogStore } from '../createModelCatalogStore'

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('createModelCatalogStore', () => {
  it('joins an in-flight load for unforced calls', async () => {
    const gate = deferred<string>()
    const fetch = vi.fn(() => gate.promise)
    const apply = vi.fn()
    const store = createModelCatalogStore({ name: 't', fetch, apply, fail: vi.fn() })

    const a = store.load()
    const b = store.load()
    expect(store.loading.value).toBe(true)
    gate.resolve('x')
    await Promise.all([a, b])

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith('x')
    expect(store.loading.value).toBe(false)
  })

  it('queues one follow-up run for forced calls made while loading', async () => {
    const results = ['stale', 'fresh']
    const gates = [deferred<string>(), deferred<string>()]
    let call = 0
    const fetch = vi.fn(() => gates[call++].promise)
    const apply = vi.fn()
    const store = createModelCatalogStore({ name: 't', fetch, apply, fail: vi.fn() })

    const first = store.load()
    const forcedA = store.load(true)
    const forcedB = store.load(true)
    gates[0].resolve(results[0])
    await first
    await Promise.resolve()
    gates[1].resolve(results[1])
    await Promise.all([forcedA, forcedB])

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(apply.mock.calls.map((c) => c[0])).toEqual(['stale', 'fresh'])
  })

  it('skips unforced loads while fresh, and every load when before() says no', async () => {
    const fetch = vi.fn(async () => 'x')
    const fresh = vi.fn(() => true)
    let enabled = true
    const store = createModelCatalogStore({
      name: 't',
      fetch,
      apply: vi.fn(),
      fail: vi.fn(),
      fresh,
      before: () => enabled
    })

    await store.load()
    expect(fetch).not.toHaveBeenCalled()
    await store.load(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    enabled = false
    await store.load(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('hands a failed call to fail() with the unwrapped message', async () => {
    const fail = vi.fn()
    const store = createModelCatalogStore({
      name: 't',
      fetch: async () => {
        throw new Error("Error invoking remote method 'x:list': Error: daemon down")
      },
      apply: vi.fn(),
      fail
    })

    await store.load()
    expect(fail).toHaveBeenCalledWith('daemon down')
    expect(store.loading.value).toBe(false)
  })
})
