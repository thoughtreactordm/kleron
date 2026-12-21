// LanguageServerManager: routes documents and requests to one supervised session per server
// config and workspace root.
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
import { serializeError } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

/**
 * Long enough that a hop to another space and back doesn't restart tsserver, short enough that a
 * space left behind stops costing its servers (836 MB for the TS and Vue pair on this repo).
 */
const HIDDEN_GRACE_MS = 2 * 60_000

const TSSERVER_REQUEST_COMMAND = 'typescript.tsserverRequest'

/**
 * Forwarding budget. Longer than an editor request because the first one in a cold repository
 * waits on tsserver loading the whole project, and answering late still beats answering `null` —
 * which Volar would remember.
 */
const TSSERVER_FORWARD_TIMEOUT_MS = 30_000

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/**
 * What a config tells a server started at `root`, as one comparable string. The per-root fields
 * are resolved first, because builtins build them as closures that are fresh objects on every
 * recompose.
 */
function configFingerprint(config: LanguageServerConfig, root: string): string {
  return JSON.stringify({
    ...config,
    args: resolveArgs(config, root),
    initializationOptions: resolveInitializationOptions(config, root)
  })
}

interface OpenDocument {
  document: LspTextDocument

  spaceIds: Set<string>

  /**
   * The root-marker fallback, fixed at first open. Root resolution otherwise falls back to the
   * visible space's project, and a hidden space's files would resolve against another project when
   * a rebuild or a show replays them.
   */
  projectRoot: string | null
}

export interface LanguageServerManagerOptions {
  registry?: readonly LanguageServerConfig[]

  resolveProjectRoot?: () => string | null

  disabledServerIds?: readonly string[]

  hiddenGraceMs?: number
}

export class LanguageServerManager extends EventEmitter {
  private readonly sessions = new Map<string, LanguageServerSession>()
  private readonly injectedRegistry: readonly LanguageServerConfig[] | null
  private readonly resolveProjectRoot: () => string | null

  private disabledServerIds: ReadonlySet<string>

  private readonly openDocuments = new Map<string, OpenDocument>()

  private visibleSpaceId: string | null = null
  private readonly releasedSpaces = new Set<string>()
  private readonly graceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly hiddenGraceMs: number

  /**
   * Where a URI's sessions were found when it was opened. `didClose` carries a path so this is
   * only a fast path, but a file deleted from disk between open and close would otherwise
   * re-resolve to a different root and leak the entry.
   */
  private readonly sessionsByUri = new Map<string, string[]>()

  /**
   * States with no session behind them (an unserved language, a missing binary). Held so a
   * reloaded renderer is seeded with them, and keyed so a keystroke doesn't re-announce them.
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
   * Built on first use: the default registry stats the filesystem for servers, and this module is
   * imported long before a window exists. The disabled filter applies per read, so a change takes
   * effect at once.
   */
  private get registry(): readonly LanguageServerConfig[] {
    return filterDisabledServers(this.baseRegistry, [...this.disabledServerIds])
  }

  private get baseRegistry(): readonly LanguageServerConfig[] {
    return this.injectedRegistry ?? defaultLanguageServers()
  }

  capableLanguageIds(): string[] {
    const ids = new Set<string>()
    for (const config of this.baseRegistry) {
      for (const languageId of config.languageIds) ids.add(languageId)
    }
    return [...ids]
  }

  setDisabledServerIds(ids: readonly string[]): void {
    const next = new Set(ids)
    if (sameIds(next, this.disabledServerIds)) return
    this.disabledServerIds = next

    for (const [key, session] of [...this.sessions]) {
      if (next.has(session.config.id)) {
        session.dispose()
        this.sessions.delete(key)
      }
    }
    this.pruneSessionsByUri()

    // A gap announced under the old set (a `none <lang>` for a language whose only server was off)
    // must not outlive it — clear and let the replay below re-announce whatever still holds.
    this.announced.clear()

    this.reattach(this.liveDocuments(), 'reattach')
  }

