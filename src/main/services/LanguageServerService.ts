// =============================================================================
// LanguageServerManager — real language servers, supervised
// =============================================================================
// Generalises the rust-analyzer bridge (`RustLanguageService`) into something
// language-agnostic: one **session** per (server config × workspace root), each
// owning a child process, its JSON-RPC conversation and the set of documents
// the renderer has open against it.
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
// The framing, the backoff curve and the root resolution live in `lsp/` as pure
// modules so they can be tested without a process; this file is the part that
// owns the process.
//
// Settings are deliberately absent: the renderer's `editor.lsp.*` toggles gate
// whether a document is ever opened, so main needs no view of them.
// =============================================================================

import { EventEmitter } from 'events'
import path from 'path'
import { pathToFileURL } from 'url'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import type {
  LspCompletionList,
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspHover,
  LspLocation,
  LspNotification,
  LspRequestEnvelope,
  LspRequestKind,
  LspRequestResult,
  LspResult,
  LspServerCapabilities,
  LspServerState,
  LspServerStatus,
  LspSymbolInformation,
  LspTextDocument
} from '@shared/lsp'
import {
  encodeMessage,
  isNotification,
  isResponse,
  isServerRequest,
  MessageStream,
  restartDelay,
  type JsonRpcId,
  type JsonRpcMessage
} from './lsp/jsonRpc'
import {
  configForLanguage,
  resolveWorkspaceRoot,
  sessionKey,
  LANGUAGE_SERVERS,
  type LanguageServerConfig
} from './lsp/serverRegistry'
import { getCurrentProjectPath } from './projectState'

/** Give up restarting after this many consecutive crashes. */
const MAX_RESTARTS = 5
/** Stop a session that has had no open document for this long. */
const IDLE_SHUTDOWN_MS = 5 * 60_000
const DEFAULT_INITIALIZE_TIMEOUT_MS = 30_000
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** `true` and `{ … }` both mean "supported"; `false`/absent mean it is not. */
function supports(provider: unknown): boolean {
  return provider === true || isRecord(provider)
}

function readCapabilities(result: unknown): LspServerCapabilities {
  const caps = isRecord(result) && isRecord(result.capabilities) ? result.capabilities : {}
  const completion = isRecord(caps.completionProvider) ? caps.completionProvider : null

  return {
    completion: supports(caps.completionProvider),
    completionTriggerCharacters: Array.isArray(completion?.triggerCharacters)
      ? (completion.triggerCharacters as unknown[]).filter(
          (char): char is string => typeof char === 'string'
        )
      : [],
    hover: supports(caps.hoverProvider),
    definition: supports(caps.definitionProvider),
    references: supports(caps.referencesProvider),
    documentSymbols: supports(caps.documentSymbolProvider)
  }
}

// ---------------------------------------------------------------------------
// Result normalisation
// ---------------------------------------------------------------------------
//
// Servers are allowed to answer the same question in several shapes, and the
// renderer should only ever see one. Ported from `RustLanguageService`, where
// they were already engine-neutral.

function normalizeCompletion(result: unknown): LspCompletionList {
  if (Array.isArray(result)) {
    return { isIncomplete: false, items: result as LspCompletionList['items'] }
  }
  if (isRecord(result) && Array.isArray(result.items)) {
    return {
      isIncomplete: typeof result.isIncomplete === 'boolean' ? result.isIncomplete : false,
      items: result.items as LspCompletionList['items']
    }
  }
  return { isIncomplete: false, items: [] }
}

/**
 * `Location`, `LocationLink` and `null` all come back from `textDocument/
 * definition`. A `LocationLink` prefers `targetSelectionRange` — the symbol
 * itself — over `targetRange`, which spans the whole declaration body.
 */
function normalizeLocation(value: unknown): LspLocation | null {
  if (!isRecord(value)) return null

  if (typeof value.uri === 'string' && isRecord(value.range)) {
    return { uri: value.uri, range: value.range as unknown as LspLocation['range'] }
  }

  if (typeof value.targetUri === 'string') {
    const range = value.targetSelectionRange ?? value.targetRange
    if (isRecord(range)) {
      return { uri: value.targetUri, range: range as unknown as LspLocation['range'] }
    }
  }

  return null
}

