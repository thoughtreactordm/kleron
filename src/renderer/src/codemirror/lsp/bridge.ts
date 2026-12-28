/**
 * Versions never reset within a session, since a server rejects a `didChange` not newer than its
 * last. Diagnostics are kept per server and replayed to late views, so Volar and tsserver on one
 * `.vue` file do not overwrite each other.
 */

import { reactive, readonly, type DeepReadonly } from 'vue'
import type {
  LspDiagnostic,
  LspLanguageId,
  LspNotification,
  LspRequestKind,
  LspRequestParams,
  LspReleasedPayload,
  LspRequestResult,
  LspResult,
  LspServerCapabilities,
  LspServerStatus,
  LspTextDocument
} from '@shared/lsp'
import { normalizePath } from '@renderer/utils/samePath'
import { pathToUri, uriToPath } from './protocol'

const versions = new Map<string, number>()

export function nextVersion(path: string): number {
  const key = normalizePath(path)
  const version = (versions.get(key) ?? 0) + 1
  versions.set(key, version)
  return version
}

export function currentVersion(path: string): number {
  return versions.get(normalizePath(path)) ?? 0
}

export function textDocument(
  path: string,
  languageId: LspLanguageId,
  text: string,
  version: number
): LspTextDocument {
  return { uri: pathToUri(path), filePath: path, languageId, text, version }
}

/**
 * Never throws: an unconfigured language, a crashed server, a timeout and a missing bridge all
 * return `{ ok: false }`. Callers treat them alike and carry on without LSP.
 */