  /**
   * A recompose that changes nothing for a session leaves it running, which lets a hop between
   * spaces keep tsserver.
   * `rescan` probes `PATH` again: a few hundred ms of synchronous `stat` calls on Windows, so the
   * space switch leaves it off.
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

  private pruneSessionsByUri(): void {
    for (const [uri, keys] of [...this.sessionsByUri]) {
      const live = keys.filter((key) => this.sessions.has(key))
      if (live.length > 0) this.sessionsByUri.set(uri, live)
      else this.sessionsByUri.delete(uri)
    }
  }

  /**
   * Replay documents through the current registry. `ensureReady` is what spawns a freshly created
   * session. Without it the config would sit inert and the reattached server never start.
   */
  private reattach(documents: readonly OpenDocument[], action: string): void {
    for (const { document, projectRoot } of documents) {
      const sessions = this.acquireSessions(document.filePath, document.languageId, projectRoot)
      if (sessions.length === 0) continue
      this.rememberSessions(document.uri, sessions)
      for (const session of sessions) {
        session.syncDocument(document)
        void session.ensureReady().catch((err: unknown) => {
          recordDiagnostic({
            level: 'warn',
            tag: 'lsp:lifecycle',
            msg: 'language server failed to become ready',
            data: { serverId: session.config.id, action, error: serializeError(err) }
          })
        })
      }
    }
  }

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

  statuses(): LspServerStatus[] {
    return [
      ...this.announced.values(),
      ...[...this.sessions.values()].map((session) => session.status)
    ]
  }

  sessionsFor(filePath: string, languageId: string): LanguageServerSession[] {
    return this.lookupSessions(filePath, languageId)
  }

  sessionFor(filePath: string, languageId: string): LanguageServerSession | null {
    return this.lookupSessions(filePath, languageId)[0] ?? null
  }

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

    // Kept whether or not a server serves it now: a disabled server re-enabled later replays
    // `didOpen` from here (`setDisabledServerIds`).
    const { projectRoot } = this.track(document)
    const sessions = this.acquireSessions(document.filePath, document.languageId, projectRoot)
    if (sessions.length === 0) return

    this.rememberSessions(document.uri, sessions)

    for (const session of sessions) {
      // Recorded now, before the server is necessarily up: a `didOpen` that races the spawn is
      // replayed by the post-initialize resync rather than lost.
      if (notification.kind === 'didSave') session.saveDocument(document)
      else session.syncDocument(document)

      void session.ensureReady().then(
        () => {
          // The resync replays `didOpen` but not a save that arrived during startup, so re-issue that
          // here, only if the file is still open. Doing it always would revive a closed document and pin
          // the session open.
          if (notification.kind === 'didSave' && session.tracks(document.uri)) {
            session.saveDocument(document)
          }
        },
        (err: unknown) => {
          // A tcp peer that is simply offline reports `waiting`, not a fault, and rejects `ensureReady` on
          // every keystroke — logging it would be the flood the socket path is built to avoid.
          if (session.status.state !== 'waiting') {
            recordDiagnostic({
              level: 'warn',
              tag: 'lsp:lifecycle',
              msg: 'language server failed to start',
              data: { serverId: session.config.id, error: serializeError(err) }
            })
          }
        }
      )
    }
  }

  /**
   * Never rejects: an unserved language, a dead server and a timeout all mean "carry on without
   * LSP".
   * With two servers, one failing is not a failure: Volar timing out still leaves tsserver's
   * types.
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

  private handleSessionNotification(
    session: LanguageServerSession,
    method: string,
    params: unknown
  ): void {
    if (method !== 'tsserver/request') return
    void this.forwardTsserverRequest(session, params)
  }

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
        recordDiagnostic({
          level: 'warn',
          tag: 'lsp:forward-failed',
          msg: 'tsserver forward failed',
          data: { command, serverId: session.config.id, error: serializeError(err) }
        })
      }
    }

    session.sendNotification('tsserver/response', [[id, body]])
  }

  private rememberSessions(uri: string, sessions: readonly LanguageServerSession[]): void {
    this.sessionsByUri.set(
      uri,
      sessions.map((session) => sessionKey(session.config.id, session.root))
    )
  }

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
      // `failed`, not `unavailable`: something should serve this language, and here is what to
      // install. Optional companion servers stay quiet so they never mask a healthy primary.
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
          // An idle session disposes itself; drop it so the next document gets a fresh one rather than a
          // permanently stopped handle.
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

  shutdownAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
    this.sessionsByUri.clear()
    this.openDocuments.clear()
    for (const timer of this.graceTimers.values()) clearTimeout(timer)
    this.graceTimers.clear()
    this.releasedSpaces.clear()

    this.announced.clear()
  }
}

export const languageServerManager = new LanguageServerManager()
