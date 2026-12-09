// =============================================================================
// LanguageServerManager — real language servers, supervised
// =============================================================================
// Generalises the rust-analyzer bridge that used to be `RustLanguageService`
// (deleted in WS15-8) into something language-agnostic: one **session** per
// (server config × workspace root), each owning a child process, its JSON-RPC
// conversation and the set of documents the renderer has open against it.
//
// What the generalisation actually buys, beyond "not hard-coded to Rust":
//
//   - **Sessions are keyed by root, not global.** The old service kept a single
//     process and silently restarted it whenever a file from a different crate
//     arrived, throwing away the index it had just built. Two crates (or a
//     monorepo's two packages) now get a server each and both stay warm.
//   - **Crashes are survivable.** A server that dies is restarted on an
//     exponential backoff and *resynced* — every document the renderer still has
//     open is re-`didOpen`ed, so the client does not have to notice. The old
//     path rejected the in-flight requests and left the next one to rediscover
//     that nothing was running.
//   - **State is observable.** `lsp:status` reports starting / running /
//     restarting / failed with a reason, which is what lets the editor say
//     "rust-analyzer crashed" instead of quietly answering nothing.
//
// The framing, the backoff curve, the root resolution and result shaping
// (`lsp/lspNormalizers`) live in `lsp/` as pure modules so they can be tested
// without a process. LanguageServerSession owns one process; this file routes
// documents and requests across sessions and releases a space's servers after
// its hidden grace (WS35-14).
//
// Feature settings are deliberately absent: the renderer's `editor.lsp.*`
// toggles gate whether a document is ever opened, so main needs no view of
// them. The one exception is `editor.lsp.disabled` — a per-server switch — which
// main *does* honour, because disabling one of several servers on a file (Volar
// while tsserver stays) is below the resolution of the renderer's per-document
// gate. The wiring feeds it in through `setDisabledServerIds`; the manager
// stays electron-free.
// =============================================================================

import { EventEmitter } from 'events'
import type {
  LspDiagnosticsPayload,
  LspHover,
  LspNotification,
  LspRequestEnvelope,
  LspRequestKind,
  LspReleasedPayload,
  LspRequestResult,
  LspResult,
  LspServerStatus,
  LspSymbolInformation,
  LspTextDocument
} from '@shared/lsp'
import {
  configsForLanguage,
  defaultLanguageServers,
  filterDisabledServers,
  rebuildLanguageServers,
  resolveArgs,
  resolveInitializationOptions,
  resolveWorkspaceRoot,
  sessionKey,
  TYPESCRIPT_SERVER_ID,
  type LanguageServerConfig
} from './lsp/serverRegistry'
import { getCurrentProjectPath } from './projectState'
import {
  isRecord,
  mergeAnswers,
  normalizeCompletion,
  normalizeLocations,
  type Answer
} from './lsp/lspNormalizers'
import { LanguageServerSession } from './LanguageServerSession'

/**
 * How long a hidden space keeps its language servers (WS35-14, spec-hub H23).
 * Long enough that a Hub peek or a hop to another space and back doesn't
 * restart tsserver, short enough that a space left behind stops costing its
 * servers (836 MB for the TS and Vue pair on this repo). A constant rather than
 * an `editor.lsp.hiddenGraceSeconds` setting until someone needs to tune it.
 */
const HIDDEN_GRACE_MS = 2 * 60_000

/** The `workspace/executeCommand` typescript-language-server exposes for raw tsserver calls. */
const TSSERVER_REQUEST_COMMAND = 'typescript.tsserverRequest'
/**
 * Forwarding budget. Longer than an editor request because the first one in a
 * cold repository waits on tsserver loading the whole project, and answering
 * late still beats answering `null` — which Volar would remember.
 */
const TSSERVER_FORWARD_TIMEOUT_MS = 30_000

/** Whether two id sets hold the same members — the disabled-set change guard. */
function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * What a config tells a server started at `root`, as one comparable string. The
 * per-root fields are resolved first, because builtins build them as closures
 * that are fresh objects on every recompose.
 */
