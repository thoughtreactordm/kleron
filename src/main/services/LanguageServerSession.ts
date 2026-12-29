// LanguageServerSession: one supervised language server, with its JSON-RPC conversation, open
// documents, crash restarts and idle shutdown.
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
import { createDropRecorder, recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'

const lspDrop = createDropRecorder('lsp:probe')

const MAX_RESTARTS = 5
/** Running this long earns a fresh restart budget; just initializing does not. */
const STABLE_RUN_MS = 30_000

const IDLE_SHUTDOWN_MS = 5 * 60_000
const DEFAULT_INITIALIZE_TIMEOUT_MS = 30_000
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000

const TCP_RECONNECT_INTERVAL_MS = 3000

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface SessionCallbacks {
  onDiagnostics: (payload: LspDiagnosticsPayload) => void
  onStatus: (status: LspServerStatus) => void

  onNotification?: (method: string, params: unknown) => void
}

export class LanguageServerSession {
  private transport: LspTransport | null = null
  private stream: MessageStream | null = null
  private nextRequestId = 0
  private readonly pending = new Map<JsonRpcId, PendingRequest>()

  private readonly documents = new Map<string, LspTextDocument>()

  private readonly serverOpen = new Set<string>()

  private state: LspServerState = 'stopped'
  private message: string | undefined
  private capabilities: LspServerCapabilities | undefined
  private restarts = 0
  private runningSince: number | null = null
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

  private get ownsServer(): boolean {
    return (this.config.transport?.kind ?? 'stdio') === 'stdio'
  }

  private get reconnectInterval(): number {
    return this.config.reconnectIntervalMs ?? TCP_RECONNECT_INTERVAL_MS
  }

  private tcpTarget(): string {
    const transport = this.config.transport
    return transport?.kind === 'tcp'
      ? `${transport.host ?? DEFAULT_TCP_HOST}:${transport.port}`
      : this.config.id
  }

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

  sendNotification(method: string, params: unknown): void {
    this.notify(method, params)
  }

  tracks(uri: string): boolean {
    return this.documents.has(uri)
  }

  ensureReady(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error(`${this.config.id} session is disposed`))
    if (this.state === 'running' && this.transport) return Promise.resolve()
    if (this.starting) return this.starting

    if (this.state === 'waiting') {
      return Promise.reject(new Error(`${this.config.id} is waiting for ${this.tcpTarget()}`))
    }
    if (this.state === 'failed' && this.restarts >= MAX_RESTARTS) {
      return Promise.reject(new Error(`${this.config.id} ${this.message}`))
    }
    return this.beginStart()
  }

  private beginStart(): Promise<void> {
    if (this.starting) return this.starting
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    this.starting = this.start().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async start(): Promise<void> {
    // A tcp peer we are retrying stays `waiting` across attempts rather than flickering `starting` →
    // `waiting` every few seconds; a cold start (and every stdio start) announces `starting` as
    // before.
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
      const reason = err instanceof Error ? err.message : String(err)
      this.fail(`Could not start ${this.config.command}: ${reason}`)
      throw new Error(reason)
    }

    this.transport = transport
    const stream = new MessageStream({
      onError: (err, body) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'lsp:protocol',
          msg: 'malformed LSP message dropped',
          data: { id: this.config.id, chars: body.length, error: serializeError(err) }
        })
      }
    })
    this.stream = stream

    transport.onData((chunk) => {
      // A late chunk from a transport we already replaced must not be decoded into the current
      // session's conversation.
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
          // The LSP spec defines `processId` as the pid of the process that *started* the server, so a
          // server we merely connected to gets `null`: claiming our pid would invite it to die when Kleron
          // does.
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
      this.runningSince = Date.now()
      this.setState('running')

      this.resyncDocuments()
    } catch (err) {
      // A server that accepted the connection but never answered `initialize` fires no `onClose`, so
      // tear it down here and let the retry replace it. If it closed, `onClose` already ran; the
      // guard avoids a double retry.
      if (this.transport === transport && !this.disposed) {
        transport.close()
        this.transport = null
        this.stream = null
        const reason = err instanceof Error ? err.message : String(err)
        if (this.ownsServer) this.scheduleRestart(reason)
        else this.scheduleReconnect(reason)
      }
      throw err
    }
  }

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
      // A tcp peer. Nothing open means nobody is waiting — stop and let the manager reap us; otherwise
      // reconnect patiently, forever.
      if (this.documents.size === 0) this.setState('stopped', event.reason)
      else this.scheduleReconnect(event.reason)
      return
    }

    if (event.failedToStart) {
      this.fail(`${this.config.command}: ${event.reason}`)
      return
    }

    this.scheduleRestart(event.reason)
  }

  /**
   * A process we owned crashed. Restart it on an exponential backoff, giving up after
   * `MAX_RESTARTS` — a server that dies on startup would otherwise respawn in a tight loop for as
   * long as the file stays open.
   */
  private scheduleRestart(reason: string): void {
    if (this.documents.size === 0) {
      this.restarts = 0
      this.setState('stopped', reason)
      return
    }

    if (this.runningSince !== null && Date.now() - this.runningSince >= STABLE_RUN_MS) {
      this.restarts = 0
    }
    this.runningSince = null

    if (this.restarts >= MAX_RESTARTS) {
      this.fail(
        `${reason}; gave up after ${MAX_RESTARTS} restarts. Close and reopen its files to try again`
      )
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
        recordDiagnostic({
          level: 'warn',
          tag: 'lsp:restart',
          msg: 'language server restart failed',
          data: { id: this.config.id, error: serializeError(err) }
        })
      })
    }, delay)

    this.restartTimer.unref?.()
  }

  /**
   * A closed port is a server that isn't up yet, not a fault: retry at a fixed interval with no
   * cap. Announce `waiting` once per outage, or every retry would flood the log.
   */
  private scheduleReconnect(reason: string): void {
    const message = this.waitingMessage()
    const firstTime = this.state !== 'waiting'
    if (firstTime || this.message !== message) this.setState('waiting', message)
    if (firstTime) {
      recordDiagnostic({
        level: 'debug',
        tag: 'lsp:lifecycle',
        msg: 'language server lifecycle',
        data: { id: this.config.id, event: message, reason }
      })
    }

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.disposed || this.documents.size === 0) return
      void this.beginStart().catch((err) => {
        lspDrop('LanguageServerSession.ts:beginStart', err)
      })
    }, this.reconnectInterval)
    this.reconnectTimer.unref?.()
  }

  private stopWaiting(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.restartTimer = null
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

    transport?.close()
  }

  syncDocument(document: LspTextDocument): void {
    const known = this.documents.get(document.uri)
    this.documents.set(document.uri, document)
    this.clearIdleTimer()

    if (!this.transport || this.state !== 'running') return

    if (!this.serverOpen.has(document.uri)) {
      this.notify('textDocument/didOpen', {
        textDocument: {
          uri: document.uri,

          // Kleron's `tsx` is LSP's `typescriptreact`, and a server that does not recognise the id it is
          // given ignores the document entirely rather than complaining about it.
          languageId: serverLanguageId(this.config, document.languageId),
          version: document.version,
          text: document.text
        }
      })
      this.serverOpen.add(document.uri)
      return
    }

    if (known && known.version === document.version && known.text === document.text) return

    // Full-document sync. Incremental deltas would be cheaper on the wire, but the renderer sends
    // whole snapshots precisely so a crash resync has something to replay — and every server
    // advertises full sync support.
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

    // The server will not publish an empty set for a file it no longer tracks, so the client's lint
    // marks would otherwise outlive the tab.
    this.callbacks.onDiagnostics({ uri, serverId: this.config.id, diagnostics: [] })

    if (this.documents.size > 0) return
    if (this.transport) this.armIdleTimer()
    // Nothing left to serve, so stop retrying or forget the failure. The `stopped` this emits drops
    // the session, and a later document gets a fresh one that connects from scratch.
    else if (['waiting', 'restarting', 'failed'].includes(this.state)) this.stopWaiting()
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
        recordDiagnostic({
          level: 'debug',
          tag: 'lsp:log',
          msg: 'language server log output',
          data: { id: this.config.id, text: text.trim() }
        })
      }
      return
    }

    this.callbacks.onNotification?.(message.method, message.params)
  }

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
 * Claim only what the client renders: the completion source expands `${1:…}` placeholders, and
 * the symbol picker walks `children`.
 */
const CLIENT_CAPABILITIES = {
  general: {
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
/**
 * `@vue/language-server` 3 has no standalone mode: it asks tsserver for project info through
 * custom notifications the client must route (`forwardTsserverRequest`), and hangs on the first
 * completion if nobody answers.
 * So a `.vue` file opens against both Volar and typescript-language-server.
 */
