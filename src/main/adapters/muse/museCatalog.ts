/**
 * The models a muse acp session offers, for the chat picker and the delegate roster. Read from a
 * real session and cached, since nothing is hard-coded. Muse has one login, so the catalog is
 * global. Muse reports no prices.
 */
import {
  museModelsOf,
  museOptionValues,
  openMuseSession,
  type MuseApiSession,
  type MuseSessionOptions
} from './museAcp'
import { resolveExecutable, wellKnownExecutableDirs } from '../../platform/executable'

export interface MuseCatalog {
  models: Array<{ id: string; name: string }>
  /** The session's `mode` values (Muse approval modes, e.g. `onRequest`, `allowAll`). */
  modes: string[]
}

const cache = new Map<string, MuseCatalog>()
const inflight = new Map<string, Promise<MuseCatalog>>()

const CACHE_KEY = 'muse'

/** The cached Muse catalog, if one has been recorded. */
export function cachedMuseCatalog(): MuseCatalog | null {
  return cache.get(CACHE_KEY) ?? null
}

/** Keep what a session (a delegate run, a catalog read) reported. */
export function recordMuseCatalog(session: unknown): MuseCatalog | null {
  const models = museModelsOf(session)
  if (models.length === 0) return null
  const options = (session as { configOptions?: Parameters<typeof museOptionValues>[0] } | null)
    ?.configOptions
  const catalog: MuseCatalog = {
    models,
    modes: museOptionValues(options, 'mode')
  }
  cache.set(CACHE_KEY, catalog)
  return catalog
}

/**
 * Opens a short session, keeps its model list, then closes it. No prompt is sent, so nothing is
 * billed. Concurrent reads share one session. Throws MuseStartError for the caller to report or
 * swallow.
 */
export function loadMuseCatalog(
  cwd: string,
  clientVersion: string,
  spawn?: MuseSessionOptions['spawn']
): Promise<MuseCatalog> {
  const pending = inflight.get(CACHE_KEY)
  if (pending) return pending
  const run = (async (): Promise<MuseCatalog> => {
    const session: MuseApiSession = await openMuseSession({
      cwd,
      clientVersion,
      spawn
    })
    try {
      return recordMuseCatalog(session.session) ?? { models: [], modes: [] }
    } finally {
      await session.close()
    }
  })().finally(() => inflight.delete(CACHE_KEY))
  inflight.set(CACHE_KEY, run)
  return run
}

/**
 * Whether the `muse` executable is installed, without spawning it — a
 * filesystem probe (PATH plus Muse's well-known install dirs), mirroring
 * `agyInstalled`, so pickers can reserve the Muse slot at boot.
 */
export function museInstalled(): boolean {
  return resolveExecutable('muse', { extraDirs: wellKnownExecutableDirs('muse') }) !== null
}

/** Tests only. */
export function resetMuseCatalogCache(): void {
  cache.clear()
  inflight.clear()
}
