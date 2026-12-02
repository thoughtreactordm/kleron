// =============================================================================
// LanguageServerSession — one supervised language server
// =============================================================================
// One session per (server config × workspace root): it owns the child process
// (or TCP peer), its JSON-RPC conversation, the documents the renderer has open
// against it, crash restarts on a backoff with a resync of those documents, and
// the idle shutdown. LanguageServerManager routes documents and requests to
// sessions; the framing, backoff curve and root resolution live in `lsp/`.
// =============================================================================

import path from 'path'
import { pathToFileURL } from 'url'
import type {
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspServerCapabilities,
  LspServerState,
  LspServerStatus,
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
  resolveArgs,
  resolveInitializationOptions,
  serverLanguageId,
  type LanguageServerConfig
} from './lsp/serverRegistry'
import {
  createTransport,
  DEFAULT_TCP_HOST,
  type LspTransport,
  type TransportCloseEvent
} from './lsp/transport'
import { isRecord, readCapabilities } from './lsp/lspNormalizers'

/** Give up restarting after this many consecutive crashes. */
const MAX_RESTARTS = 5
/** Stop a session that has had no open document for this long. */
const IDLE_SHUTDOWN_MS = 5 * 60_000
const DEFAULT_INITIALIZE_TIMEOUT_MS = 30_000
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
/**
 * Fixed gap between reconnect attempts for a `tcp` peer. Not the `restartDelay`
 * backoff: a refused socket is a server that is not up yet, not one that keeps
 * dying, so patience is the right answer and there is nothing to give up on.
 */
const TCP_RECONNECT_INTERVAL_MS = 3000

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface SessionCallbacks {
  onDiagnostics: (payload: LspDiagnosticsPayload) => void
  onStatus: (status: LspServerStatus) => void
  /**
   * A notification the session itself has no meaning for. Only Volar sends one
   * (`tsserver/request`), and answering it needs a sibling session — which is
   * the manager's business, not a session's.
   */
  onNotification?: (method: string, params: unknown) => void
}

/**
 * One language server process, for one workspace root.
 *
 * Everything is funnelled through `ensureReady()`, which is idempotent and
 * returns the same in-flight promise to concurrent callers — so ten documents
 * opening at once produce one spawn, not ten.
 */