function configFingerprint(config: LanguageServerConfig, root: string): string {
  return JSON.stringify({
    ...config,
    args: resolveArgs(config, root),
    initializationOptions: resolveInitializationOptions(config, root)
  })
}

/** A document the renderer has open, and whose it is. */
interface OpenDocument {
  document: LspTextDocument
  /**
   * The spaces whose editors had it open (WS35-14). More than one when live
   * spaces share a folder. Empty when it was opened with no space visible, and
   * such a document is never released.
   */
  spaceIds: Set<string>
  /**
   * The root-marker fallback, fixed at first open. Root resolution otherwise
   * falls back to the visible space's project, and a hidden space's files would
   * resolve against another project when a rebuild or a show replays them.
   */
  projectRoot: string | null
}

export interface LanguageServerManagerOptions {
  /** Server configs to serve from. Defaults to the shared registry. */
  registry?: readonly LanguageServerConfig[]
  /** Project root used when no root marker matches. Defaults to app state. */
  resolveProjectRoot?: () => string | null
  /** Server ids to keep switched off (`editor.lsp.disabled`). */
  disabledServerIds?: readonly string[]
  /** How long a hidden space keeps its servers. Defaults to `HIDDEN_GRACE_MS`. */
  hiddenGraceMs?: number
}

export class LanguageServerManager extends EventEmitter {
  private readonly sessions = new Map<string, LanguageServerSession>()
  private readonly injectedRegistry: readonly LanguageServerConfig[] | null
  private readonly resolveProjectRoot: () => string | null
  /**
   * Server ids the user switched off. Filtered out of `registry` so no session
   * spawns for them, and re-derived — sessions disposed, documents reattached —
   * whenever `setDisabledServerIds` is handed a new set.
   */
  private disabledServerIds: ReadonlySet<string>
  /**
   * Every document the renderer has open, by URI. Sessions hold their own copies,
   * but a server toggled off drops its sessions — this is the one place the full
   * document survives, so re-enabling a server (or showing a released space)
   * can replay `didOpen` to it.
   */
  private readonly openDocuments = new Map<string, OpenDocument>()
  /**
   * Language servers follow the visible space (WS35-14, spec-hub H23). Hiding a
   * space starts a grace timer, and when it runs out the space is *released*:
   * every server only its documents use is disposed. Its documents stay here,
   * dormant, and showing the space replays them.
   */
  private visibleSpaceId: string | null = null
  private readonly releasedSpaces = new Set<string>()
  private readonly graceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly hiddenGraceMs: number
  /**
   * Where a URI's sessions were found when it was opened. `didClose` carries a
   * path so this is only a fast path, but a file deleted from disk between open
   * and close would otherwise re-resolve to a different root and leak the entry.
   */
  private readonly sessionsByUri = new Map<string, string[]>()
  /**
   * States that have no session behind them — an unserved language, a server
   * whose binary is missing. Held rather than merely emitted so a renderer that
   * reloads is seeded with them, and keyed so a keystroke does not re-announce
   * what the user already knows.
   */
  private readonly announced = new Map<string, LspServerStatus>()

  constructor(options: LanguageServerManagerOptions = {}) {
    super()
    this.injectedRegistry = options.registry ?? null
    this.resolveProjectRoot = options.resolveProjectRoot ?? getCurrentProjectPath
    this.disabledServerIds = new Set(options.disabledServerIds ?? [])
    this.hiddenGraceMs = options.hiddenGraceMs ?? HIDDEN_GRACE_MS
  }

  /**
   * Built on first use, not at construction: the default registry stats the
   * filesystem looking for servers, and this module is imported long before a
   * window exists to want one.
   *
   * The disabled filter is applied per-read rather than baked in, so
   * `setDisabledServerIds` takes effect on the very next resolution.
   */
  private get registry(): readonly LanguageServerConfig[] {
    return filterDisabledServers(this.baseRegistry, [...this.disabledServerIds])
  }

  /** The composed registry before the disabled filter — every server Kleron knows. */
  private get baseRegistry(): readonly LanguageServerConfig[] {
    return this.injectedRegistry ?? defaultLanguageServers()
  }

