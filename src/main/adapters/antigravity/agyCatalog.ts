/**
 * The models an `agy acp` session offers on one sign-in: for the chat's model
 * picker (any sign-in) and the delegate roster and router (a key or Vertex).
 * Read from a real session's `models.availableModels`, because the key and
 * the subscription sign-ins list different models (25 Gemini-only ids on a
 * key in the probe), and nothing is hard-coded. A catalog belongs to one
 * sign-in: a new key or a switch to Vertex or Google reads it again. It also
 * keeps the plan (`_meta.antigravity.tier`) the session said it was on, and
 * the `mode` values it offers, so the composer offers Plan only where agy has
 * a `plan` mode.
 *
 * agy reports one context window per session (`usage_update.size`, 1,048,576
 * in the probe), not one per model, so `contextLength` is that window. agy
 * reports no prices, so the roster carries none. Electron-free.
 */
import { createHash } from 'crypto'
import {
  agyModelsOf,
  agyOptionValues,
  agySubscriptionTier,
  openAgyApiSession,
  openAgySession,
  type AgyModelInfo,
  type AgySessionOptions,
  type AgySignIn,
  type AgyTier
} from './agyAcp'

export interface AgyCatalog {
  models: AgyModelInfo[]
  /** The session's `mode` values (`default`, `accept-edits`, `auto`, `plan`). */
  modes: string[]
  /** The session's context window, when agy reported one. */
  contextLength?: number
  /** The subscription the session was on; null on a key or Vertex; unset when unknown. */
  tier?: AgyTier | null
}

/** How long a catalog read waits for the `usage_update` that carries the window. */
const WINDOW_WAIT_MS = 1500

const cache = new Map<string, AgyCatalog>()
const inflight = new Map<string, Promise<AgyCatalog>>()

/** Which sign-in a catalog belongs to, without keeping the key itself. */
export function agySignInFingerprint(signIn: AgySignIn): string {
  if (signIn.kind === 'vertex' || signIn.kind === 'google') return signIn.kind
  return `api-key:${createHash('sha256').update(signIn.apiKey).digest('hex').slice(0, 16)}`
}

export function cachedAgyCatalog(signIn: AgySignIn): AgyCatalog | null {
  return cache.get(agySignInFingerprint(signIn)) ?? null
}

/** Keep what a session (a delegate run, a catalog read) reported. */
export function recordAgyCatalog(
  signIn: AgySignIn,
  session: unknown,
  contextLength?: number
): AgyCatalog | null {
  const models = agyModelsOf(session)
  if (models.length === 0) return null
  const key = agySignInFingerprint(signIn)
  const window = contextLength ?? cache.get(key)?.contextLength
  const options = (session as { configOptions?: Parameters<typeof agyOptionValues>[0] } | null)
    ?.configOptions
  const catalog: AgyCatalog = {
    models,
    modes: agyOptionValues(options, 'mode'),
    ...(window !== undefined && { contextLength: window }),
    tier: agySubscriptionTier(session)
  }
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
  signIn: AgySignIn,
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
    const onUpdate: AgySessionOptions['onUpdate'] = ({ update }) => {
      window ??= agyWindowOf(update)
      if (window !== undefined) sawWindow()
    }
    // A key or Vertex read refuses a session that fell back to the
    // subscription: the delegate roster must never list those models.
    const session =
      signIn.kind === 'google'
        ? await openAgySession({ signIn, cwd, spawn, onUpdate })
        : await openAgyApiSession({ signIn, cwd, spawn, onUpdate })
    try {
      await Promise.race([windowSeen, new Promise((r) => setTimeout(r, WINDOW_WAIT_MS))])
      return recordAgyCatalog(signIn, session.session, window) ?? { models: [], modes: [] }
    } finally {
      await session.close()
    }
  })().finally(() => inflight.delete(key))
  inflight.set(key, run)
  return run
}

/** Note the plan a live chat session opened on, for the sign-in's catalog. */
export function recordAgyTier(signIn: AgySignIn, tier: AgyTier | null): void {
  const catalog = cache.get(agySignInFingerprint(signIn))
  if (catalog) catalog.tier = tier
}

/** Tests only. */
export function resetAgyCatalogCache(): void {
  cache.clear()
  inflight.clear()
}
