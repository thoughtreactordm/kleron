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
 */

import { reactive, readonly, type DeepReadonly } from 'vue'
import type {
  LspDiagnostic,
  LspLanguageId,
  LspNotification,
  LspRequestKind,
  LspRequestParams,
  LspRequestResult,
  LspResult,
  LspServerCapabilities,
  LspServerStatus,
  LspTextDocument
} from '@shared/lsp'
import { normalizePath } from '../docRegistry'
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
const lastDiagnostics = new Map<string, LspDiagnostic[]>()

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

  const held = lastDiagnostics.get(key)
  if (held) sink(held)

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

const statuses = reactive(new Map<LspLanguageId, LspServerStatus>())

/** Live status per language id, for settings/status UI. */
export const serverStatuses: DeepReadonly<Map<LspLanguageId, LspServerStatus>> = readonly(statuses)

export function statusFor(languageId: LspLanguageId): LspServerStatus | null {
  return statuses.get(languageId) ?? null
}

/**
 * What the server for `languageId` can do, or null when it has not initialized
 * yet. Null means "we do not know", not "it cannot" — the client optimistically
 * asks in that case, and the main process answers with whatever the server
 * says.
 */
export function capabilitiesFor(languageId: LspLanguageId): LspServerCapabilities | null {
  return statuses.get(languageId)?.capabilities ?? null
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

let started = false

/**
 * Attach the push listeners. Idempotent and called from the first client that
 * needs it, so a build that never opens an editor never subscribes.
 */
export function startLspBridge(): void {
  if (started || !window.api?.onLspDiagnostics) return
  started = true

  window.api.onLspDiagnostics((payload) => {
    const key = normalizePath(uriToPath(payload.uri))
    lastDiagnostics.set(key, payload.diagnostics)
    const set = sinks.get(key)
    if (!set) return
    for (const sink of set) sink(payload.diagnostics)
  })

  window.api.onLspServerStatus?.((status) => {
    for (const languageId of status.languageIds) statuses.set(languageId, status)
  })

  // A renderer reload leaves servers running from the previous window; seed
  // from their current state rather than waiting for the next status change.
  void window.api.lspStatuses?.().then((current) => {
    for (const status of current) {
      for (const languageId of status.languageIds) statuses.set(languageId, status)
    }
  })
}

/** Drop every cached diagnostic and version. Test-only. */
export function _resetLspBridge(): void {
  versions.clear()
  sinks.clear()
  lastDiagnostics.clear()
  statuses.clear()
  started = false
}