  /**
   * Every language id some registered server claims, disabled or not.
   *
   * The renderer keys "should I even open a document?" off this: a disabled
   * server stays in the set so re-enabling it lights up already-open files
   * without the renderer having to re-fetch. What a *disabled* server will not
   * do is spawn — that filtering happens in `registry`, out of the renderer's view.
   */
  capableLanguageIds(): string[] {
    const ids = new Set<string>()
    for (const config of this.baseRegistry) {
      for (const languageId of config.languageIds) ids.add(languageId)
    }
    return [...ids]
  }

  /**
   * Switch the set of disabled servers, disposing and reattaching in place — no
   * app restart. Newly-disabled servers lose their live sessions; newly-enabled
   * ones pick up every document still open. A no-op when the set is unchanged,
   * so it is safe to call on every settings change.
   */
  setDisabledServerIds(ids: readonly string[]): void {
    const next = new Set(ids)
    if (sameIds(next, this.disabledServerIds)) return
    this.disabledServerIds = next

    // Drop the sessions of servers that just went dark. Disposal emits a final
    // `stopped`, which is what tells the editor the server is gone.
    for (const [key, session] of [...this.sessions]) {
      if (next.has(session.config.id)) {
        session.dispose()
        this.sessions.delete(key)
      }
    }
    this.pruneSessionsByUri()

    // A gap announced under the old set (a `none <lang>` for a language whose
    // only server was off) must not outlive it — clear and let the replay below
    // re-announce whatever still holds.
    this.announced.clear()

    // Replay open documents through the new registry: `acquireSessions` now
    // yields any just-enabled server, and `syncDocument` sends `didOpen` only to
    // sessions that have not seen the file — so surviving servers are untouched.
    this.reattach(this.liveDocuments(), 'reattach')
  }

  /**
   * Recompose the registry from its sources (builtins + catalog + user lsp.json)
   * and reconcile running sessions: dispose those whose config disappeared or
   * changed, attach new ones for freshly-declared servers. Called when an
   * `lsp.json` file is saved, and when the visible space changes (its project's
   * `lsp.json` scopes the user servers). A recompose that changes nothing for a
   * session leaves it running, which is what lets a hop between spaces keep
   * tsserver (WS35-14).
   *
   * `rescan` also probes `PATH` again for installed servers. That is a few
   * hundred milliseconds of synchronous `stat` calls on Windows, so the space
   * switch leaves it off and reuses the last scan.
   */
  rebuildRegistry(options: { rescan?: boolean } = {}): void {
    if (!this.injectedRegistry) rebuildLanguageServers(options)

    const configs = new Map(this.registry.map((config) => [config.id, config]))
    for (const [key, session] of [...this.sessions]) {
      const next = configs.get(session.config.id)
      const unchanged =
        next !== undefined &&
        !next.unavailableReason &&
        configFingerprint(next, session.root) === configFingerprint(session.config, session.root)
      if (unchanged) continue
      session.dispose()
      this.sessions.delete(key)
    }
    this.pruneSessionsByUri()
    this.announced.clear()

    this.reattach(this.liveDocuments(), 'reattach after rebuild')
  }

  // ── Spaces (WS35-14) ──────────────────────────────────────────────────────

  /**
   * Follow the visible space: `null` while the Hub is up. The space being left
   * keeps its servers for the grace period. The space being shown cancels its
   * timer, and if it was already released its documents reattach. Servers still
   * start only for languages it has a file open in.
   */
  setVisibleSpace(id: string | null): void {
    const previous = this.visibleSpaceId
    if (previous === id) return
    this.visibleSpaceId = id
    if (previous !== null) this.startGrace(previous)
    if (id === null) return
    this.cancelGrace(id)
    if (this.releasedSpaces.delete(id)) {
      this.reattach(this.documentsOf(id), 'reattach on show')
    }
  }

  /**
   * End a space: dispose the servers only it used and forget its documents. Its
   * editors are gone, so nothing will replay them.
   */
  closeSpace(id: string): void {
    this.cancelGrace(id)
    if (this.visibleSpaceId === id) this.visibleSpaceId = null
    this.release(id)
    this.releasedSpaces.delete(id)
    for (const [uri, open] of [...this.openDocuments]) {
      if (!open.spaceIds.delete(id) || open.spaceIds.size > 0) continue
      this.openDocuments.delete(uri)
      this.sessionsByUri.delete(uri)
    }
  }

