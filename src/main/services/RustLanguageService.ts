import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { getCurrentProjectPath } from './projectState'
import type {
  RustCompletionList,
  RustDiagnostic,
  RustDiagnosticsPayload,
  RustDocumentPositionRequest,
  RustDocumentRequest,
  RustFormatResult,
  RustHover,
  RustLanguageResult,
  RustLocation,
  RustSymbolInformation,
  RustTextDocument
} from '@shared/rustLanguage'

type JsonRpcId = number | string

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface JsonRpcMessage {
  jsonrpc?: '2.0'
  id?: JsonRpcId | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

interface LspLocationLink {
  targetUri?: string
  targetRange?: unknown
  targetSelectionRange?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function resolveInputPath(filePath: string): string {
  if (path.isAbsolute(filePath)) return path.resolve(filePath)
  const root = getCurrentProjectPath() ?? process.cwd()
  return path.resolve(root, filePath)
}

function findNearestFile(startDir: string, fileName: string): string | null {
  let current = startDir
  while (true) {
    const candidate = path.join(current, fileName)
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function findRustProjectRoot(filePath?: string): string {
  const resolved = filePath
    ? resolveInputPath(filePath)
    : (getCurrentProjectPath() ?? process.cwd())
  const startDir =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? resolved
      : path.dirname(resolved)
  const cargoToml = findNearestFile(startDir, 'Cargo.toml')
  if (cargoToml) return path.dirname(cargoToml)
  return getCurrentProjectPath() ?? startDir
}

function detectRustEdition(filePath: string): string {
  const resolved = resolveInputPath(filePath)
  const cargoToml = findNearestFile(path.dirname(resolved), 'Cargo.toml')
  if (!cargoToml) return '2021'

  try {
    const raw = fs.readFileSync(cargoToml, 'utf-8')
    const match = raw.match(/^\s*edition\s*=\s*["'](2015|2018|2021|2024)["']/m)
    return match?.[1] ?? '2021'
  } catch {
    return '2021'
  }
}

function normalizeCompletion(result: unknown): RustCompletionList {
  if (Array.isArray(result)) {
    return { isIncomplete: false, items: result as RustCompletionList['items'] }
  }
  if (isRecord(result) && Array.isArray(result.items)) {
    return {
      isIncomplete: typeof result.isIncomplete === 'boolean' ? result.isIncomplete : false,
      items: result.items as RustCompletionList['items']
    }
  }
  return { isIncomplete: false, items: [] }
}

function normalizeLocation(value: unknown): RustLocation | null {
  if (!isRecord(value)) return null

  if (typeof value.uri === 'string' && isRecord(value.range)) {
    return { uri: value.uri, range: value.range as unknown as RustLocation['range'] }
  }

  const link = value as LspLocationLink
  if (typeof link.targetUri === 'string') {
    const range = link.targetSelectionRange ?? link.targetRange
    if (isRecord(range)) {
      return { uri: link.targetUri, range: range as unknown as RustLocation['range'] }
    }
  }

  return null
}

function normalizeLocations(result: unknown): RustLocation[] {
  const raw = Array.isArray(result) ? result : result ? [result] : []
  return raw.map(normalizeLocation).filter((loc): loc is RustLocation => loc !== null)
}

export class RustLanguageService extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private stdoutBuffer = Buffer.alloc(0)
  private nextRequestId = 0
  private readonly pending = new Map<JsonRpcId, PendingRequest>()
  private readonly documents = new Map<string, RustTextDocument>()
  private readonly serverOpenUris = new Set<string>()
  private projectRoot: string | null = null
  private initialized = false

  stop(): void {
    const proc = this.proc
    this.proc = null
    this.initialized = false
    this.projectRoot = null
    this.stdoutBuffer = Buffer.alloc(0)
    this.serverOpenUris.clear()

    this.rejectPending(new Error('rust-analyzer stopped'))

    if (proc && !proc.killed) {
      try {
        proc.kill()
      } catch {
        // Process is already gone.
      }
    }
  }

  async format(input: { source: string; filePath: string }): Promise<RustFormatResult> {
    const filePath = resolveInputPath(input.filePath)
    const cwd = fs.existsSync(path.dirname(filePath))
      ? path.dirname(filePath)
      : findRustProjectRoot(filePath)
    const edition = detectRustEdition(filePath)

    return new Promise((resolve) => {
      const child = spawn('rustfmt', ['--emit', 'stdout', '--edition', edition], {
        cwd,
        stdio: 'pipe'
      })

      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        resolve({ ok: false, error: 'rustfmt timed out after 10s' })
      }, 10000)

      child.stdout.setEncoding('utf-8')
      child.stderr.setEncoding('utf-8')
      child.stdout.on('data', (chunk) => {
        stdout += chunk
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        resolve({ ok: false, error: err.message })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) {
          resolve({ ok: true, code: stdout || input.source })
        } else {
          resolve({ ok: false, error: stderr.trim() || `rustfmt exited with code ${code}` })
        }
      })

      child.stdin.end(input.source)
    })
  }

  async openDocument(document: RustTextDocument): Promise<RustLanguageResult<null>> {
    return this.withLanguageServer(document.filePath, async () => {
      this.documents.set(document.uri, document)
      this.syncDocument(document)
      return null
    })
  }

  async changeDocument(document: RustTextDocument): Promise<RustLanguageResult<null>> {
    return this.openDocument(document)
  }

  async closeDocument(uri: string): Promise<RustLanguageResult<null>> {
    const document = this.documents.get(uri)
    this.documents.delete(uri)

    if (this.proc && this.serverOpenUris.has(uri)) {
      this.sendNotification('textDocument/didClose', {
        textDocument: { uri }
      })
      this.serverOpenUris.delete(uri)
    }

    this.emitDiagnostics({ uri, diagnostics: [] })
    if (!document) return { ok: true, result: null }
    return { ok: true, result: null }
  }

  async completion(
    input: RustDocumentPositionRequest
  ): Promise<RustLanguageResult<RustCompletionList>> {
    return this.withSyncedDocument(input.document, async () => {
      const result = await this.sendRequest('textDocument/completion', {
        textDocument: { uri: input.document.uri },
        position: input.position
      })
      return normalizeCompletion(result)
    })
  }

  async hover(input: RustDocumentPositionRequest): Promise<RustLanguageResult<RustHover | null>> {
    return this.withSyncedDocument(input.document, async () => {
      const result = await this.sendRequest('textDocument/hover', {
        textDocument: { uri: input.document.uri },
        position: input.position
      })
      return (result ?? null) as RustHover | null
    })
  }

  async definition(
    input: RustDocumentPositionRequest
  ): Promise<RustLanguageResult<RustLocation[]>> {
    return this.withSyncedDocument(input.document, async () => {
      const result = await this.sendRequest('textDocument/definition', {
        textDocument: { uri: input.document.uri },
        position: input.position
      })
      return normalizeLocations(result)
    })
  }

  async references(
    input: RustDocumentPositionRequest
  ): Promise<RustLanguageResult<RustLocation[]>> {
    return this.withSyncedDocument(input.document, async () => {
      const result = await this.sendRequest('textDocument/references', {
        textDocument: { uri: input.document.uri },
        position: input.position,
        context: { includeDeclaration: true }
      })
      return normalizeLocations(result)
    })
  }

  async documentSymbols(
    input: RustDocumentRequest
  ): Promise<RustLanguageResult<RustSymbolInformation[]>> {
    return this.withSyncedDocument(input.document, async () => {
      const result = await this.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri: input.document.uri }
      })
      return Array.isArray(result) ? (result as RustSymbolInformation[]) : []
    })
  }

  onDiagnostics(listener: (payload: RustDiagnosticsPayload) => void): () => void {
    this.on('diagnostics', listener)
    return () => this.off('diagnostics', listener)
  }

  private async withSyncedDocument<T>(
    document: RustTextDocument,
    run: () => Promise<T>
  ): Promise<RustLanguageResult<T>> {
    return this.withLanguageServer(document.filePath, async () => {
      this.documents.set(document.uri, document)
      this.syncDocument(document)
      return run()
    })
  }

  private async withLanguageServer<T>(
    filePath: string,
    run: () => Promise<T>
  ): Promise<RustLanguageResult<T>> {
    try {
      await this.ensureStarted(filePath)
      const result = await run()
      return { ok: true, result }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async ensureStarted(filePath: string): Promise<void> {
    const root = findRustProjectRoot(filePath)
    if (this.proc && this.initialized && this.projectRoot === root) return

    this.stop()
    this.projectRoot = root

    const proc = spawn('rust-analyzer', [], {
      cwd: root,
      stdio: 'pipe'
    })
    this.proc = proc

    proc.stdout.on('data', (chunk: Buffer) => this.handleStdout(chunk))
    proc.stderr.setEncoding('utf-8')
    proc.stderr.on('data', (chunk: string) => {
      if (chunk.trim()) console.warn('[rust-analyzer]', chunk.trim())
    })
    proc.stdin.on('error', (err) => {
      if (this.proc === proc) this.rejectPending(err)
    })
    proc.on('exit', (code, signal) => {
      if (this.proc === proc) {
        this.proc = null
        this.initialized = false
        this.serverOpenUris.clear()
        this.rejectPending(
          new Error(
            `rust-analyzer exited${code === null ? '' : ` with code ${code}`}${
              signal ? ` (${signal})` : ''
            }`
          )
        )
      }
    })
    proc.on('error', (err) => {
      if (this.proc === proc) {
        this.proc = null
        this.initialized = false
        this.serverOpenUris.clear()
      }
      this.rejectPending(err)
    })

    const rootUri = pathToFileURL(root).toString()
    await this.sendRequest(
      'initialize',
      {
        processId: process.pid,
        rootUri,
        rootPath: root,
        workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
        capabilities: {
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
            definition: { dynamicRegistration: false },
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
        },
        initializationOptions: {
          checkOnSave: true
        }
      },
      20000
    )

    this.initialized = true
    this.sendNotification('initialized', {})
  }

  private syncDocument(document: RustTextDocument): void {
    if (!this.proc || !this.initialized) return

    if (!this.serverOpenUris.has(document.uri)) {
      this.sendNotification('textDocument/didOpen', {
        textDocument: {
          uri: document.uri,
          languageId: 'rust',
          version: document.version,
          text: document.text
        }
      })
      this.serverOpenUris.add(document.uri)
      return
    }

    this.sendNotification('textDocument/didChange', {
      textDocument: {
        uri: document.uri,
        version: document.version
      },
      contentChanges: [{ text: document.text }]
    })
  }

  private sendRequest(method: string, params: unknown, timeout = 10000): Promise<unknown> {
    if (!this.proc) return Promise.reject(new Error('rust-analyzer is not running'))

    const id = ++this.nextRequestId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`${method} timed out`))
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.writeMessage({ jsonrpc: '2.0', id, method, params })
    })
  }

  private sendNotification(method: string, params: unknown): void {
    if (!this.proc) return
    this.writeMessage({ jsonrpc: '2.0', method, params })
  }

  private sendResponse(id: JsonRpcId | null | undefined, result: unknown, error?: unknown): void {
    if (!this.proc || id === undefined || id === null) return
    this.writeMessage({
      jsonrpc: '2.0',
      id,
      ...(error ? { error } : { result })
    })
  }

  private writeMessage(message: JsonRpcMessage): void {
    if (!this.proc) return
    const body = JSON.stringify(message)
    const header = `Content-Length: ${Buffer.byteLength(body, 'utf-8')}\r\n\r\n`
    try {
      this.proc.stdin.write(header + body)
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

  private handleStdout(chunk: Buffer): void {
    this.stdoutBuffer = Buffer.concat([this.stdoutBuffer, chunk])

    while (true) {
      const headerEnd = this.stdoutBuffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return

      const header = this.stdoutBuffer.subarray(0, headerEnd).toString('utf-8')
      const match = header.match(/Content-Length:\s*(\d+)/i)
      if (!match) {
        this.stdoutBuffer = this.stdoutBuffer.subarray(headerEnd + 4)
        continue
      }

      const length = Number(match[1])
      const bodyStart = headerEnd + 4
      const bodyEnd = bodyStart + length
      if (this.stdoutBuffer.length < bodyEnd) return

      const body = this.stdoutBuffer.subarray(bodyStart, bodyEnd).toString('utf-8')
      this.stdoutBuffer = this.stdoutBuffer.subarray(bodyEnd)

      try {
        this.handleMessage(JSON.parse(body) as JsonRpcMessage)
      } catch (err) {
        console.warn('[rust-analyzer] Failed to parse message:', err)
      }
    }
  }

  private handleMessage(message: JsonRpcMessage): void {
    if (message.method && message.id !== undefined) {
      this.handleServerRequest(message)
      return
    }

    if (message.id !== undefined && message.id !== null && !message.method) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      clearTimeout(pending.timer)
      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(new Error(message.error.message ?? 'rust-analyzer request failed'))
      } else {
        pending.resolve(message.result)
      }
      return
    }

    if (message.method === 'textDocument/publishDiagnostics' && isRecord(message.params)) {
      const uri = typeof message.params.uri === 'string' ? message.params.uri : null
      const diagnostics = Array.isArray(message.params.diagnostics)
        ? (message.params.diagnostics as RustDiagnostic[])
        : []
      if (uri) this.emitDiagnostics({ uri, diagnostics })
    }
  }

  private handleServerRequest(message: JsonRpcMessage): void {
    switch (message.method) {
      case 'workspace/configuration':
        this.sendResponse(message.id, [])
        break
      case 'workspace/workspaceFolders':
        this.sendResponse(
          message.id,
          this.projectRoot
            ? [
                {
                  uri: pathToFileURL(this.projectRoot).toString(),
                  name: path.basename(this.projectRoot)
                }
              ]
            : null
        )
        break
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
        this.sendResponse(message.id, null)
        break
      case 'workspace/applyEdit':
        this.sendResponse(message.id, { applied: false })
        break
      default:
        this.sendResponse(message.id, null)
        break
    }
  }

  private emitDiagnostics(payload: RustDiagnosticsPayload): void {
    this.emit('diagnostics', payload)
  }
}

export const rustLanguageService = new RustLanguageService()