function normalizeLocations(result: unknown): LspLocation[] {
  const raw = Array.isArray(result) ? result : result ? [result] : []
  return raw.map(normalizeLocation).filter((loc): loc is LspLocation => loc !== null)
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export interface SessionCallbacks {
  onDiagnostics: (payload: LspDiagnosticsPayload) => void
  onStatus: (status: LspServerStatus) => void
}

/**
 * One language server process, for one workspace root.
 *
 * Everything is funnelled through `ensureReady()`, which is idempotent and
 * returns the same in-flight promise to concurrent callers — so ten documents
 * opening at once produce one spawn, not ten.
 */
export class LanguageServerSession {
  private proc: ChildProcessWithoutNullStreams | null = null
  private stream: MessageStream | null = null
  private nextRequestId = 0
  private readonly pending = new Map<JsonRpcId, PendingRequest>()

  /** What the *renderer* has open — the source of truth for a resync. */
  private readonly documents = new Map<string, LspTextDocument>()
  /** What the *server* has been told about, which a crash empties. */
  private readonly serverOpen = new Set<string>()

  private state: LspServerState = 'stopped'
  private message: string | undefined
  private capabilities: LspServerCapabilities | undefined
  private restarts = 0
  private starting: Promise<void> | null = null
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    readonly config: LanguageServerConfig,
    readonly root: string,
    private readonly callbacks: SessionCallbacks
  ) {}

  get status(): LspServerStatus {
    return {
      serverId: this.config.id,
      root: this.root,
      languageIds: [...this.config.languageIds],
      state: this.state,
      message: this.message,
      restarts: this.restarts,
      capabilities: this.capabilities
    }
  }

  get openDocumentCount(): number {
    return this.documents.size
  }

  /** True while the renderer still has this document open. */
  tracks(uri: string): boolean {
    return this.documents.has(uri)
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Ensure a running, initialized server. Rejects when the process cannot be
   * started or `initialize` fails — callers surface that as `{ ok: false }`.
   */
  ensureReady(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error(`${this.config.id} session is disposed`))
    if (this.state === 'running' && this.proc) return Promise.resolve()
    if (this.starting) return this.starting

    this.starting = this.start().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async start(): Promise<void> {
    this.setState('starting')

    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(this.config.command, this.config.args, {
        cwd: this.root,
        stdio: 'pipe',
        env: this.config.env ? { ...process.env, ...this.config.env } : process.env
      })
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.fail(`Could not start ${this.config.command}: ${reason}`)
      throw new Error(reason)
    }

    this.proc = proc
    this.stream = new MessageStream({
      onError: (err, body) =>
        console.warn(`[lsp:${this.config.id}] malformed message:`, err.message, body.slice(0, 200))
    })

    proc.stdout.on('data', (chunk: Buffer) => {
      // A late chunk from a process we already replaced must not be decoded
      // into the current session's conversation.
      if (this.proc !== proc || !this.stream) return
      for (const message of this.stream.append(chunk)) this.handleMessage(message)
    })

    proc.stderr.setEncoding('utf-8')
    proc.stderr.on('data', (chunk: string) => {
      if (chunk.trim()) console.warn(`[lsp:${this.config.id}]`, chunk.trim())
    })

    proc.stdin.on('error', (err) => {
      if (this.proc === proc) this.handleExit(err.message)
    })
    proc.on('error', (err) => {
      // Spawn-time failure (ENOENT for a server that is not installed) arrives
      // here rather than as a throw, and is not worth retrying five times.
      if (this.proc !== proc) return
      this.proc = null
      this.fail(`${this.config.command}: ${err.message}`)
      this.rejectPending(err)
    })
    proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return
      this.handleExit(
        `exited${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}`
      )
    })

    const rootUri = pathToFileURL(this.root).toString()
    const result = await this.request(
      'initialize',
      {
        processId: process.pid,
        rootUri,
        rootPath: this.root,
        workspaceFolders: [{ uri: rootUri, name: path.basename(this.root) }],
        capabilities: CLIENT_CAPABILITIES,
        initializationOptions: this.config.initializationOptions
      },
      this.config.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS
    )

    if (this.proc !== proc) throw new Error(`${this.config.id} was replaced while initializing`)

    this.capabilities = readCapabilities(result)
    this.notify('initialized', {})
    this.restarts = 0
    this.setState('running')

    // A restart arrives here with documents already tracked; a cold start with
    // none. Either way the server is told about everything the renderer holds.
    this.resyncDocuments()
  }

  /**
   * A process died. Distinguishes "we killed it" (disposed / replaced) from a
   * crash, and only the latter schedules a restart.
   */
  private handleExit(reason: string): void {
    this.proc = null
    this.stream = null
    this.serverOpen.clear()
    this.capabilities = undefined
    this.rejectPending(new Error(`${this.config.id} ${reason}`))

    if (this.disposed) {
      this.setState('stopped')
      return
    }

    // Nothing open means nobody is waiting on it — stay down until a document
    // asks for it again, and start from a clean restart budget when it does.
    if (this.documents.size === 0) {
      this.restarts = 0
      this.setState('stopped', reason)
      return
    }

    if (this.restarts >= MAX_RESTARTS) {
      this.fail(`${reason}; gave up after ${MAX_RESTARTS} restarts`)
      return
    }

    this.restarts += 1
    const delay = restartDelay(this.restarts)
    const wait = delay < 1000 ? `${delay}ms` : `${Math.round(delay / 1000)}s`
    this.setState('restarting', `${reason}; restarting in ${wait}`)

    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (this.disposed || this.documents.size === 0) return
      void this.ensureReady().catch((err) => {
        console.warn(`[lsp:${this.config.id}] restart failed:`, err)
      })
    }, delay)
    // The app should not be held open by a server we are waiting to respawn.
    this.restartTimer.unref?.()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true

    if (this.restartTimer) clearTimeout(this.restartTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.restartTimer = null
    this.idleTimer = null

    const proc = this.proc
    this.proc = null
    this.stream = null
    this.documents.clear()
    this.serverOpen.clear()
    this.rejectPending(new Error(`${this.config.id} stopped`))
    this.setState('stopped')

    if (!proc || proc.killed) return
    // Ask politely, then insist. Closing stdin is the signal every LSP server
    // treats as "we are done"; a server mid-index ignores SIGTERM for a while
    // and would otherwise outlive the app.
    try {
      proc.stdin.end()
    } catch {
      // Pipe is already gone; the kill below is what matters.
    }
    try {
      proc.kill()
    } catch {
      // Already exited.
    }
    const force = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL')
    }, 2000)
    force.unref?.()
  }

  // ── Documents ─────────────────────────────────────────────────────────────

  /**
   * Bring the server's view of `document` up to date, opening it if this is the
   * first it has heard of it. A no-op when the stored version already matches,
   * which is what keeps a request that follows a debounced `didChange` from
   * re-sending the same text.
   */
  syncDocument(document: LspTextDocument): void {
    const known = this.documents.get(document.uri)
    this.documents.set(document.uri, document)
    this.clearIdleTimer()

    if (!this.proc || this.state !== 'running') return

    if (!this.serverOpen.has(document.uri)) {
      this.notify('textDocument/didOpen', {
        textDocument: {
          uri: document.uri,
          languageId: document.languageId,
          version: document.version,
          text: document.text
        }
      })
      this.serverOpen.add(document.uri)
      return
    }

    if (known && known.version === document.version && known.text === document.text) return

    // Full-document sync. Incremental deltas would be cheaper on the wire, but
    // the renderer sends whole snapshots precisely so a crash resync has
    // something to replay — and every server advertises full sync support.
    this.notify('textDocument/didChange', {
      textDocument: { uri: document.uri, version: document.version },
      contentChanges: [{ text: document.text }]
    })
  }

  saveDocument(document: LspTextDocument): void {
    this.syncDocument(document)
    if (!this.proc || this.state !== 'running') return
    this.notify('textDocument/didSave', {
      textDocument: { uri: document.uri },
      text: document.text
    })
  }

  closeDocument(uri: string): void {
    this.documents.delete(uri)

    if (this.proc && this.state === 'running' && this.serverOpen.has(uri)) {
      this.notify('textDocument/didClose', { textDocument: { uri } })
    }
    this.serverOpen.delete(uri)

    // The server will not publish an empty set for a file it no longer tracks,
    // so the client's lint marks would otherwise outlive the tab.
    this.callbacks.onDiagnostics({ uri, diagnostics: [] })

    if (this.documents.size === 0) this.armIdleTimer()
  }

  private resyncDocuments(): void {
    for (const document of this.documents.values()) {
      this.serverOpen.delete(document.uri)
      this.syncDocument(document)
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer()
    if (this.disposed || !this.proc) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.documents.size === 0) this.dispose()
    }, IDLE_SHUTDOWN_MS)
    this.idleTimer.unref?.()
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  // ── JSON-RPC ──────────────────────────────────────────────────────────────

  request(method: string, params: unknown, timeout = DEFAULT_REQUEST_TIMEOUT_MS): Promise<unknown> {
    const proc = this.proc
    if (!proc) return Promise.reject(new Error(`${this.config.id} is not running`))

    const id = ++this.nextRequestId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out after ${timeout}ms`))
      }, timeout)
      timer.unref?.()
      this.pending.set(id, { resolve, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  private notify(method: string, params: unknown): void {
    if (!this.proc) return
    this.write({ jsonrpc: '2.0', method, params })
  }

  private respond(id: JsonRpcId, result: unknown): void {
    if (!this.proc) return
    this.write({ jsonrpc: '2.0', id, result })
  }

  private write(message: JsonRpcMessage): void {
    const proc = this.proc
    if (!proc) return
    try {
      proc.stdin.write(encodeMessage(message))
    } catch (err) {
      this.rejectPending(err instanceof Error ? err : new Error(String(err)))
    }
  }

  private rejectPending(err: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(err)
    }
    this.pending.clear()
  }

  private handleMessage(message: JsonRpcMessage): void {
    if (isServerRequest(message)) {
      this.handleServerRequest(message.id, message.method)
      return
    }

    if (isResponse(message)) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(new Error(message.error.message ?? `${this.config.id} request failed`))
      } else {
        pending.resolve(message.result)
      }
      return
    }

    if (!isNotification(message)) return

    if (message.method === 'textDocument/publishDiagnostics' && isRecord(message.params)) {
      const uri = typeof message.params.uri === 'string' ? message.params.uri : null
      if (!uri) return
      this.callbacks.onDiagnostics({
        uri,
        diagnostics: Array.isArray(message.params.diagnostics)
          ? (message.params.diagnostics as LspDiagnostic[])
          : [],
        version: typeof message.params.version === 'number' ? message.params.version : undefined
      })
      return
    }

    if (message.method === 'window/logMessage' || message.method === 'window/showMessage') {
      const text = isRecord(message.params) ? message.params.message : undefined
      if (typeof text === 'string' && text.trim()) {
        console.debug(`[lsp:${this.config.id}]`, text.trim())
      }
    }
  }

  /**
   * Servers block on these. Answering minimally — empty configuration, our one
   * workspace folder, "no" to edits — is enough to keep them moving, and is
   * what the rust-analyzer bridge already did. An unanswered request stalls
   * initialization entirely, so the default case still replies.
   */
  private handleServerRequest(id: JsonRpcId, method: string): void {
    switch (method) {
      case 'workspace/configuration':
        this.respond(id, [])
        break
      case 'workspace/workspaceFolders':
        this.respond(id, [
          { uri: pathToFileURL(this.root).toString(), name: path.basename(this.root) }
        ])
        break
      case 'workspace/applyEdit':
        this.respond(id, { applied: false })
        break
      default:
        this.respond(id, null)
        break
    }
  }

  // ── Status ────────────────────────────────────────────────────────────────

  private setState(state: LspServerState, message?: string): void {
    this.state = state
    this.message = message
    this.callbacks.onStatus(this.status)
  }

  private fail(message: string): void {
    this.capabilities = undefined
    this.setState('failed', message)
  }
}

/**
 * What we tell every server we can do.
 *
 * Ported wholesale from the rust-analyzer bridge — nothing in it was
 * Rust-specific. Claiming only what the client genuinely renders matters:
 * `snippetSupport` is honest because the completion source expands `${1:…}`
 * placeholders, and `hierarchicalDocumentSymbolSupport` is honest because the
 * symbol picker walks `children`.
 */
const CLIENT_CAPABILITIES = {
  general: {
    // UTF-16 is what JS strings and CodeMirror documents already count in, so
    // a position converts to an offset without re-encoding the line.
    positionEncodings: ['utf-16']
  },
  textDocument: {
    synchronization: {
      dynamicRegistration: false,
      didSave: true
    },
    completion: {
      dynamicRegistration: false,
      contextSupport: true,
      completionItem: {
        snippetSupport: true,
        commitCharactersSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        deprecatedSupport: true,
        preselectSupport: true,
        labelDetailsSupport: true,
        insertReplaceSupport: true,
        resolveSupport: {
          properties: ['documentation', 'detail', 'additionalTextEdits']
        }
      }
    },
    hover: {
      dynamicRegistration: false,
      contentFormat: ['markdown', 'plaintext']
    },
    definition: { dynamicRegistration: false, linkSupport: true },
    references: { dynamicRegistration: false },
    documentSymbol: {
      dynamicRegistration: false,
      hierarchicalDocumentSymbolSupport: true
    },
    publishDiagnostics: {
      relatedInformation: true,
      versionSupport: true,
      codeDescriptionSupport: true,
      dataSupport: true
    }
  },
  workspace: {
    applyEdit: true,
    configuration: true,
    workspaceFolders: true,
    didChangeConfiguration: { dynamicRegistration: false }
  }
} as const

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

export interface LanguageServerManagerOptions {
  /** Server configs to serve from. Defaults to the shared registry. */
  registry?: readonly LanguageServerConfig[]
  /** Project root used when no root marker matches. Defaults to app state. */
  resolveProjectRoot?: () => string | null
}

export class LanguageServerManager extends EventEmitter {
  private readonly sessions = new Map<string, LanguageServerSession>()
  private readonly registry: readonly LanguageServerConfig[]
  private readonly resolveProjectRoot: () => string | null
  /**
   * Where a URI's session was found when it was opened. `didClose` carries a
   * path so this is only a fast path, but a file deleted from disk between open
   * and close would otherwise re-resolve to a different root and leak the entry.
   */
  private readonly sessionByUri = new Map<string, string>()

  constructor(options: LanguageServerManagerOptions = {}) {
    super()
    this.registry = options.registry ?? LANGUAGE_SERVERS
    this.resolveProjectRoot = options.resolveProjectRoot ?? getCurrentProjectPath
  }

  onDiagnostics(listener: (payload: LspDiagnosticsPayload) => void): () => void {
    this.on('diagnostics', listener)
    return () => this.off('diagnostics', listener)
  }

  onStatus(listener: (status: LspServerStatus) => void): () => void {
    this.on('status', listener)
    return () => this.off('status', listener)
  }

  /** Current state of every live session — the seed for a renderer that reloads. */
  statuses(): LspServerStatus[] {
    return [...this.sessions.values()].map((session) => session.status)
  }

  /**
   * The live session serving a file, if one exists. Never creates. For
   * diagnostics and tests — production callers go through `request`/`notify`,
   * which handle the "no server for this language" case for them.
   */
  sessionFor(filePath: string, languageId: string): LanguageServerSession | null {
    return this.lookupSession(filePath, languageId)
  }

  // ── Notifications ─────────────────────────────────────────────────────────

  /**
   * Document lifecycle. Fire-and-forget by contract: the renderer sends these
   * on the typing path and never waits, so a language with no configured server
   * costs one map lookup and a status event.
   */
  notify(notification: LspNotification): void {
    if (notification.kind === 'didClose') {
      const key = this.sessionByUri.get(notification.uri)
      this.sessionByUri.delete(notification.uri)
      const session = key
        ? this.sessions.get(key)
        : this.lookupSession(notification.filePath, notification.languageId)
      session?.closeDocument(notification.uri)
      return
    }

    const document = notification.document
    const session = this.acquireSession(document.filePath, document.languageId)
    if (!session) return

    this.sessionByUri.set(document.uri, sessionKey(session.config.id, session.root))

    // Recorded now, before the server is necessarily up: a `didOpen` that races
    // the spawn is replayed by the post-initialize resync rather than lost.
    if (notification.kind === 'didSave') session.saveDocument(document)
    else session.syncDocument(document)

    void session.ensureReady().then(
      () => {
        // The resync replays `didOpen` for everything tracked, but not a *save*
        // that arrived while the server was still initializing — so that one
        // notification is re-issued here, and only if the file is still open.
        // Re-syncing unconditionally would resurrect a document whose tab
        // closed during startup, leaving the session pinned open forever.
        if (notification.kind === 'didSave' && session.tracks(document.uri)) {
          session.saveDocument(document)
        }
      },
      (err: unknown) => {
        console.warn(`[lsp] ${session.config.id} failed to start:`, err)
      }
    )
  }

  // ── Requests ──────────────────────────────────────────────────────────────

  /**
   * Answer one editor question. Never rejects — an unconfigured language, a
   * dead server and a timeout are all `{ ok: false, error }`, because every one
   * of them means the same thing at the call site: carry on without LSP.
   */
  async request<K extends LspRequestKind>(
    envelope: Extract<LspRequestEnvelope, { kind: K }>
  ): Promise<LspResult<LspRequestResult<K>>> {
    const document = envelope.params.document
    const session = this.acquireSession(document.filePath, document.languageId)
    if (!session) {
      return { ok: false, error: `No language server configured for ${document.languageId}` }
    }

    try {
      await session.ensureReady()
      session.syncDocument(document)
      this.sessionByUri.set(document.uri, sessionKey(session.config.id, session.root))
      const result = await this.dispatch(session, envelope)
      return { ok: true, result: result as LspRequestResult<K> }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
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

  // ── Sessions ──────────────────────────────────────────────────────────────

  /** The session for this file, if one already exists. Does not create. */
  private lookupSession(filePath: string, languageId: string): LanguageServerSession | null {
    const config = configForLanguage(languageId, this.registry)
    if (!config) return null
    const root = resolveWorkspaceRoot(filePath, config, this.resolveProjectRoot())
    return this.sessions.get(sessionKey(config.id, root)) ?? null
  }

  /**
   * The session for this file, created if needed.
   *
   * Returns null — and announces `unavailable` once — when no config claims the
   * language, which is every language until WS15-8 wires the servers up.
   */
  private acquireSession(filePath: string, languageId: string): LanguageServerSession | null {
    const config = configForLanguage(languageId, this.registry)
    if (!config) {
      this.emit('status', {
        serverId: 'none',
        root: this.resolveProjectRoot() ?? '',
        languageIds: [languageId],
        state: 'unavailable',
        restarts: 0
      } satisfies LspServerStatus)
      return null
    }

    const root = resolveWorkspaceRoot(filePath, config, this.resolveProjectRoot())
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
        }
      })
      this.sessions.set(key, session)
    }
    return session
  }

  /** Stop every server. App quit, and project switches. */
  shutdownAll(): void {
    for (const session of this.sessions.values()) session.dispose()
    this.sessions.clear()
    this.sessionByUri.clear()
  }
}

export const languageServerManager = new LanguageServerManager()