  onReleased(listener: (payload: LspReleasedPayload) => void): () => void {
    this.on('released', listener)
    return () => this.off('released', listener)
  }

  private startGrace(id: string): void {
    this.cancelGrace(id)
    if (this.releasedSpaces.has(id)) return
    const timer = setTimeout(() => {
      this.graceTimers.delete(id)
      if (this.visibleSpaceId !== id) this.release(id)
    }, this.hiddenGraceMs)
    timer.unref?.()
    this.graceTimers.set(id, timer)
  }

  private cancelGrace(id: string): void {
    const timer = this.graceTimers.get(id)
    if (timer) clearTimeout(timer)
    this.graceTimers.delete(id)
  }

  /**
   * Dispose every session whose documents all belong to released spaces, `id`
   * now among them. A session a live document still uses (another space on a
   * shared folder, a file opened from the Hub) keeps running.
   */
  private release(id: string): void {
    this.releasedSpaces.add(id)

    const held = new Set<string>()
    const dormant: string[] = []
    for (const [uri, open] of this.openDocuments) {
      if (this.isDormant(open)) {
        if (open.spaceIds.has(id)) dormant.push(uri)
      } else {
        for (const key of this.sessionsByUri.get(uri) ?? []) held.add(key)
      }
    }

    const released = new Map<string, { serverId: string; root: string; uris: string[] }>()
    for (const uri of dormant) {
      for (const key of this.sessionsByUri.get(uri) ?? []) {
        if (held.has(key)) continue
        let entry = released.get(key)
        if (!entry) {
          const session = this.sessions.get(key)
          if (!session) continue
          // Deleted before dispose, so its final `stopped` doesn't go looking.
          this.sessions.delete(key)
          session.dispose()
          entry = { serverId: session.config.id, root: session.root, uris: [] }
          released.set(key, entry)
        }
        entry.uris.push(uri)
      }
    }
    this.pruneSessionsByUri()

    if (released.size > 0) this.emit('released', { sessions: [...released.values()] })
  }

  /** Every space that had it open has been released. */
  private isDormant(open: OpenDocument): boolean {
    if (open.spaceIds.size === 0) return false
    for (const id of open.spaceIds) if (!this.releasedSpaces.has(id)) return false
    return true
  }

  private liveDocuments(): OpenDocument[] {
    return [...this.openDocuments.values()].filter((open) => !this.isDormant(open))
  }

  private documentsOf(id: string): OpenDocument[] {
    return [...this.openDocuments.values()].filter((open) => open.spaceIds.has(id))
  }

  /** Drop the URI → session links to sessions that no longer exist. */
  private pruneSessionsByUri(): void {
    for (const [uri, keys] of [...this.sessionsByUri]) {
      const live = keys.filter((key) => this.sessions.has(key))
      if (live.length > 0) this.sessionsByUri.set(uri, live)
      else this.sessionsByUri.delete(uri)
    }
  }

  /**
   * Replay documents through the current registry. `ensureReady` is what spawns
   * a freshly created session. Without it the config would sit inert and the
   * reattached server never start.
   */
  private reattach(documents: readonly OpenDocument[], action: string): void {
    for (const { document, projectRoot } of documents) {
      const sessions = this.acquireSessions(document.filePath, document.languageId, projectRoot)
      if (sessions.length === 0) continue
      this.rememberSessions(document.uri, sessions)
      for (const session of sessions) {
        session.syncDocument(document)
        void session.ensureReady().catch((err: unknown) => {
          console.warn(`[lsp] ${session.config.id} failed to ${action}:`, err)
        })
      }
    }
  }

  /** Record a document the renderer sent, under the visible space. */
  private track(document: LspTextDocument): OpenDocument {
    let open = this.openDocuments.get(document.uri)
    if (open) open.document = document
    else {
      open = { document, spaceIds: new Set(), projectRoot: this.resolveProjectRoot() }
      this.openDocuments.set(document.uri, open)
    }
    if (this.visibleSpaceId !== null) open.spaceIds.add(this.visibleSpaceId)
    return open
  }

