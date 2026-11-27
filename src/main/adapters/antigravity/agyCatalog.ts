/**
 * The models a Gemini API key (or Vertex) session offers, for the delegate
 * roster and router. Read from a real `agy acp` session's
 * `models.availableModels`, because the key and the subscription sign-ins
 * list different models (25 Gemini-only ids on a key in the probe), and
 * nothing is hard-coded. A catalog belongs to one sign-in: a new key or a
 * switch to Vertex reads it again.
 *
 * agy reports one context window per session (`usage_update.size`, 1,048,576
 * in the probe), not one per model, so `contextLength` is that window. agy
 * reports no prices, so the roster carries none. Electron-free.
 */
import { createHash } from 'crypto'
import {
  agyModelsOf,
  openAgyApiSession,
  type AgyApiSignIn,
  type AgyModelInfo,
  type AgySessionOptions
} from './agyAcp'

export interface AgyCatalog {
  models: AgyModelInfo[]
  /** The session's context window, when agy reported one. */
  contextLength?: number
}

/** How long a catalog read waits for the `usage_update` that carries the window. */
const WINDOW_WAIT_MS = 1500

const cache = new Map<string, AgyCatalog>()
const inflight = new Map<string, Promise<AgyCatalog>>()

/** Which sign-in a catalog belongs to, without keeping the key itself. */
export function agySignInFingerprint(signIn: AgyApiSignIn): string {
  if (signIn.kind === 'vertex') return 'vertex'
  return `api-key:${createHash('sha256').update(signIn.apiKey).digest('hex').slice(0, 16)}`
}

export function cachedAgyCatalog(signIn: AgyApiSignIn): AgyCatalog | null {
  return cache.get(agySignInFingerprint(signIn)) ?? null
}

/** Keep what a session (a delegate run, a catalog read) reported. */
export function recordAgyCatalog(
  signIn: AgyApiSignIn,
  session: unknown,
  contextLength?: number
): AgyCatalog | null {
  const models = agyModelsOf(session)
  if (models.length === 0) return null
  const key = agySignInFingerprint(signIn)
  const window = contextLength ?? cache.get(key)?.contextLength
  const catalog: AgyCatalog = { models, ...(window !== undefined && { contextLength: window }) }
  cache.set(key, catalog)
  return catalog
}

/** The `size` of a `usage_update`, when the notification is one. */
export function agyWindowOf(update: unknown): number | undefined {
  const u = update as { sessionUpdate?: unknown; size?: unknown } | null
  return u?.sessionUpdate === 'usage_update' && typeof u.size === 'number' && u.size > 0
    ? u.size
    : undefined
}

/**
 * Open a short session on this sign-in, keep its model list, and close it.
 * No prompt is sent, so nothing is billed. Concurrent reads share one
 * session. Throws `AgyStartError` (not installed, refused key, subscription
 * fallback) for the caller to report or swallow.
 */
export function loadAgyCatalog(
  signIn: AgyApiSignIn,
  cwd: string,
  spawn?: AgySessionOptions['spawn']
): Promise<AgyCatalog> {
  const key = agySignInFingerprint(signIn)
  const pending = inflight.get(key)
  if (pending) return pending
  const run = (async (): Promise<AgyCatalog> => {
    let window: number | undefined
    let sawWindow: () => void = () => {}
    const windowSeen = new Promise<void>((resolve) => (sawWindow = resolve))
    const session = await openAgyApiSession({
      signIn,
      cwd,
      spawn,
      onUpdate: ({ update }) => {
        window ??= agyWindowOf(update)
        if (window !== undefined) sawWindow()
      }
    })
    try {
      await Promise.race([windowSeen, new Promise((r) => setTimeout(r, WINDOW_WAIT_MS))])
      return recordAgyCatalog(signIn, session.session, window) ?? { models: [] }
    } finally {
      await session.close()
    }
  })().finally(() => inflight.delete(key))
  inflight.set(key, run)
  return run
}

/** Tests only. */
export function resetAgyCatalogCache(): void {
  cache.clear()
  inflight.clear()
}
