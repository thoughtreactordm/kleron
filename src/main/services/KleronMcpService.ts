import { recordDiagnostic } from '../diagnostics/record'
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'http'
import { randomUUID } from 'crypto'
import { mkdir, readdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { app } from 'electron'
import { Server as LowLevelMcpServer } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult
} from '@modelcontextprotocol/sdk/types.js'
import type { AgentBrand, KleronMcpEndpoint, WidgetMcpEndpoint } from '../../shared/adapters/types'
import { getAdapter } from '../../shared/adapters'
import type { SpaceId } from '../../shared/spaces'
import { clipToolResult, type StreamEvent } from '../../shared/streamEvents'
import { widgetMcpAttribution, widgetMcpServerName } from '../../shared/widgets'
import { broadcast } from './windowBroadcast'
import { kleronMcpInteractionBroker } from './KleronMcpInteractionBroker'
import { requestKleronDecision, SESSION_GONE_DECISION } from './requestKleronDecision'
import { GATE_WIRE_HEADER } from './delegate/shellGate'
import { getVisibleSpaceId, spaceIdForPmRoot } from './projectState'
import { widgetBackendManager } from './widgets/WidgetBackendManager'
import { isValidWidgetId } from './widgets/widgetPaths'
import {
  KLERON_TOOLS,
  chatToolScope,
  clearKleronToolConversation,
  isConversationPeekable,
  kleronToolGateInput,
  exposesKleronTool,
  nudgeBlocks,
  toolDescription,
  toolRoot,
  type KleronTool,
  type KleronToolContext
} from '../kleron-tools'
import { declined, gateOr } from '../kleron-tools/core'
import type { ToolResult } from '../kleron-tools/toolResult'

const MCP_PATH_PREFIX = '/mcp/'

const MCP_HEADER_AUTH_PATH = '/mcp'

const WIDGET_MCP_PATH_RE = /^\/mcp\/([^/]+)\/widget\/([^/]+)$/

const WIDGET_MCP_HEADER_PATH_RE = /^\/mcp\/widget\/([^/]+)$/

const CONFIG_FILE_PREFIX = 'kleron-'
const CONFIG_FILE_SUFFIX = '.json'

function mcpConfigDir(): string {
  return join(app.getPath('userData'), 'mcp')
}

/**
 * Agent CLIs use the loopback address they were given and never send `Origin`. A browser always
 * sends it on a POST, and a DNS-rebound page carries its own host name, so either one is
 * refused.
 */
export function refuseRequest(headers: IncomingHttpHeaders, port: number): string | null {
  if (headers.origin !== undefined) return 'origin'
  const host = headers.host?.toLowerCase()
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 'host'
  return null
}

const GATE_PATH_PREFIX = '/gate/'

export const MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024

class RequestBodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Payload Too Large: Request body must not exceed ${maxBytes} bytes`)
  }
}

export type GateHandler = (payload: unknown, wire: string | undefined) => string

const BIND_BUFFER_MAX_AGE_MS = 10_000

export interface McpSessionBinding {
  sessionToken: string
  conversationId: string
  brand: AgentBrand
  agentLabel: string

  transport: 'one-shot' | 'stream-session'

  terminalId?: string

  buffer: { event: StreamEvent; at: number }[]

  configFilePath?: string

  projectRoot?: string

  spaceRoot?: string

  hub: boolean

  spaceId: SpaceId | null

  widgetOnly?: boolean

  widgetDecision?: KleronToolContext['requestDecision']

  cwd?: string
}

export interface KleronMcpStatus {
  running: boolean
  port?: number
  sessions: { conversationId: string; brand: AgentBrand; bound: boolean }[]
}

export interface IssueSessionOpts {
  conversationId: string
  brand: AgentBrand
  agentLabel?: string

  transport?: 'one-shot' | 'stream-session'

  terminalId?: string

  wantsConfigFile?: boolean

  projectRoot?: string

  cwd?: string
}

function slog(event: string, meta?: Record<string, unknown>): void {
  recordDiagnostic({ level: 'info', tag: 'mcp:session', msg: event, data: { ...meta } })
}

function combineAbortSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (a && b) return AbortSignal.any([a, b])
  return a ?? b
}

function toCallToolResult(result: ToolResult, nudges: string[] = []): CallToolResult {
  const blocks: CallToolResult['content'] = [{ type: 'text', text: result.content }]

  for (const image of result.images ?? []) {
    blocks.push({ type: 'image', data: image.base64, mimeType: image.mimeType })
  }

  if (!result.isError) for (const n of nudges) blocks.push({ type: 'text', text: n })
  return { content: blocks, ...(result.isError ? { isError: true } : {}) }
}

export interface RecentMcpToolResult {
  content: string
  truncated?: true
  isError: boolean
}

interface RecordedMcpResult extends RecentMcpToolResult {
  tool: string
  argsKey: string
}

const MAX_RECENT_RESULTS = 32

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = canonicalValue(v)
    }
    return out
  }
  return value
}

export function canonicalMcpArgs(args: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {}
  for (const key of Object.keys(args).sort()) {
    if (key === 'toolSummary') continue
    const v = args[key]
    if (v !== undefined) cleaned[key] = canonicalValue(v)
  }
  return JSON.stringify(cleaned)
}

export class KleronMcpService {
  private server: Server | null = null
  private port = 0
  private starting: Promise<number> | null = null
  private bindings = new Map<string, McpSessionBinding>()

  private mcpRequestCounts = new Map<string, number>()

  private gates = new Map<string, GateHandler>()

  private recentResults = new Map<string, RecordedMcpResult[]>()

  private sweep: Promise<void> | null = null

  /**
   * Sessions live only in memory, so any file found at startup is left over from a crash or a
   * quick quit. `issueSession` awaits this before writing, so it never takes a live file.
   */
  sweepStaleConfigFiles(): Promise<void> {
    this.sweep ??= (async (): Promise<void> => {
      const dir = mcpConfigDir()
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        return
      }
      const stale = names.filter(
        (n) => n.startsWith(CONFIG_FILE_PREFIX) && n.endsWith(CONFIG_FILE_SUFFIX)
      )
      await Promise.all(
        stale.map((n) =>
          rm(join(dir, n), { force: true }).catch(() => {
            // force:true tolerates a missing file; a stuck one is retried next launch
          })
        )
      )
      if (stale.length) slog('config-files-swept', { count: stale.length })
    })()
    return this.sweep
  }

  /**
   * Open a token-scoped gate route answered by `handler` — how a CLI hook reaches a decision made
   * in main (delegate shell policy). `close` revokes it; a POST to a closed gate gets a 401, which
   * the hook treats as a refusal.
   */
  async openGate(handler: GateHandler): Promise<{ url: string; close(): void }> {
    const port = await this.ensureServer()
    const token = randomUUID()
    this.gates.set(token, handler)
    return {
      url: `http://127.0.0.1:${port}${GATE_PATH_PREFIX}${token}`,
      close: () => void this.gates.delete(token)
    }
  }

  async issueSession(opts: IssueSessionOpts): Promise<KleronMcpEndpoint> {
    const port = await this.ensureServer()
    const sessionToken = randomUUID()
    const scope = chatToolScope({
      conversationId: opts.conversationId,
      projectRoot: opts.projectRoot
    })
    const root = toolRoot({ projectRoot: opts.projectRoot, ...scope })
    const spaceId = scope.hub ? null : root ? spaceIdForPmRoot(root) : getVisibleSpaceId()
    const binding: McpSessionBinding = {
      sessionToken,
      conversationId: opts.conversationId,
      brand: opts.brand,
      agentLabel: opts.agentLabel ?? opts.brand,
      transport: opts.transport ?? 'one-shot',
      terminalId: opts.terminalId,
      projectRoot: opts.projectRoot,

      ...scope,
      spaceId,
      cwd: opts.cwd,
      buffer: []
    }
    this.bindings.set(sessionToken, binding)

    const url = `http://127.0.0.1:${port}${MCP_PATH_PREFIX}${sessionToken}`
    const widgetServers = this.widgetEndpointsFor(port, sessionToken, spaceId)
    const endpoint: KleronMcpEndpoint = {
      url,
      port,
      sessionToken,
      bearerToken: sessionToken,
      headerAuthUrl: `http://127.0.0.1:${port}${MCP_HEADER_AUTH_PATH}`,
      ...(widgetServers.length > 0 ? { widgetServers } : {})
    }

    if (widgetServers.length > 0) {
      recordDiagnostic({
        level: 'info',
        tag: 'widget-backend',
        msg: 'attached companion MCP servers to session',
        data: {
          conversationId: opts.conversationId,
          brand: opts.brand,
          spaceId: spaceId ?? null,
          widgetIds: widgetServers.map((w) => w.widgetId)
        }
      })
    }

    // Claude always reads its server from a file: inline `--mcp-config` JSON would put the token on
    // the world-readable argv.
    const claudeInjection = getAdapter(opts.brand).mcpInjection.kind === 'claude-mcp-config'
    if (opts.wantsConfigFile || claudeInjection) {
      await this.sweepStaleConfigFiles()
      const dir = mcpConfigDir()
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const filePath = join(dir, `${CONFIG_FILE_PREFIX}${sessionToken}${CONFIG_FILE_SUFFIX}`)
      const mcpServers: Record<string, { type: 'http'; url: string }> = {
        kleron: { type: 'http', url }
      }
      for (const ws of widgetServers) {
        mcpServers[ws.serverName] = { type: 'http', url: ws.url }
      }

      await writeFile(filePath, JSON.stringify({ mcpServers }), {
        encoding: 'utf-8',
        mode: 0o600,
        flag: 'wx'
      })
      binding.configFilePath = filePath
      endpoint.configFilePath = filePath
    }

    slog('session-issued', {
      conversationId: opts.conversationId,
      brand: opts.brand,
      terminalId: opts.terminalId
    })
    return endpoint
  }

  async issueWidgetDelegateSession(opts: {
    conversationId: string
    brand: AgentBrand
    spaceId: SpaceId | null
    requestDecision: KleronToolContext['requestDecision']
    wantsConfigFile?: boolean
  }): Promise<{
    endpoint: KleronMcpEndpoint
    widgetServers: WidgetMcpEndpoint[]
    revoke(): void
  } | null> {
    const specs = widgetBackendManager.listMcpLaunchSpecs(opts.spaceId)
    if (specs.length === 0) return null

    const port = await this.ensureServer()
    const sessionToken = randomUUID()
    const binding: McpSessionBinding = {
      sessionToken,
      conversationId: opts.conversationId,
      brand: opts.brand,
      agentLabel: opts.brand,
      transport: 'one-shot',
      hub: false,
      spaceId: opts.spaceId,
      widgetOnly: true,
      widgetDecision: opts.requestDecision,
      buffer: []
    }
    this.bindings.set(sessionToken, binding)

    const widgetServers: WidgetMcpEndpoint[] = specs.map((spec) => ({
      widgetId: spec.widgetId,
      serverName: spec.serverName,
      attribution: spec.attribution,
      url: `http://127.0.0.1:${port}${MCP_PATH_PREFIX}${sessionToken}/widget/${spec.widgetId}`,
      headerAuthUrl: `http://127.0.0.1:${port}${MCP_HEADER_AUTH_PATH}/widget/${spec.widgetId}`
    }))

    const endpoint: KleronMcpEndpoint = {
      url: `http://127.0.0.1:${port}${MCP_PATH_PREFIX}${sessionToken}`,
      port,
      sessionToken,
      bearerToken: sessionToken,
      headerAuthUrl: `http://127.0.0.1:${port}${MCP_HEADER_AUTH_PATH}`,
      widgetServers
    }

    if (opts.wantsConfigFile) {
      await this.sweepStaleConfigFiles()
      const dir = mcpConfigDir()
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const filePath = join(dir, `${CONFIG_FILE_PREFIX}${sessionToken}${CONFIG_FILE_SUFFIX}`)
      const mcpServers: Record<string, { type: 'http'; url: string }> = {}
      for (const ws of widgetServers) {
        mcpServers[ws.serverName] = { type: 'http', url: ws.url }
      }
      await writeFile(filePath, JSON.stringify({ mcpServers }), {
        encoding: 'utf-8',
        mode: 0o600,
        flag: 'wx'
      })
      binding.configFilePath = filePath
      endpoint.configFilePath = filePath
    }

    recordDiagnostic({
      level: 'info',
      tag: 'widget-backend',
      msg: 'attached companion MCP servers to delegate',
      data: {
        conversationId: opts.conversationId,
        brand: opts.brand,
        spaceId: opts.spaceId ?? null,
        widgetIds: widgetServers.map((w) => w.widgetId)
      }
    })

    return {
      endpoint,
      widgetServers,
      revoke: () => this.revoke(sessionToken)
    }
  }

  private widgetEndpointsFor(
    port: number,
    sessionToken: string,
    spaceId: SpaceId | null
  ): WidgetMcpEndpoint[] {
    return widgetBackendManager.listMcpLaunchSpecs(spaceId).map((spec) => ({
      widgetId: spec.widgetId,
      serverName: spec.serverName,
      attribution: spec.attribution,
      url: `http://127.0.0.1:${port}${MCP_PATH_PREFIX}${sessionToken}/widget/${spec.widgetId}`,
      headerAuthUrl: `http://127.0.0.1:${port}${MCP_HEADER_AUTH_PATH}/widget/${spec.widgetId}`
    }))
  }

  bindTerminal(sessionToken: string, terminalId: string): void {
    const binding = this.bindings.get(sessionToken)
    if (!binding) return
    binding.terminalId = terminalId
    const now = Date.now()
    const fresh = binding.buffer.filter((b) => now - b.at <= BIND_BUFFER_MAX_AGE_MS)
    binding.buffer = []
    for (const { event } of fresh) {
      broadcast('parser:event', [{ ...event, agentId: terminalId }])
    }
    if (fresh.length) slog('buffer-flushed', { terminalId, count: fresh.length })
  }

  private noteMcpRequest(binding: McpSessionBinding, body: unknown): void {
    const count = (this.mcpRequestCounts.get(binding.sessionToken) ?? 0) + 1
    this.mcpRequestCounts.set(binding.sessionToken, count)
    if (count > 1) return
    const method =
      body !== null &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      'method' in body &&
      typeof (body as { method: unknown }).method === 'string'
        ? (body as { method: string }).method
        : null
    slog('session-consumed', {
      conversationId: binding.conversationId,
      brand: binding.brand,
      method
    })
  }

  revoke(sessionToken: string): void {
    const binding = this.bindings.get(sessionToken)
    if (!binding) return
    this.bindings.delete(sessionToken)
    kleronMcpInteractionBroker.cancelBySessionToken(sessionToken)
    if (binding.configFilePath) void rm(binding.configFilePath, { force: true })
    const requests = this.mcpRequestCounts.get(sessionToken) ?? 0
    this.mcpRequestCounts.delete(sessionToken)
    slog('session-revoked', { conversationId: binding.conversationId, requests })
  }

  private hasSession(conversationId: string): boolean {
    for (const b of this.bindings.values()) {
      if (b.conversationId === conversationId && !b.widgetOnly) return true
    }
    return false
  }

  sessionRequestCount(conversationId: string): number {
    let total = 0
    for (const binding of this.bindings.values()) {
      if (binding.conversationId === conversationId && !binding.widgetOnly) {
        total += this.mcpRequestCounts.get(binding.sessionToken) ?? 0
      }
    }
    return total
  }

  revokeByConversation(conversationId: string): void {
    for (const [token, binding] of this.bindings) {
      // A widget-only binding belongs to a delegate, which outlives the session and revokes its own.
      if (binding.conversationId === conversationId && !binding.widgetOnly) this.revoke(token)
    }
    this.recentResults.delete(conversationId)
    clearKleronToolConversation(conversationId)
  }

  recordRecentToolResult(
    conversationId: string,
    tool: string,
    args: Record<string, unknown>,
    result: { content: string; isError?: boolean }
  ): void {
    const queue = this.recentResults.get(conversationId) ?? []
    const clipped = clipToolResult(result.content)
    queue.push({
      tool,
      argsKey: canonicalMcpArgs(args),
      ...clipped,
      isError: result.isError === true
    })
    if (queue.length > MAX_RECENT_RESULTS) queue.splice(0, queue.length - MAX_RECENT_RESULTS)
    this.recentResults.set(conversationId, queue)
  }

  /**
   * An exact `(tool, args)` match first, so parallel calls to the same tool never swap results.
   * Falls back to the tool name only when a single entry is pending for it.
   */
  takeRecentToolResult(
    conversationId: string,
    tool: string,
    args: Record<string, unknown>
  ): RecentMcpToolResult | null {
    const queue = this.recentResults.get(conversationId)
    if (!queue?.length) return null
    const key = canonicalMcpArgs(args)
    let idx = queue.findIndex((entry) => entry.tool === tool && entry.argsKey === key)
    if (idx === -1) {
      const byTool: number[] = []
      for (let i = 0; i < queue.length; i++) {
        if (queue[i].tool === tool) byTool.push(i)
      }
      if (byTool.length === 1) idx = byTool[0]
    }
    if (idx === -1) return null
    const [hit] = queue.splice(idx, 1)
    if (queue.length === 0) this.recentResults.delete(conversationId)
    return {
      content: hit.content,
      ...(hit.truncated ? { truncated: true as const } : {}),
      isError: hit.isError
    }
  }

  /** The one Kleron tool that returned `content`. Null when none did, or two different ones. */
  findRecentToolRun(
    conversationId: string,
    content: string
  ): { serverName: string; toolName: string; args: Record<string, unknown> } | null {
    if (!content.trim()) return null
    const clipped = clipToolResult(content).content
    const hits = (this.recentResults.get(conversationId) ?? []).filter(
      (entry) => entry.tool.startsWith('kleron_') && entry.content === clipped
    )
    const last = hits.at(-1)
    if (!last || hits.some((entry) => entry.tool !== last.tool)) return null
    return { serverName: 'kleron', toolName: last.tool, args: JSON.parse(last.argsKey) }
  }

  revokeByTerminal(terminalId: string): void {
    for (const [token, binding] of this.bindings) {
      if (binding.terminalId === terminalId) this.revoke(token)
    }
  }

  status(): KleronMcpStatus {
    return {
      running: this.server !== null,
      port: this.server ? this.port : undefined,
      sessions: [...this.bindings.values()].map((b) => ({
        conversationId: b.conversationId,
        brand: b.brand,
        bound: !!b.terminalId
      }))
    }
  }

  async restart(): Promise<void> {
    await this.stopAll()
  }

  async stopAll(): Promise<void> {
    for (const token of [...this.bindings.keys()]) this.revoke(token)
    this.gates.clear()
    this.recentResults.clear()
    kleronMcpInteractionBroker.cancelAll()
    const server = this.server
    this.server = null
    this.starting = null
    this.port = 0
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())

        server.closeAllConnections?.()
      })
      slog('server-stopped')
    }
  }

  private ensureServer(): Promise<number> {
    if (this.server) return Promise.resolve(this.port)
    if (this.starting) return this.starting
    this.starting = new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleHttpRequest(req, res)
      })

      server.requestTimeout = 0
      server.on('error', (err) => {
        slog('server-error', { error: String(err) })
        this.starting = null
        reject(err)
      })
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('Failed to resolve MCP server port'))
          return
        }
        this.server = server
        this.port = address.port
        this.starting = null
        slog('server-started', { port: address.port })
        resolve(address.port)
      })
    })
    return this.starting
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const refused = refuseRequest(req.headers, this.port)
      if (refused) {
        slog('request-refused', { reason: refused, host: req.headers.host })
        res.writeHead(403).end()
        return
      }
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
      if (url.pathname.startsWith(GATE_PATH_PREFIX)) {
        const handler = this.gates.get(url.pathname.slice(GATE_PATH_PREFIX.length))
        if (!handler) {
          res.writeHead(401).end()
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' }).end()
          return
        }
        const wire = req.headers[GATE_WIRE_HEADER]
        const reply = handler(
          await this.readJsonBody(req),
          typeof wire === 'string' ? wire : undefined
        )
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply)
        return
      }
      const auth = req.headers.authorization
      let token = ''
      let widgetId: string | null = null

      const widgetPathMatch = WIDGET_MCP_PATH_RE.exec(url.pathname)
      const widgetHeaderMatch = WIDGET_MCP_HEADER_PATH_RE.exec(url.pathname)

      if (widgetHeaderMatch) {
        token = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : ''
        widgetId = widgetHeaderMatch[1]
      } else if (widgetPathMatch) {
        token = widgetPathMatch[1]
        widgetId = widgetPathMatch[2]
      } else if (url.pathname === MCP_HEADER_AUTH_PATH) {
        token = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : ''
      } else if (url.pathname.startsWith(MCP_PATH_PREFIX)) {
        token = url.pathname.slice(MCP_PATH_PREFIX.length)
      } else {
        res.writeHead(404).end()
        return
      }
      const binding = token ? this.bindings.get(token) : undefined
      if (!binding) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unknown or revoked Kleron MCP session' }))
        return
      }

      if (auth && auth !== `Bearer ${token}`) {
        res.writeHead(401).end()
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end()
        return
      }

      if (widgetId !== null) {
        await this.handleWidgetMcpRequest(req, res, binding, widgetId)
        return
      }

      if (binding.widgetOnly) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({ error: 'Delegate widget MCP session may not access core Kleron tools' })
        )
        return
      }

      const body = await this.readJsonBody(req)
      this.noteMcpRequest(binding, body)

      const requestAbort = new AbortController()
      if (res.destroyed && !res.writableEnded) requestAbort.abort()
      const mcp = this.buildServerFor(binding, requestAbort.signal)
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true
      })
      res.on('close', () => {
        if (!res.writableEnded) requestAbort.abort()
        void transport.close()
        void mcp.close()
      })
      await mcp.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (err) {
      if (err instanceof RequestBodyTooLargeError) {
        slog('request-too-large', { path: req.url?.split('/')[1], maxBytes: err.maxBytes })
        if (!res.headersSent) {
          // Connection: close so Node drops the socket instead of draining the rest of an oversized upload
          // to keep it alive.
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err.message },
              id: null
            })
          )
        }
        return
      }
      slog('request-error', { error: String(err) })
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Internal MCP bridge error' }))
      }
    }
  }

  private maxRequestBodyBytes = MAX_REQUEST_BODY_BYTES

  /**
   * Refuses up front on a declared Content-Length, else as soon as the byte count passes the cap.
   * Later chunks are dropped, never buffered.
   */
  private readJsonBody(req: IncomingMessage): Promise<unknown> {
    const maxBytes = this.maxRequestBodyBytes
    return new Promise((resolve, reject) => {
      if (Number(req.headers['content-length']) > maxBytes) {
        reject(new RequestBodyTooLargeError(maxBytes))
        return
      }
      const chunks: Buffer[] = []
      let received = 0
      let tooLarge = false
      req.on('data', (c: Buffer) => {
        if (tooLarge) return
        received += c.length
        if (received > maxBytes) {
          tooLarge = true
          chunks.length = 0
          reject(new RequestBodyTooLargeError(maxBytes))
          return
        }
        chunks.push(c)
      })
      req.on('end', () => {
        if (tooLarge) return
        if (!chunks.length) return resolve(undefined)
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
        } catch (err) {
          reject(err)
        }
      })
      req.on('error', reject)
    })
  }

  private emit(
    binding: McpSessionBinding,
    partial: Omit<StreamEvent, 'agentId' | 'timestamp'>
  ): void {
    const event: StreamEvent = {
      ...partial,
      agentId: binding.terminalId ?? '',
      agentLabel: partial.agentLabel ?? binding.agentLabel,
      timestamp: Date.now()
    }
    if (binding.terminalId) {
      broadcast('parser:event', [event])
    } else {
      binding.buffer.push({ event, at: Date.now() })
    }
  }

  private buildServerFor(binding: McpSessionBinding, requestSignal?: AbortSignal): McpServer {
    const mcp = new McpServer({ name: 'kleron', version: app.getVersion() })
    const adapter = getAdapter(binding.brand)
    const root = toolRoot(binding)
    const gateInput = kleronToolGateInput({
      nativeInteractionTools: adapter.capabilities.nativeInteractionTools,
      transport: binding.transport,
      planFlow: adapter.capabilities.planFlow,
      taskSource: adapter.capabilities.taskSource,
      hub: binding.hub,
      cwd: binding.cwd,
      conversationId: binding.conversationId,
      root,
      chatPeekable: isConversationPeekable({
        conversationId: binding.conversationId,
        hub: binding.hub,
        root
      })
    })
    const ctx = this.toolContext(binding)
    for (const tool of KLERON_TOOLS) {
      if (exposesKleronTool(tool, gateInput)) {
        this.registerKleronTool(mcp, ctx, tool, requestSignal)
      }
    }
    return mcp
  }

  private registerKleronTool(
    mcp: McpServer,
    ctx: KleronToolContext,
    tool: KleronTool,
    requestSignal?: AbortSignal
  ): void {
    mcp.registerTool(
      tool.name,
      { description: toolDescription(tool), inputSchema: tool.inputSchema },
      async (args: Record<string, unknown>, extra) => {
        const safeArgs = args ?? {}
        const signal = combineAbortSignals(extra?.signal, requestSignal)
        const callCtx: KleronToolContext = signal ? { ...ctx, signal } : ctx
        const result = await tool.handler(safeArgs, callCtx)
        if (callCtx.brand === 'antigravity') {
          this.recordRecentToolResult(callCtx.conversationId, tool.name, safeArgs, result)
        }
        const nudges = result.isError ? [] : await nudgeBlocks(tool, callCtx)
        return toCallToolResult(result, nudges)
      }
    )
  }

  private async handleWidgetMcpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    binding: McpSessionBinding,
    widgetId: string
  ): Promise<void> {
    if (!isValidWidgetId(widgetId)) {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unknown widget MCP server' }))
      return
    }
    const spec = widgetBackendManager.verifyMcpAccess(widgetId, binding.spaceId)
    if (!spec) {
      recordDiagnostic({
        level: 'warn',
        tag: 'widget-backend',
        msg: 'refused companion MCP request',
        data: { widgetId, spaceId: binding.spaceId ?? null, conversationId: binding.conversationId }
      })
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: `Widget MCP server ${widgetMcpAttribution(widgetId)} is unavailable or revoked`
          },
          id: null
        })
      )
      return
    }

    const body = await this.readJsonBody(req)
    const mcp = this.buildWidgetProxyServer(binding, widgetId, spec.widgetName)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  }

  private buildWidgetProxyServer(
    binding: McpSessionBinding,
    widgetId: string,
    widgetName: string
  ): LowLevelMcpServer {
    const serverName = widgetMcpServerName(widgetId)
    const attribution = widgetMcpAttribution(widgetId)
    const server = new LowLevelMcpServer(
      { name: serverName, version: app.getVersion() },
      { capabilities: { tools: {} } }
    )

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = await widgetBackendManager.listMcpTools(widgetId, binding.spaceId)
      return { tools }
    })

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolName = request.params.name
      const safeArgs = (request.params.arguments ?? {}) as Record<string, unknown>

      if (!widgetBackendManager.verifyMcpAccess(widgetId, binding.spaceId)) {
        return {
          content: [
            { type: 'text', text: `Widget MCP server ${attribution} was withdrawn or revoked.` }
          ],
          isError: true
        }
      }

      // Claude, Kiro and Antigravity already prompted for this call natively. Codex, Cursor and
      // delegate widget sessions must go through Kleron's approval gate here, never silently approved.
      const needsBridgeApproval =
        binding.widgetOnly === true || binding.brand === 'openai' || binding.brand === 'cursor'

      if (needsBridgeApproval) {
        const decisionFn = binding.widgetOnly
          ? binding.widgetDecision
          : this.toolContext(binding).requestDecision
        if (!decisionFn) {
          return {
            content: [
              {
                type: 'text',
                text: `Refused ${attribution} tool "${toolName}": no approval gate available.`
              }
            ],
            isError: true
          }
        }
        const gateCtx: KleronToolContext = {
          ...this.toolContext(binding),
          requestDecision: decisionFn
        }
        const mcpToolName = `mcp__${serverName}__${toolName}`
        const gate = await gateOr(
          gateCtx,
          mcpToolName,
          safeArgs,
          `Allow widget "${widgetName}" (${attribution}) to run ${toolName}?`
        )
        if ('error' in gate) return toCallToolResult(gate.error)
        if (!gate.allowed) {
          return toCallToolResult(declined(`run ${attribution} tool "${toolName}"`, gate.message))
        }

        // Re-check trust/enabled state after waiting on the user's decision.
        if (!widgetBackendManager.verifyMcpAccess(widgetId, binding.spaceId)) {
          return {
            content: [
              { type: 'text', text: `Widget MCP server ${attribution} was withdrawn or revoked.` }
            ],
            isError: true
          }
        }
      }

      try {
        const result = await widgetBackendManager.callMcpTool(
          widgetId,
          toolName,
          safeArgs,
          binding.spaceId
        )
        if (binding.brand === 'antigravity') {
          const text = (result.content ?? [])
            .map((c) => (c.type === 'text' ? c.text : ''))
            .filter(Boolean)
            .join('\n')
          this.recordRecentToolResult(binding.conversationId, toolName, safeArgs, {
            content: text,
            isError: result.isError === true
          })
        }
        return result
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        recordDiagnostic({
          level: 'warn',
          tag: 'widget-backend',
          msg: 'companion MCP tool call failed',
          data: { widgetId, spaceId: binding.spaceId ?? null, toolName, error: msg }
        })
        return {
          content: [{ type: 'text', text: `${attribution} tool "${toolName}" failed: ${msg}` }],
          isError: true
        }
      }
    })

    return server
  }

  private toolContext(binding: McpSessionBinding): KleronToolContext {
    return {
      conversationId: binding.conversationId,
      brand: binding.brand,
      projectRoot: binding.projectRoot,
      spaceRoot: binding.spaceRoot,
      hub: binding.hub,
      cwd: binding.cwd,
      emit: (partial) => this.emit(binding, partial),

      requestDecision: async (request) =>
        this.hasSession(binding.conversationId)
          ? requestKleronDecision({
              conversationId: binding.conversationId,
              sessionToken: binding.sessionToken,
              emit: (partial) => this.emit(binding, partial),
              request,
              detachable: true
            })
          : SESSION_GONE_DECISION
    }
  }
}

export const kleronMcpService = new KleronMcpService()