  onDiagnostics(listener: (payload: LspDiagnosticsPayload) => void): () => void {
    this.on('diagnostics', listener)
    return () => this.off('diagnostics', listener)
  }

  onStatus(listener: (status: LspServerStatus) => void): () => void {
    this.on('status', listener)
    return () => this.off('status', listener)
  }

  /** Current state of every session and every known gap — the reload seed. */
  statuses(): LspServerStatus[] {
    return [
      ...this.announced.values(),
      ...[...this.sessions.values()].map((session) => session.status)
    ]
  }

  /**
   * The live sessions serving a file. Never creates. For diagnostics and tests —
   * production callers go through `request`/`notify`, which handle the "no
   * server for this language" case for them.
   */
  sessionsFor(filePath: string, languageId: string): LanguageServerSession[] {
    return this.lookupSessions(filePath, languageId)
  }

  /** The preferred live session for a file, if one exists. */
  sessionFor(filePath: string, languageId: string): LanguageServerSession | null {
    return this.lookupSessions(filePath, languageId)[0] ?? null
  }

  // ── Notifications ─────────────────────────────────────────────────────────

  /**
   * Document lifecycle. Fire-and-forget by contract: the renderer sends these
   * on the typing path and never waits, so a language with no configured server
   * costs one map lookup and a status event.
   */
  notify(notification: LspNotification): void {
    if (notification.kind === 'didClose') {
      const projectRoot = this.openDocuments.get(notification.uri)?.projectRoot
      this.openDocuments.delete(notification.uri)
      const keys = this.sessionsByUri.get(notification.uri)
      this.sessionsByUri.delete(notification.uri)
      const sessions = keys
        ? keys
            .map((key) => this.sessions.get(key))
            .filter((session): session is LanguageServerSession => session !== undefined)
        : this.lookupSessions(notification.filePath, notification.languageId, projectRoot)
      for (const session of sessions) session.closeDocument(notification.uri)
      return
    }

    const document = notification.document
    // Kept whether or not a server serves it now: a disabled server re-enabled
    // later replays `didOpen` from here (`setDisabledServerIds`).
    const { projectRoot } = this.track(document)
    const sessions = this.acquireSessions(document.filePath, document.languageId, projectRoot)
    if (sessions.length === 0) return

    this.rememberSessions(document.uri, sessions)

    for (const session of sessions) {
      // Recorded now, before the server is necessarily up: a `didOpen` that
      // races the spawn is replayed by the post-initialize resync rather than
      // lost.
      if (notification.kind === 'didSave') session.saveDocument(document)
      else session.syncDocument(document)

      void session.ensureReady().then(
        () => {
          // The resync replays `didOpen` for everything tracked, but not a
          // *save* that arrived while the server was still initializing — so
          // that one notification is re-issued here, and only if the file is
          // still open. Re-syncing unconditionally would resurrect a document
          // whose tab closed during startup, pinning the session open forever.
          if (notification.kind === 'didSave' && session.tracks(document.uri)) {
            session.saveDocument(document)
          }
        },
        (err: unknown) => {
          // A tcp peer that is simply offline reports `waiting`, not a fault, and
          // rejects `ensureReady` on every keystroke — logging it would be the
          // flood the socket path is built to avoid.
          if (session.status.state !== 'waiting') {
            console.warn(`[lsp] ${session.config.id} failed to start:`, err)
          }
        }
      )
    }
  }

  // ── Requests ──────────────────────────────────────────────────────────────