export class LanguageServerSession {
  private transport: LspTransport | null = null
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
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    readonly config: LanguageServerConfig,
    readonly root: string,
    private readonly callbacks: SessionCallbacks
  ) {}

  /**
   * Whether Kleron owns the server process. A `stdio` server we spawned is ours
   * to identify (`processId`), restart on a crash and kill on disposal; a `tcp`
   * server is a peer we merely connect to, and every one of those is inverted.
   */
  private get ownsServer(): boolean {
    return (this.config.transport?.kind ?? 'stdio') === 'stdio'
  }

  private get reconnectInterval(): number {
    return this.config.reconnectIntervalMs ?? TCP_RECONNECT_INTERVAL_MS
  }

  /** `host:port` for a tcp config, for the `waiting` status message; else the id. */
  private tcpTarget(): string {
    const transport = this.config.transport
    return transport?.kind === 'tcp'
      ? `${transport.host ?? DEFAULT_TCP_HOST}:${transport.port}`
      : this.config.id
  }

  /**
   * What the `waiting` status says we are waiting on.
   *
   * A bare `127.0.0.1:6005` is only meaningful to someone who already knows
   * what listens there. When the config names its peer, the address becomes a
   * parenthetical — "Waiting for the Godot editor (127.0.0.1:6005)" reads as
   * "launch Godot", which is the action the state is asking for.
   */
  private waitingMessage(): string {
    const target = this.tcpTarget()
    const peer = this.config.peerLabel
    return peer ? `Waiting for ${peer} (${target})` : `Waiting for ${target}`
  }

  get status(): LspServerStatus {
    return {
      serverId: this.config.id,
      ...(this.config.displayName && { displayName: this.config.displayName }),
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

  get requestTimeout(): number {
    return this.config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  }

  /**
   * Send a raw notification. The manager uses this to answer `tsserver/request`
   * with `tsserver/response`; nothing else should need it.
   */
  sendNotification(method: string, params: unknown): void {
    this.notify(method, params)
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
    if (this.state === 'running' && this.transport) return Promise.resolve()
    if (this.starting) return this.starting
    // A tcp peer we are already patiently reconnecting to: the scheduled
    // reconnect owns the next attempt, so a keystroke does not kick a fresh
    // connect. "Not ready" is the honest answer, and a quiet one — the manager
    // does not log a `waiting` server's rejection (see its `notify`).
    if (this.state === 'waiting') {
      return Promise.reject(new Error(`${this.config.id} is waiting for ${this.tcpTarget()}`))
    }
    return this.beginStart()
  }

  private beginStart(): Promise<void> {
    if (this.starting) return this.starting
    this.starting = this.start().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async start(): Promise<void> {
    // A tcp peer we are retrying stays `waiting` across attempts rather than
    // flickering `starting` → `waiting` every few seconds; a cold start (and
    // every stdio start) announces `starting` as before.
    if (this.state !== 'waiting') this.setState('starting')

    let transport: LspTransport
    try {
      transport = createTransport({
        transport: this.config.transport,
        command: this.config.command,
        args: resolveArgs(this.config, this.root),
        cwd: this.root,
        env: this.config.env ? { ...process.env, ...this.config.env } : process.env,
        logTag: this.config.id
      })
    } catch (err) {
      // Only a synchronous stdio spawn failure (bad arguments) lands here; a
      // missing binary or a refused socket arrives through `onClose`.
      const reason = err instanceof Error ? err.message : String(err)
      this.fail(`Could not start ${this.config.command}: ${reason}`)
      throw new Error(reason)
    }

    this.transport = transport
    const stream = new MessageStream({
      onError: (err, body) =>
        console.warn(`[lsp:${this.config.id}] malformed message:`, err.message, body.slice(0, 200))
    })
    this.stream = stream

    transport.onData((chunk) => {
      // A late chunk from a transport we already replaced must not be decoded
      // into the current session's conversation.
      if (this.transport !== transport || this.stream !== stream) return
      for (const message of stream.append(chunk)) this.handleMessage(message)
    })
    transport.onClose((event) => {
      if (this.transport !== transport) return
      this.onTransportClose(event)
    })

    const rootUri = pathToFileURL(this.root).toString()
    try {
      const result = await this.request(
        'initialize',
        {
          // The LSP spec defines `processId` as the pid of the process that
          // *started* the server, so a server we merely connected to gets
          // `null`: claiming our pid would invite it to die when Kleron does.
          processId: this.ownsServer ? process.pid : null,
          rootUri,
          rootPath: this.root,
          workspaceFolders: [{ uri: rootUri, name: path.basename(this.root) }],
          capabilities: CLIENT_CAPABILITIES,
          initializationOptions: resolveInitializationOptions(this.config, this.root)
        },
        this.config.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS
      )

      if (this.transport !== transport) {
        throw new Error(`${this.config.id} was replaced while initializing`)
      }

      this.capabilities = readCapabilities(result)
      this.notify('initialized', {})
      this.restarts = 0
      this.setState('running')

      // A restart arrives here with documents already tracked; a cold start with
      // none. Either way the server is told about everything the renderer holds.
      this.resyncDocuments()
    } catch (err) {
      // A tcp peer that accepted the socket but never answered `initialize` (up
      // but wedged) leaves us connected yet useless: `onClose` never fired, so
      // tear the socket down here and let the reconnect own the retry. When the
      // peer instead closed the socket, `onClose` already ran and nulled the
      // transport — this guard skips, avoiding a double reconnect.
      if (!this.ownsServer && this.transport === transport && !this.disposed) {
        transport.close()
        this.transport = null
        this.stream = null
        this.scheduleReconnect(err instanceof Error ? err.message : String(err))
      }
      throw err
    }
  }

  /**
   * The transport went away. Cleans up the shared state either terminal shares,
   * then routes by ownership: a peer we do not own reconnects (its port being
   * closed is normal), a spawn that never came up fails (ENOENT is not worth
   * retrying), and a process that ran and died restarts on a backoff.
   */
  private onTransportClose(event: TransportCloseEvent): void {
    this.transport = null
    this.stream = null
    this.serverOpen.clear()
    this.capabilities = undefined
    this.rejectPending(new Error(`${this.config.id} ${event.reason}`))

    if (this.disposed) {
      this.setState('stopped')
      return
    }

    if (!this.ownsServer) {
      // A tcp peer. Nothing open means nobody is waiting — stop and let the
      // manager reap us; otherwise reconnect patiently, forever.
      if (this.documents.size === 0) this.setState('stopped', event.reason)
      else this.scheduleReconnect(event.reason)
      return
    }

    // stdio spawn failure (ENOENT) — not retryable.
    if (event.failedToStart) {
      this.fail(`${this.config.command}: ${event.reason}`)
      return
    }

    this.scheduleRestart(event.reason)
  }

  /**
   * A process we owned crashed. Restart it on an exponential backoff, giving up
   * after `MAX_RESTARTS` — a server that dies on startup would otherwise respawn
   * in a tight loop for as long as the file stays open.
   */
  private scheduleRestart(reason: string): void {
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
      void this.beginStart().catch((err) => {
        console.warn(`[lsp:${this.config.id}] restart failed:`, err)
      })
    }, delay)
    // The app should not be held open by a server we are waiting to respawn.
    this.restartTimer.unref?.()
  }

  /**
   * A tcp peer is unreachable. Reconnect at a fixed interval with no cap: a
   * closed port is a server that is not up yet, not a fault. The `waiting`
   * status is announced once per outage — re-emitting it every retry, or logging
   * the refusal, would be the flood this state exists to avoid.
   */
  private scheduleReconnect(reason: string): void {
    const message = this.waitingMessage()
    const firstTime = this.state !== 'waiting'
    if (firstTime || this.message !== message) this.setState('waiting', message)
    if (firstTime) {
      // One line per outage, at `debug`, on the transition in — not per retry.
      console.debug(`[lsp:${this.config.id}] ${message} (${reason})`)
    }

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.disposed || this.documents.size === 0) return
      void this.beginStart().catch(() => {
        // A still-refused reconnect loops back through `onTransportClose` and
        // reschedules here. Expected while the peer is offline; silent by design.
      })
    }, this.reconnectInterval)
    this.reconnectTimer.unref?.()
  }

  /** Stop reconnecting and let the manager reap us — the last tcp document closed. */
  private stopWaiting(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.setState('stopped')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true

    if (this.restartTimer) clearTimeout(this.restartTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.restartTimer = null
    this.reconnectTimer = null
    this.idleTimer = null

    const transport = this.transport
    this.transport = null
    this.stream = null
    this.documents.clear()
    this.serverOpen.clear()
    this.rejectPending(new Error(`${this.config.id} stopped`))
    this.setState('stopped')

    // The transport's own teardown: stdio kills the child (SIGTERM→SIGKILL); tcp
    // closes our socket only and leaves the peer — a server we do not own —
    // running for whatever other clients it serves.
    transport?.close()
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

    if (!this.transport || this.state !== 'running') return

    if (!this.serverOpen.has(document.uri)) {
      this.notify('textDocument/didOpen', {
        textDocument: {
          uri: document.uri,
          // Kleron's `tsx` is LSP's `typescriptreact`, and a server that does
          // not recognise the id it is given ignores the document entirely
          // rather than complaining about it.
          languageId: serverLanguageId(this.config, document.languageId),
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
    if (!this.transport || this.state !== 'running') return
    this.notify('textDocument/didSave', {
      textDocument: { uri: document.uri },
      text: document.text
    })
  }

  closeDocument(uri: string): void {
    this.documents.delete(uri)

    if (this.transport && this.state === 'running' && this.serverOpen.has(uri)) {
      this.notify('textDocument/didClose', { textDocument: { uri } })
    }
    this.serverOpen.delete(uri)

    // The server will not publish an empty set for a file it no longer tracks,
    // so the client's lint marks would otherwise outlive the tab.
    this.callbacks.onDiagnostics({ uri, serverId: this.config.id, diagnostics: [] })

    if (this.documents.size > 0) return
    if (this.transport) this.armIdleTimer()
    // A tcp peer we were reconnecting to has nothing left to serve: stop the
    // retry loop rather than reconnect to a server nobody is waiting on. The
    // `stopped` this emits drops the session, so a later document gets a fresh
    // one that connects from scratch.
    else if (this.state === 'waiting') this.stopWaiting()
  }

  private resyncDocuments(): void {
    for (const document of this.documents.values()) {
      this.serverOpen.delete(document.uri)
      this.syncDocument(document)
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer()
    if (this.disposed || !this.transport) return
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

  request(method: string, params: unknown, timeout = this.requestTimeout): Promise<unknown> {
    if (!this.transport) return Promise.reject(new Error(`${this.config.id} is not running`))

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
    if (!this.transport) return
    this.write({ jsonrpc: '2.0', method, params })
  }

  private respond(id: JsonRpcId, result: unknown): void {
    if (!this.transport) return
    this.write({ jsonrpc: '2.0', id, result })
  }

  private write(message: JsonRpcMessage): void {
    const transport = this.transport
    if (!transport) return
    try {
      transport.write(encodeMessage(message))
    } catch (err) {
      // surfaced: every pending request rejects with this error (and per-write, so not logged)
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
        serverId: this.config.id,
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
      return
    }

    this.callbacks.onNotification?.(message.method, message.params)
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

/**
 * Hybrid mode, and why a language may have two servers.
 *
 * `@vue/language-server` 3 has no standalone mode. Its language service resolves
 * a document's project by asking *tsserver* for it — `_vue:projectInfo` and a
 * dozen component-metadata queries — over a pair of custom notifications
 * (`tsserver/request` out, `tsserver/response` back) that the **client** is
 * expected to route. It does not spawn a tsserver of its own, and a request it
 * sends is never answered by anyone else, so a Volar left to itself simply hangs
 * on the first completion.
 *
 * So a `.vue` file is opened against Volar *and* typescript-language-server, the
 * latter carrying `@vue/typescript-plugin` so tsserver can read an SFC at all.
 * Volar answers for the template and the SFC structure, tsserver for the types;
 * `mergeAnswers` puts the two back together. `forwardTsserverRequest` is the
 * routing, and it always replies — a dropped `tsserver/request` is cached as a
 * failure by Volar for the life of the file, so "no answer" has to be spelled
 * `null` rather than silence.
 *
 * This is the same arrangement the VS Code extension and nvim-lspconfig use; it
 * is Volar's supported topology, not a workaround.
 */
