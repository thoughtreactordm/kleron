/**
 * The renderer's single point of contact with the language servers.
 *
 * Everything that has to exist exactly once lives here: the two push
 * subscriptions, the per-document version counter, the diagnostics fan-out to
 * open views, and the reactive record of what each server can do. `client.ts`
 * builds CodeMirror extensions on top of it and owns no IPC of its own.
 *
 * Two details worth stating plainly, because they are the ones that bite:
 *
 *   - **Versions are per path and monotonic for the life of the session.**
 *     A server rejects (or worse, silently mis-applies) a `didChange` whose
 *     version is not greater than the last it saw, and a file closed and
 *     reopened in the same session would otherwise start again at 1 while the
 *     server still remembered the old numbering.
 *   - **Diagnostics are held even when nothing is listening.** They arrive
 *     asynchronously and a tab can easily mount after its file has already been
 *     diagnosed, so the last payload per path is retained and replayed to a
 *     view that registers later.
 *   - **A path can have more than one server, and so more than one of
 *     everything.** A `.vue` file is served by Volar *and* by
 *     typescript-language-server (Volar 3 has no standalone mode), each
 *     publishing only its own findings and advertising only its own
 *     capabilities. Both are therefore stored per server and combined on read —
 *     storing them per path would make the second payload look like a
 *     correction of the first.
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

// ---------------------------------------------------------------------------
// Document versions
// ---------------------------------------------------------------------------

const versions = new Map<string, number>()

/** Bump and return the version for `path`. */
export function nextVersion(path: string): number {
  const key = normalizePath(path)
  const version = (versions.get(key) ?? 0) + 1
  versions.set(key, version)
  return version
}

/** Current version for `path`, without bumping it. */
export function currentVersion(path: string): number {
  return versions.get(normalizePath(path)) ?? 0
}

/** Build the wire document for `path`. */
export function textDocument(
  path: string,
  languageId: LspLanguageId,
  text: string,
  version: number
): LspTextDocument {
  return { uri: pathToUri(path), filePath: path, languageId, text, version }
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/**
 * Ask a server something.
 *
 * Never throws: an unconfigured language, a crashed server and a timeout all
 * come back as `{ ok: false }`, and a missing bridge (unit tests, a preload
 * that has not loaded) is the same answer. Callers treat all of them
 * identically — carry on without LSP — so there is nothing to distinguish.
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

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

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

/** Hand the views showing `key` what every server now says about it. */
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

// ---------------------------------------------------------------------------
// Server status
// ---------------------------------------------------------------------------

/**
 * Keyed by server *and* root, not by language: two servers can claim one
 * language, and one server can be running against two roots at once (a monorepo
 * with a package open on either side). Collapsing either would make the last
 * status win and the editor report whichever server spoke most recently.
 */
const statuses = reactive(new Map<string, LspServerStatus>())

const statusKey = (status: Pick<LspServerStatus, 'serverId' | 'root'>): string =>
  `${status.serverId} ${status.root}`

/** Live status per server, for settings/status UI. */
export const serverStatuses: DeepReadonly<Map<string, LspServerStatus>> = readonly(statuses)

/** Every server that claims `languageId`, in the order they were announced. */
export function statusesForLanguage(languageId: LspLanguageId): LspServerStatus[] {
  return [...statuses.values()].filter((status) => status.languageIds.includes(languageId))
}

/**
 * The status worth showing for `languageId`.
 *
 * Trouble outranks health: with Volar running and tsserver dead, a `.vue` file
 * is half an editor, and saying "running" would be a lie of omission. Ordering
 * the states by how much the user needs to know about them is what picks.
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
 * What is answerable for `languageId`, or null when nothing has initialized
 * yet. Null means "we do not know", not "it cannot" — the client optimistically
 * asks in that case, and the main process answers with whatever the server
 * says.
 *
 * The union across servers, because the manager fans a request out to all of
 * them: `references` is available for a `.vue` file if *either* Volar or
 * tsserver can answer it, and gating on one server's answer would suppress the
 * other's.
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

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

let started = false

// ---------------------------------------------------------------------------
// Capable languages
// ---------------------------------------------------------------------------

/**
 * Language ids some registered server claims — the answer to "is a document even
 * worth opening for this file?". Read from the main-process registry rather than
 * hardcoded, so a server added there (bundled, detected or user-declared) becomes
 * editable here with no second list to keep in step.
 *
 * A *disabled* server stays in this set: turning it back on should light up the
 * files already open, and main reattaches them (`setDisabledServerIds`) without
 * the renderer re-asking.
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

  // Which languages have a server at all. One fetch: the set is static for the
  // life of the window until a source changes (WS15-13/14), which will push.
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
 * A space hidden past its grace gave up its servers (WS35-14). Forget their
 * statuses and what they said about its files, so returning shows no stale
 * squiggles or `stopped` badges while fresh servers start and republish.
 *
 * Versions are kept on purpose. The documents are still open, and main replays
 * them to the new servers at the version it last saw. Restarting the count here
 * would make the next `didChange` older than that `didOpen`.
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
