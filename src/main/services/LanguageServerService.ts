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
// The framing, the backoff curve and the root resolution live in `lsp/` as pure
// modules so they can be tested without a process; this file is the part that
// owns the process.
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
import path from 'path'
import { pathToFileURL } from 'url'
import type {
  LspCompletionList,
  LspDiagnostic,
  LspDiagnosticsPayload,
  LspHover,
  LspLocation,
  LspNotification,
  LspRange,
  LspRequestEnvelope,
  LspRequestKind,
  LspReleasedPayload,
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
  configsForLanguage,
  defaultLanguageServers,
  filterDisabledServers,
  rebuildLanguageServers,
  resolveArgs,
  resolveInitializationOptions,
  resolveWorkspaceRoot,
  serverLanguageId,
  sessionKey,
  TYPESCRIPT_SERVER_ID,
  type LanguageServerConfig
} from './lsp/serverRegistry'
import {
  createTransport,
  DEFAULT_TCP_HOST,
  type LspTransport,
  type TransportCloseEvent
} from './lsp/transport'
import { getCurrentProjectPath } from './projectState'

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
/**
 * How long a hidden space keeps its language servers (WS35-14, spec-hub H23).
 * Long enough that a Hub peek or a hop to another space and back doesn't
 * restart tsserver, short enough that a space left behind stops costing its
 * servers (836 MB for the TS and Vue pair on this repo). A constant rather than
 * an `editor.lsp.hiddenGraceSeconds` setting until someone needs to tune it.
 */
const HIDDEN_GRACE_MS = 2 * 60_000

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
// Merging answers from more than one server
// ---------------------------------------------------------------------------
//
// A `.vue` file is open against Volar and typescript-language-server at once
// (see the hybrid-mode note on the manager), so every request has up to two
// answers and the renderer must be handed one. Overlap between the two is real
// — both can see the same symbol through the same virtual code — so identical
// entries are collapsed rather than shown twice.

function dedupeBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of items) {
    const id = key(item)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(item)
  }
  return out
}

const rangeKey = (range: LspRange): string =>
  `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`

function mergeCompletions(results: readonly LspCompletionList[]): LspCompletionList {
  return {
    isIncomplete: results.some((list) => list.isIncomplete === true),
    items: dedupeBy(
      results.flatMap((list) => list.items),
      (item) =>
        [
          typeof item.label === 'string' ? item.label : item.label.label,
          item.kind ?? '',
          item.insertText ?? '',
          item.detail ?? ''
        ].join('\u0000')
    )
  }
}

function mergeLocations(results: readonly LspLocation[][]): LspLocation[] {
  return dedupeBy(results.flat(), (location) => `${location.uri}#${rangeKey(location.range)}`)
}

/**
 * Symbol trees are merged at the top level only. Collapsing recursively would
 * mean reconciling two servers' idea of a symbol's children, and the picker
 * this feeds flattens the tree anyway — a duplicated root is what shows up as a
 * duplicate entry, and that is what this removes.
 */
function mergeSymbols(results: readonly LspSymbolInformation[][]): LspSymbolInformation[] {
  return dedupeBy(results.flat(), (symbol) => {
    const range = symbol.range ?? symbol.location?.range
    return `${symbol.name}\u0000${symbol.kind}\u0000${range ? rangeKey(range) : ''}`
  })
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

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

/** The `workspace/executeCommand` typescript-language-server exposes for raw tsserver calls. */
const TSSERVER_REQUEST_COMMAND = 'typescript.tsserverRequest'
/**
 * Forwarding budget. Longer than an editor request because the first one in a
 * cold repository waits on tsserver loading the whole project, and answering
 * late still beats answering `null` — which Volar would remember.
 */
const TSSERVER_FORWARD_TIMEOUT_MS = 30_000

/** One server's answer to one request. */
type Answer = { ok: true; value: unknown } | { ok: false; error: string }

/**
 * Fold every server's answer into the single one the renderer expects.
 *
 * Hover is first-wins rather than merged: the client renders one tooltip, and
 * registry order already states the preference (Volar before tsserver for Vue,
 * because it understands which block the cursor is in).
 */
function mergeAnswers(kind: LspRequestKind, answers: readonly unknown[]): unknown {
  switch (kind) {
    case 'completion':
      return mergeCompletions(answers as LspCompletionList[])
    case 'hover':
      return (answers as (LspHover | null)[]).find((hover) => hover !== null) ?? null
    case 'definition':
    case 'references':
      return mergeLocations(answers as LspLocation[][])
    case 'documentSymbols':
      return mergeSymbols(answers as LspSymbolInformation[][])
  }
}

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
    const configs = configsForLanguage(languageId, this.registry)

    if (configs.length === 0) {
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

    for (const config of configs) {
      const root = resolveWorkspaceRoot(filePath, config, projectRoot)

      // A missing binary is `failed` rather than `unavailable`: the difference
      // the editor draws is "nothing serves this language" versus "something
      // should, and here is what to install".
      if (config.unavailableReason) {
        this.announce(sessionKey(config.id, root), {
          serverId: config.id,
          root,
          languageIds: [...config.languageIds],
          state: 'failed',
          message: config.unavailableReason,
          restarts: 0
        })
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