export async function lspRequest<K extends LspRequestKind>(
  kind: K,
  params: LspRequestParams<K>
): Promise<LspResult<LspRequestResult<K>>> {
  if (!window.api?.lspRequest) return { ok: false, error: 'Language server bridge unavailable' }
  try {
    return await window.api.lspRequest(kind, params)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Tell the server about a document. Fire and forget, by design. */
export function lspNotify(notification: LspNotification): void {
  window.api?.lspNotify?.(notification)
}

export type DiagnosticsSink = (diagnostics: LspDiagnostic[]) => void

const sinks = new Map<string, Set<DiagnosticsSink>>()
/** path → server id → that server's latest set. */
const lastDiagnostics = new Map<string, Map<string, LspDiagnostic[]>>()

/** Everything every server currently says about `key`, in server-id order. */
function combinedDiagnostics(key: string): LspDiagnostic[] {
  const byServer = lastDiagnostics.get(key)
  if (!byServer) return []
  return [...byServer.keys()].sort().flatMap((serverId) => byServer.get(serverId) ?? [])
}

function deliver(key: string): void {
  const set = sinks.get(key)
  if (!set) return
  const combined = combinedDiagnostics(key)
  for (const sink of set) sink(combined)
}

/**
 * Receive diagnostics for `path` until the returned function is called. The
 * most recent payload, if there is one, is delivered immediately.
 */
export function registerDiagnosticsSink(path: string, sink: DiagnosticsSink): () => void {
  const key = normalizePath(path)

  let set = sinks.get(key)
  if (!set) {
    set = new Set()
    sinks.set(key, set)
  }
  set.add(sink)

  if (lastDiagnostics.has(key)) sink(combinedDiagnostics(key))

  return () => {
    const current = sinks.get(key)
    if (!current) return
    current.delete(sink)
    if (current.size === 0) sinks.delete(key)
  }
}

/**
 * Keyed by server and root, not language: two servers can claim one language, and one server can
 * run against two roots at once. Collapsing either would let the last status win.
 */
const statuses = reactive(new Map<string, LspServerStatus>())

const statusKey = (status: Pick<LspServerStatus, 'serverId' | 'root'>): string =>
  `${status.serverId} ${status.root}`

export const serverStatuses: DeepReadonly<Map<string, LspServerStatus>> = readonly(statuses)

/** Every server that claims `languageId`, in the order they were announced. */
export function statusesForLanguage(languageId: LspLanguageId): LspServerStatus[] {
  return [...statuses.values()].filter((status) => status.languageIds.includes(languageId))
}

/**
 * Trouble outranks health: with Volar running and tsserver dead, a `.vue` file is half an editor,
 * so "running" would be a lie of omission. The states are ordered by how much the user needs to
 * know.
 */
const STATUS_PRIORITY: Record<LspServerStatus['state'], number> = {
  failed: 0,
  restarting: 1,
  unavailable: 2,
  // A tcp peer we cannot reach is worth surfacing over a server merely starting:
  // `starting` resolves itself, `waiting` stays until the peer comes up.
  waiting: 3,
  starting: 4,
  stopped: 5,
  running: 6
}

export function statusFor(languageId: LspLanguageId): LspServerStatus | null {
  const candidates = statusesForLanguage(languageId)
  if (candidates.length === 0) return null
  return candidates.reduce((worst, status) =>
    STATUS_PRIORITY[status.state] < STATUS_PRIORITY[worst.state] ? status : worst
  )
}

/**
 * Null means unknown, not unsupported: the client then asks optimistically and the server answers.
 * The union across servers, since requests fan out to all of them, so `references` on a `.vue`
 * file works if either Volar or tsserver can answer.
 */
export function capabilitiesFor(languageId: LspLanguageId): LspServerCapabilities | null {
  const known = statusesForLanguage(languageId)
    .map((status) => status.capabilities)
    .filter((capabilities): capabilities is LspServerCapabilities => capabilities !== undefined)

  if (known.length === 0) return null

  return {
    completion: known.some((capabilities) => capabilities.completion),
    completionTriggerCharacters: [
      ...new Set(known.flatMap((capabilities) => capabilities.completionTriggerCharacters))
    ],
    hover: known.some((capabilities) => capabilities.hover),
    definition: known.some((capabilities) => capabilities.definition),
    references: known.some((capabilities) => capabilities.references),
    documentSymbols: known.some((capabilities) => capabilities.documentSymbols)
  }
}

let started = false

/**
 * Language ids that some registered server claims, read from the main-process registry rather than
 * hardcoded. A disabled server stays in the set so re-enabling lights up open files, which main
 * reattaches without the renderer re-asking.
 */
const capableLanguages = reactive(new Set<string>())

/** True when some server claims `languageId`. Reactive — fills once the registry answers. */
export function isLspCapableLanguage(languageId: string): boolean {
  return capableLanguages.has(languageId)
}

/**
 * Attach the push listeners. Idempotent and called from the first client that
 * needs it, so a build that never opens an editor never subscribes.
 */
export function startLspBridge(): void {
  if (started || !window.api?.onLspDiagnostics) return
  started = true

  window.api.onLspDiagnostics((payload) => {
    const key = normalizePath(uriToPath(payload.uri))

    let byServer = lastDiagnostics.get(key)
    if (!byServer) {
      byServer = new Map()
      lastDiagnostics.set(key, byServer)
    }
    byServer.set(payload.serverId, payload.diagnostics)
    deliver(key)
  })

  window.api.onLspServerStatus?.((status) => {
    statuses.set(statusKey(status), status)
  })

  window.api.onLspReleased?.(forgetReleasedSessions)

  // A renderer reload leaves servers running from the previous window; seed
  // from their current state rather than waiting for the next status change.
  window.api
    .lspStatuses?.()
    .then((current) => {
      for (const status of current) statuses.set(statusKey(status), status)
    })
    .catch((err: unknown) => {
      // The next status push fills the map in.
      console.warn('[lsp] could not seed server statuses', err)
    })

  // Which languages have a server at all. One fetch suffices: the set is static for the life of
  // the window until a source changes, which will push.
  window.api
    .lspLanguages?.()
    .then((languages) => {
      capableLanguages.clear()
      for (const language of languages) capableLanguages.add(language)
    })
    .catch((err: unknown) => {
      console.warn('[lsp] could not list languages with a server; IntelliSense stays off', err)
    })
}

/**
 * Forget a released space's statuses and diagnostics so no stale squiggles or badges show.
 * Versions are kept on purpose: main replays open documents at the version it last saw, and a
 * reset count would make the next `didChange` older than that `didOpen`.
 */
export function forgetReleasedSessions(payload: LspReleasedPayload): void {
  for (const session of payload.sessions) {
    statuses.delete(statusKey(session))
    for (const uri of session.uris) {
      const key = normalizePath(uriToPath(uri))
      const byServer = lastDiagnostics.get(key)
      if (!byServer?.delete(session.serverId)) continue
      if (byServer.size === 0) lastDiagnostics.delete(key)
      deliver(key)
    }
  }
}

/** Drop every cached diagnostic and version. Test-only. */
export function _resetLspBridge(): void {
  versions.clear()
  sinks.clear()
  lastDiagnostics.clear()
  statuses.clear()
  capableLanguages.clear()
  started = false
}
