import { ref, type Ref } from 'vue'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'

export interface ModelCatalogSpec<R> {
  /** Names the catalog in the transient-failure log, e.g. `kiro catalog`. */
  name: string
  /** Asks main for the catalog. `force` re-runs discovery where main caches it. */
  fetch: (force: boolean) => Promise<R>
  /** Stores a result main answered with, including an in-band failure. */
  apply: (result: R) => void
  /**
   * The IPC call itself failed. Each catalog decides what that leaves behind
   * (keep the last list, clear it, mark health degraded); the factory has
   * already logged it as transient.
   */
  fail: (message: string) => void
  /** Runs before every load; `false` skips it (an opt-in that's off). */
  before?: () => boolean | void
  /** The cached catalog is still good, so an unforced load does nothing. */
  fresh?: () => boolean
}

export interface ModelCatalogStore {
  loading: Ref<boolean>
  /**
   * Loads the catalog. An unforced call while one is in flight joins it; a
   * forced one queues a single follow-up run, so it never reads a result
   * that started before whatever it is refreshing for (a pull, a sign-in).
   */
  load: (force?: boolean) => Promise<void>
}

/**
 * The shared shape behind the renderer's model catalogs (Antigravity, Ollama,
 * Kiro, the key-gated HTTP brands): one in-flight load at a time, a `loading`
 * flag, a freshness check for unforced loads, and one failure path. A failed
 * IPC call is a transient poll failure (`errorStrategy`): logged at debug, and
 * surfaced through the catalog's own state rather than a toast, since every
 * picker open retries it.
 */
export function createModelCatalogStore<R>(spec: ModelCatalogSpec<R>): ModelCatalogStore {
  const loading = ref(false)
  let inFlight: Promise<void> | null = null
  let queued: Promise<void> | null = null

  async function load(force = false): Promise<void> {
    if (spec.before?.() === false) return
    if (inFlight && !force) return inFlight
    if (inFlight) {
      // One follow-up for every forced call that lands while this run is out.
      queued ??= inFlight.then(() => {
        queued = null
        return load(true)
      })
      return queued
    }
    if (!force && spec.fresh?.()) return
    loading.value = true
    const run = (async () => {
      try {
        spec.apply(await spec.fetch(force))
      } catch (err) {
        swallowTransient(undefined, spec.name)(err)
        spec.fail(errorMessage(err))
      } finally {
        loading.value = false
        inFlight = null
      }
    })()
    inFlight = run
    return run
  }

  return { loading, load }
}
