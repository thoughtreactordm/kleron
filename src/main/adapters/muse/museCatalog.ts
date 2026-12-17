/**
 * The models a `muse acp` session offers: for the chat's model picker and the
 * delegate roster. Read from a real session (see `museModelsOf`) because
 * nothing is hard-coded, and kept cached so a live chat or delegate session
 * can refresh what a catalog read found. Muse has a single login, so the
 * catalog is global — no sign-in fingerprint, no tier, unlike `agyCatalog`.
 * It also keeps the `mode` values the session offers.
 *
 * When Muse reports a context window (`usage_update.size`), `contextLength`
 * is that window. Muse reports no prices, so the roster carries none.
 * Electron-free. Drafted by a delegated Ollama model (`qwen3.8:27b-gpu`) from
 * `agyCatalog.ts`; see wiki `spec-muse-delegate-and-catalog` §4.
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
  /** The session's context window, when Muse reported one. */
  contextLength?: number
}

/** How long a catalog read waits for the `usage_update` that carries the window. */
const WINDOW_WAIT_MS = 0

const cache = new Map<string, MuseCatalog>()
const inflight = new Map<string, Promise<MuseCatalog>>()

const CACHE_KEY = 'muse'

/** The cached Muse catalog, if one has been recorded. */
export function cachedMuseCatalog(): MuseCatalog | null {
  return cache.get(CACHE_KEY) ?? null
}

/** Keep what a session (a delegate run, a catalog read) reported. */
export function recordMuseCatalog(session: unknown, contextLength?: number): MuseCatalog | null {
  const models = museModelsOf(session)
  if (models.length === 0) return null
  const window = contextLength ?? cache.get(CACHE_KEY)?.contextLength
  const options = (session as { configOptions?: Parameters<typeof museOptionValues>[0] } | null)
    ?.configOptions
  const catalog: MuseCatalog = {
    models,
    modes: museOptionValues(options, 'mode'),
    ...(window !== undefined && { contextLength: window })
  }
  cache.set(CACHE_KEY, catalog)
  return catalog
}

/** The `size` of a `usage_update`, when the notification is one. */
export function museWindowOf(update: unknown): number | undefined {
  const u = update as { sessionUpdate?: unknown; size?: unknown } | null
  return u?.sessionUpdate === 'usage_update' && typeof u.size === 'number' && u.size > 0
    ? u.size
    : undefined
}

/**
 * Open a short session, keep its model list, and close it.
 * No prompt is sent, so nothing is billed. Concurrent reads share one
 * session. Throws `MuseStartError` for the caller to report or swallow.
 */
export function loadMuseCatalog(
  cwd: string,
  spawn?: MuseSessionOptions['spawn']
): Promise<MuseCatalog> {
  const pending = inflight.get(CACHE_KEY)
  if (pending) return pending
  const run = (async (): Promise<MuseCatalog> => {
    let window: number | undefined
    let sawWindow: () => void = () => {}
    const windowSeen = new Promise<void>((resolve) => (sawWindow = resolve))
    const onUpdate: MuseSessionOptions['onUpdate'] = ({ update }) => {
      window ??= museWindowOf(update)
      if (window !== undefined) sawWindow()
    }
    const session: MuseApiSession = await openMuseSession({ cwd, spawn, onUpdate })
    try {
      await Promise.race([windowSeen, new Promise((r) => setTimeout(r, WINDOW_WAIT_MS))])
      return recordMuseCatalog(session.session, window) ?? { models: [], modes: [] }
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
