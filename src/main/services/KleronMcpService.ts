// KleronMcpService — Kleron's internal MCP server (the agent bridge).
//
// Hosts a streamable-HTTP MCP endpoint on 127.0.0.1 that agent CLIs attach to
// EPHEMERALLY per spawn (Claude `--mcp-config`, Codex `-c mcp_servers.*` —
// nothing persisted to user/project agent configs). Each conversation gets a
// token-scoped URL so tool calls correlate to the right chat.
//
// Parity tools (kleron_ask_user, kleron_task_*) emit synthetic StreamEvents
// shaped exactly like Claude's native control-protocol events, so the existing
// renderer pipeline (ChatPermissionPrompt, task checklist) renders them with
// zero changes. Blocking tools hold their HTTP response open via the
// InteractionBroker until the user answers.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { randomUUID } from 'crypto'
import { mkdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { app } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { AgentBrand, KleronMcpEndpoint } from '../../shared/adapters/types'
import { getAdapter } from '../../shared/adapters'
import type { StreamEvent } from '../../shared/streamEvents'
import { broadcast } from './windowBroadcast'
import { settingsService } from './SettingsService'
import { InteractionDetachedError, kleronMcpInteractionBroker } from './KleronMcpInteractionBroker'
import type { PermissionDecision } from './ClaudeStreamSession'
import {
  KLERON_TOOLS,
  clearKleronToolConversation,
  kleronToolGateInput,
  nudgeBlocks,
  type KleronTool,
  type KleronToolContext
} from '../adapters/http-agentic/tools/kleronTools'
import type { ToolResult } from '../adapters/http-agentic/tools/coreTools'

const MCP_PATH_PREFIX = '/mcp/'
/**
 * Plain-HTTP gate route (not MCP): a CLI hook script POSTs its hook payload and
 * prints the reply. Token-scoped like `/mcp/`, but owned by whoever opened it
 * (`openGate`), not by a conversation binding.
 */
const GATE_PATH_PREFIX = '/gate/'

/** Answers one gate POST: the parsed JSON body in, the response body out. */
export type GateHandler = (payload: unknown) => string
/** Buffered synthetic events older than this are dropped at bind time. */
const BIND_BUFFER_MAX_AGE_MS = 10_000

export interface McpSessionBinding {
  sessionToken: string
  conversationId: string
  brand: AgentBrand
  agentLabel: string
  /** Spawn transport — decides whether native interaction tools can surface. */
  transport: 'one-shot' | 'stream-session'
  /** Routes synthetic StreamEvents; bound late for one-shot PTY spawns. */
  terminalId?: string
  /** Synthetic events emitted before the terminal was bound. */
  buffer: { event: StreamEvent; at: number }[]
  /** Temp --mcp-config file to delete on revoke (Claude shell-quoted spawns). */
  configFilePath?: string
  /**
   * Kanban card this chat is working, resolved from the D1 card↔worktree binding
   * (keyed by conversationId) and cached once found — the mapping is stable for
   * the session. Undefined until first resolved; absent for non-task chats.
   */
  boundTaskId?: string
  createdAt: number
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
  /**
   * Spawn transport. Native interaction tools (Claude's AskUserQuestion) only
   * flow on stream sessions — one-shot spawns get kleron_ask_user even for
   * brands with native tools. Defaults to 'one-shot'.
   */
  transport?: 'one-shot' | 'stream-session'
  /** Known upfront for stream sessions (`stream:<convId>`); bound later for one-shot tabs. */
  terminalId?: string
  /** Pre-write a temp --mcp-config JSON file (Claude one-shot shell-quoted spawns). */
  wantsConfigFile?: boolean
}

function slog(event: string, meta?: Record<string, unknown>): void {
  console.log(`[KleronMcp] ${JSON.stringify({ event, ts: Date.now(), ...meta })}`)
}

/** Convert a registry `ToolResult` (+ pre-formatted nudge blocks) into the MCP CallToolResult. */
function toCallToolResult(result: ToolResult, nudges: string[] = []): CallToolResult {
  const blocks: CallToolResult['content'] = [{ type: 'text', text: result.content }]
  // Images ride after the text payload — WS14-9's artifact screenshot is the
  // only producer today. This is the one channel that puts real pixels in front
  // of the model, so it is worth the extra block type on an otherwise
  // text-only surface.
  for (const image of result.images ?? []) {
    blocks.push({ type: 'image', data: image.base64, mimeType: image.mimeType })
  }
  // Each nudge rides as a SEPARATE text block so the tool's primary JSON payload
  // stays cleanly parseable. Blocks arrive pre-formatted (prefixed) from nudgeBlocks.
  if (!result.isError) for (const n of nudges) blocks.push({ type: 'text', text: n })
  return { content: blocks, ...(result.isError ? { isError: true } : {}) }
}

export class KleronMcpService {
  private server: Server | null = null
  private port = 0
  private starting: Promise<number> | null = null
  private bindings = new Map<string, McpSessionBinding>()
  /** Session tokens whose bridge has served at least one request. */
  private readonly seenTokens = new Set<string>()
  /** Callers waiting for a session's first request (see waitForFirstRequest). */
  private readonly firstRequestWaiters = new Map<string, Array<(seen: boolean) => void>>()

  private gates = new Map<string, GateHandler>()

  // ── Gates ─────────────────────────────────────────────────────────────────

  /**
   * Open a token-scoped gate route answered by `handler` — how a CLI hook
   * reaches a decision made in main (delegate shell policy). `close` revokes
   * it; a POST to a closed gate gets a 401, which the hook treats as a refusal.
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

  // ── Session lifecycle ─────────────────────────────────────────────────────

  async issueSession(opts: IssueSessionOpts): Promise<KleronMcpEndpoint> {
    const port = await this.ensureServer()
    const sessionToken = randomUUID()
    const binding: McpSessionBinding = {
      sessionToken,
      conversationId: opts.conversationId,
      brand: opts.brand,
      agentLabel: opts.agentLabel ?? opts.brand,
      transport: opts.transport ?? 'one-shot',
      terminalId: opts.terminalId,
      buffer: [],
      createdAt: Date.now()
    }
    this.bindings.set(sessionToken, binding)

    const url = `http://127.0.0.1:${port}${MCP_PATH_PREFIX}${sessionToken}`
    const endpoint: KleronMcpEndpoint = { url, port, sessionToken, bearerToken: sessionToken }

    if (opts.wantsConfigFile) {
      const dir = join(app.getPath('userData'), 'mcp')
      await mkdir(dir, { recursive: true })
      const filePath = join(dir, `kleron-${sessionToken}.json`)
      await writeFile(
        filePath,
        JSON.stringify({ mcpServers: { kleron: { type: 'http', url } } }),
        'utf-8'
      )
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

  /** Bind a late-arriving terminal id (one-shot tabs) and flush buffered events. */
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

  revoke(sessionToken: string): void {
    const binding = this.bindings.get(sessionToken)
    if (!binding) return
    this.bindings.delete(sessionToken)
    kleronMcpInteractionBroker.cancelBySessionToken(sessionToken)
    if (binding.configFilePath) void rm(binding.configFilePath, { force: true })
    slog('session-revoked', { conversationId: binding.conversationId })
    this.seenTokens.delete(sessionToken)
    const waiters = this.firstRequestWaiters.get(sessionToken)
    this.firstRequestWaiters.delete(sessionToken)
    for (const w of waiters ?? []) w(false)
  }

  /**
   * Resolve true once the bridge has served a request for `sessionToken` (at
   * once if it already has), or false after `timeoutMs` or on revoke. The
   * Antigravity warm-up uses this to learn that the language server has
   * connected to this session's MCP server.
   */
  waitForFirstRequest(sessionToken: string, timeoutMs: number): Promise<boolean> {
    if (this.seenTokens.has(sessionToken)) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      const finish = (seen: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const list = this.firstRequestWaiters.get(sessionToken)
        if (list) {
          const rest = list.filter((w) => w !== finish)
          if (rest.length) this.firstRequestWaiters.set(sessionToken, rest)
          else this.firstRequestWaiters.delete(sessionToken)
        }
        resolve(seen)
      }
      const timer = setTimeout(() => finish(false), timeoutMs)
      const list = this.firstRequestWaiters.get(sessionToken) ?? []
      list.push(finish)
      this.firstRequestWaiters.set(sessionToken, list)
    })
  }

  private noteRequest(sessionToken: string): void {
    if (this.seenTokens.has(sessionToken)) return
    this.seenTokens.add(sessionToken)
    const waiters = this.firstRequestWaiters.get(sessionToken)
    if (!waiters) return
    this.firstRequestWaiters.delete(sessionToken)
    for (const w of [...waiters]) w(true)
  }

  revokeByConversation(conversationId: string): void {
    for (const [token, binding] of this.bindings) {
      if (binding.conversationId === conversationId) this.revoke(token)
    }
    clearKleronToolConversation(conversationId)
  }

  /** Revoke sessions bound to a terminal — called when its process exits (one-shot spawns). */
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
    kleronMcpInteractionBroker.cancelAll()
    const server = this.server
    this.server = null
    this.starting = null
    this.port = 0
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        // closeAllConnections exists on Node 18+; severs kept-alive sockets.
        server.closeAllConnections?.()
      })
      slog('server-stopped')
    }
  }

  // ── HTTP server ───────────────────────────────────────────────────────────

  private ensureServer(): Promise<number> {
    if (this.server) return Promise.resolve(this.port)
    if (this.starting) return this.starting
    this.starting = new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleHttpRequest(req, res)
      })
      // Blocking parity tools hold responses open for up to the interaction
      // timeout — disable Node's default 5-minute request timeout.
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
        const reply = handler(await this.readJsonBody(req))
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply)
        return
      }
      if (!url.pathname.startsWith(MCP_PATH_PREFIX)) {
        res.writeHead(404).end()
        return
      }
      const token = url.pathname.slice(MCP_PATH_PREFIX.length)
      const binding = this.bindings.get(token)
      if (!binding) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unknown or revoked Kleron MCP session' }))
        return
      }
      // If the client sends a bearer token (Codex path), it must match.
      const auth = req.headers.authorization
      if (auth && auth !== `Bearer ${token}`) {
        res.writeHead(401).end()
        return
      }
      this.noteRequest(token)
      if (req.method !== 'POST') {
        // Stateless mode: no standalone SSE stream / session teardown.
        res.writeHead(405, { Allow: 'POST' }).end()
        return
      }

      const body = await this.readJsonBody(req)
      // Stateless per-request server+transport: no session map to clean up,
      // and a long-blocked tool call only ever ties up its own pair.
      const mcp = this.buildServerFor(binding)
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
    } catch (err) {
      slog('request-error', { error: String(err) })
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Internal MCP bridge error' }))
      }
    }
  }

  private readJsonBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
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

  // ── Synthetic StreamEvent emission ────────────────────────────────────────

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

  private interactionTimeoutMinutes(): number {
    try {
      return settingsService.get('agents.mcp.interactionTimeoutMinutes')
    } catch {
      return 30
    }
  }

  /**
   * Seconds a blocking tool call is held open before it is released back to the
   * agent. Every brand on this transport reaches us through an MCP SDK client
   * that calls tools without RequestOptions, so the call is abandoned at the
   * SDK default of 60s — this must stay under that or the response lands in a
   * request nobody is reading and the user's answer is lost.
   */
  private interactionAckSeconds(): number {
    try {
      return settingsService.get('agents.mcp.interactionAckSeconds')
    } catch {
      return 45
    }
  }

  // ── Tool registration (delegates to the shared KleronToolRegistry) ─────────

  /**
   * Build a fresh MCP server for a binding, registering each Kleron tool the
   * effective capabilities + transport + settings allow. The tool
   * IMPLEMENTATIONS live in the shared `KleronToolRegistry` (consumed identically
   * by the in-process http-agentic loop) — this only adapts each one onto the MCP
   * SDK: binding-derived context in, `{content,isError}` (+ lifecycle nudge) →
   * CallToolResult out. Gating is preserved exactly: ask_user only when not
   * natively interactive; task_* only for non-native brands; propose_plan only
   * for an emulated plan flow on a stream session; domain tools behind their
   * feature toggles.
   */
  private buildServerFor(binding: McpSessionBinding): McpServer {
    const mcp = new McpServer({ name: 'kleron', version: app.getVersion() })
    const adapter = getAdapter(binding.brand)
    const gateInput = kleronToolGateInput({
      nativeInteractionTools: adapter.capabilities.nativeInteractionTools,
      transport: binding.transport,
      planFlow: adapter.capabilities.planFlow,
      taskSource: adapter.capabilities.taskSource
    })
    const ctx = this.toolContext(binding)
    for (const tool of KLERON_TOOLS) {
      if (tool.gate(gateInput)) this.registerKleronTool(mcp, binding, ctx, tool)
    }
    return mcp
  }

  /** Adapt one registry tool onto the MCP server for a binding. */
  private registerKleronTool(
    mcp: McpServer,
    binding: McpSessionBinding,
    ctx: KleronToolContext,
    tool: KleronTool
  ): void {
    mcp.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.inputSchema },
      async (args: Record<string, unknown>) => {
        const result = await tool.handler(args ?? {}, ctx)
        const nudges = result.isError ? [] : nudgeBlocks(tool, binding.conversationId)
        return toCallToolResult(result, nudges)
      }
    )
  }

  /** The per-binding context the shared registry handlers run against. */
  private toolContext(binding: McpSessionBinding): KleronToolContext {
    return {
      conversationId: binding.conversationId,
      brand: binding.brand,
      emit: (partial) => this.emit(binding, partial),
      requestDecision: (req) => this.requestDecision(binding, req)
    }
  }

  /**
   * Emit a blocking permission/interaction card and await the user's decision.
   * Throws InteractionBusyError (no card) when the conversation already has a
   * live interaction. Throws on timeout/cancellation after broadcasting the
   * cancel so the renderer drops the dead card. Backs both the gated domain
   * writes and the structured interaction verbs (ask_user / propose_plan).
   *
   * Throws InteractionDetachedError once the ack window elapses — the card
   * stays up and no cancel is broadcast, because the user is still reading it.
   * The answer then comes back through `resolve()` reporting `detached`, and
   * the renderer replays it as a user turn.
   */
  private async requestDecision(
    binding: McpSessionBinding,
    req: { toolName: string; toolInput: Record<string, unknown>; message: string }
  ): Promise<PermissionDecision> {
    const requestId = kleronMcpInteractionBroker.nextRequestId()
    const dropCard = (): void => {
      broadcast('kleronMcp:interaction-cancelled', {
        conversationId: binding.conversationId,
        requestId
      })
    }
    // Claim the conversation slot BEFORE emitting the card. wait() throws
    // InteractionBusyError synchronously on conflict — no UI, no cancel broadcast.
    const pending = kleronMcpInteractionBroker.wait({
      requestId,
      conversationId: binding.conversationId,
      sessionToken: binding.sessionToken,
      toolName: req.toolName,
      timeoutMinutes: this.interactionTimeoutMinutes(),
      ackSeconds: this.interactionAckSeconds(),
      // Once detached, nothing is awaiting `pending` — the hard timeout would
      // otherwise leave a card on screen with no interaction behind it.
      onDetachedExpiry: dropCard
    })
    this.emit(binding, {
      type: 'agent:permission-request',
      message: req.message,
      permission: { requestId, toolName: req.toolName, toolInput: req.toolInput }
    })
    try {
      return await pending
    } catch (err) {
      if (!(err instanceof InteractionDetachedError)) dropCard()
      throw err
    }
  }
}

export const kleronMcpService = new KleronMcpService()