  /**
   * Answer one editor question. Never rejects — an unconfigured language, a
   * dead server and a timeout are all `{ ok: false, error }`, because every one
   * of them means the same thing at the call site: carry on without LSP.
   *
   * With two servers on the document, one failing is *not* a failure: Volar
   * timing out on a `.vue` still leaves tsserver's types, which is a better
   * editor than none. Only an empty set of answers is an error.
   */
  async request<K extends LspRequestKind>(
    envelope: Extract<LspRequestEnvelope, { kind: K }>
  ): Promise<LspResult<LspRequestResult<K>>> {
    const document = envelope.params.document
    const sessions = this.acquireSessions(
      document.filePath,
      document.languageId,
      this.openDocuments.get(document.uri)?.projectRoot
    )
    if (sessions.length === 0) {
      return { ok: false, error: `No language server configured for ${document.languageId}` }
    }

    this.rememberSessions(document.uri, sessions)

    const settled: Answer[] = await Promise.all(
      sessions.map(async (session): Promise<Answer> => {
        try {
          await session.ensureReady()
          session.syncDocument(document)
          return { ok: true, value: await this.dispatch(session, envelope) }
        } catch (err) {
          // surfaced: returned as ok:false and merged into the request's answer
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      })
    )

    const answers = settled.filter((answer) => answer.ok).map((answer) => answer.value)
    if (answers.length === 0) {
      const failure = settled.find((answer) => !answer.ok)
      return {
        ok: false,
        error: failure && !failure.ok ? failure.error : 'No language server answered'
      }
    }

    return { ok: true, result: mergeAnswers(envelope.kind, answers) as LspRequestResult<K> }
  }

  private async dispatch(
    session: LanguageServerSession,
    envelope: LspRequestEnvelope
  ): Promise<unknown> {
    const { document } = envelope.params
    const textDocument = { uri: document.uri }
    const capabilities = session.status.capabilities

    switch (envelope.kind) {
      case 'completion': {
        if (capabilities && !capabilities.completion) return { isIncomplete: false, items: [] }
        const result = await session.request('textDocument/completion', {
          textDocument,
          position: envelope.params.position,
          context: envelope.params.context ?? { triggerKind: 1 }
        })
        return normalizeCompletion(result)
      }
      case 'hover': {
        if (capabilities && !capabilities.hover) return null
        const result = await session.request('textDocument/hover', {
          textDocument,
          position: envelope.params.position
        })
        return (result ?? null) as LspHover | null
      }
      case 'definition': {
        if (capabilities && !capabilities.definition) return []
        const result = await session.request('textDocument/definition', {
          textDocument,
          position: envelope.params.position
        })
        return normalizeLocations(result)
      }
      case 'references': {
        if (capabilities && !capabilities.references) return []
        const result = await session.request('textDocument/references', {
          textDocument,
          position: envelope.params.position,
          context: { includeDeclaration: true }
        })
        return normalizeLocations(result)
      }
      case 'documentSymbols': {
        if (capabilities && !capabilities.documentSymbols) return []
        const result = await session.request('textDocument/documentSymbol', { textDocument })
        return Array.isArray(result) ? (result as LspSymbolInformation[]) : []
      }
    }
  }

  // ── Hybrid mode ───────────────────────────────────────────────────────────

  private handleSessionNotification(
    session: LanguageServerSession,
    method: string,
    params: unknown
  ): void {
    if (method !== 'tsserver/request') return
    void this.forwardTsserverRequest(session, params)
  }

  /**
   * Route one of Volar's tsserver queries to the TypeScript session on the same
   * root and hand the answer back.
   *
   * The wire shape is `vscode-jsonrpc`'s, not ours to choose: a single
   * positional parameter arrives wrapped, so the payload is `params[0]` and the
   * reply has to be wrapped the same way.
   */
  private async forwardTsserverRequest(
    session: LanguageServerSession,
    params: unknown
  ): Promise<void> {
    const payload = Array.isArray(params) ? params[0] : null
    if (!Array.isArray(payload) || payload.length < 2) return
    const [id, command, args] = payload as [number, string, unknown]

    let body: unknown = null
    const typescript = this.sessions.get(sessionKey(TYPESCRIPT_SERVER_ID, session.root))

    if (typescript) {
      try {
        await typescript.ensureReady()
        const response = await typescript.request(
          'workspace/executeCommand',
          { command: TSSERVER_REQUEST_COMMAND, arguments: [command, args] },
          TSSERVER_FORWARD_TIMEOUT_MS
        )
        body = isRecord(response) ? (response.body ?? null) : null
      } catch (err) {
        console.warn(
          `[lsp] tsserver ${command} for ${session.config.id} failed:`,
          err instanceof Error ? err.message : err
        )
      }
    }

    session.sendNotification('tsserver/response', [[id, body]])
  }

  // ── Sessions ──────────────────────────────────────────────────────────────

  private rememberSessions(uri: string, sessions: readonly LanguageServerSession[]): void {
    this.sessionsByUri.set(
      uri,
      sessions.map((session) => sessionKey(session.config.id, session.root))
    )
  }

  /**
   * The sessions for this file that already exist. Does not create. `projectRoot`
   * is the root-marker fallback, the visible space's project unless the file's
   * own was recorded at open.
   */
  private lookupSessions(
    filePath: string,
    languageId: string,
    projectRoot: string | null = this.resolveProjectRoot()
  ): LanguageServerSession[] {
    const found: LanguageServerSession[] = []

    for (const config of configsForLanguage(languageId, this.registry)) {
      if (config.unavailableReason) continue
      const root = resolveWorkspaceRoot(filePath, config, projectRoot)
      if (config.appliesToRoot && !config.appliesToRoot(root)) continue
      const session = this.sessions.get(sessionKey(config.id, root))
      if (session) found.push(session)
    }

    return found
  }

  /**
   * The sessions for this file, created as needed, in registry preference order.
   *
   * Returns empty — having announced why, once — when no config claims the
   * language or every config that does is missing its binary.
   */
  private acquireSessions(
    filePath: string,
    languageId: string,
    projectRoot: string | null = this.resolveProjectRoot()
  ): LanguageServerSession[] {
    const applicable: { config: LanguageServerConfig; root: string }[] = []
    for (const config of configsForLanguage(languageId, this.registry)) {
      const root = resolveWorkspaceRoot(filePath, config, projectRoot)
      if (config.appliesToRoot && !config.appliesToRoot(root)) continue
      applicable.push({ config, root })
    }

    if (applicable.length === 0) {
      this.announce(`none ${languageId}`, {
        serverId: 'none',
        root: projectRoot ?? '',
        languageIds: [languageId],
        state: 'unavailable',
        restarts: 0
      })
      return []
    }

    const sessions: LanguageServerSession[] = []

    for (const { config, root } of applicable) {
      // A missing binary is `failed` rather than `unavailable`: the difference
      // the editor draws is "nothing serves this language" versus "something
      // should, and here is what to install". Optional companion servers stay
      // quiet so they never mask a healthy primary server.
      if (config.unavailableReason) {
        if (!config.optional) {
          this.announce(sessionKey(config.id, root), {
            serverId: config.id,
            root,
            languageIds: [...config.languageIds],
            state: 'failed',
            message: config.unavailableReason,
            restarts: 0
          })
        }
        continue
      }

      sessions.push(this.sessionAt(config, root))
    }

    return sessions
  }

  private sessionAt(config: LanguageServerConfig, root: string): LanguageServerSession {
    const key = sessionKey(config.id, root)

    let session = this.sessions.get(key)
    if (!session) {
      session = new LanguageServerSession(config, root, {
        onDiagnostics: (payload) => this.emit('diagnostics', payload),
        onStatus: (status) => {
          // An idle session disposes itself; drop it so the next document gets a
          // fresh one rather than a permanently stopped handle.
          if (status.state === 'stopped' && this.sessions.get(key) === session) {
            this.sessions.delete(key)
          }
          this.emit('status', status)
        },
        onNotification: (method, params) => {
          const current = this.sessions.get(key)
          if (current) this.handleSessionNotification(current, method, params)
        }
      })
      this.sessions.set(key, session)
    }
    return session
  }

  private announce(key: string, status: LspServerStatus): void {
    if (this.announced.has(key)) return
    this.announced.set(key, status)
    this.emit('status', status)
  }

  /** Stop every server. App quit. */
  shutdownAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
    this.sessionsByUri.clear()
    this.openDocuments.clear()
    for (const timer of this.graceTimers.values()) clearTimeout(timer)
    this.graceTimers.clear()
    this.releasedSpaces.clear()
    // Roots are about to change; what was missing where is no longer a claim
    // worth keeping, and the next document re-announces whatever still holds.
    this.announced.clear()
  }
}

export const languageServerManager = new LanguageServerManager()
