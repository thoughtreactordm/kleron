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
import { requestKleronDecision } from './requestKleronDecision'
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
/**
 * Token-free MCP route: the session comes from `Authorization: Bearer` alone,
 * so a brand that sends the header (Codex) keeps the token off its argv.
 */
const MCP_HEADER_AUTH_PATH = '/mcp'
/** Path-token route for a Kleron-managed widget companion MCP server: `/mcp/<token>/widget/<widgetId>`. */
const WIDGET_MCP_PATH_RE = /^\/mcp\/([^/]+)\/widget\/([^/]+)$/
/** Header-auth route for a Kleron-managed widget companion MCP server: `/mcp/widget/<widgetId>`. */
const WIDGET_MCP_HEADER_PATH_RE = /^\/mcp\/widget\/([^/]+)$/
/** Per-session `--mcp-config` files are `<userData>/mcp/kleron-<token>.json`. */
const CONFIG_FILE_PREFIX = 'kleron-'
const CONFIG_FILE_SUFFIX = '.json'

function mcpConfigDir(): string {
  return join(app.getPath('userData'), 'mcp')
}

/**
 * Why a request is refused before any token is looked at, or null when it may
 * go on. The bridge only serves local agent CLIs. They name the loopback
 * address they were given and never send `Origin` (checked for Claude 2.x and
 * Codex 0.168). A browser always sends `Origin` on a POST, and a DNS-rebound
 * page carries its own host name, so either one is refused (WS38-4).
 */
export function refuseRequest(headers: IncomingHttpHeaders, port: number): string | null {
  if (headers.origin !== undefined) return 'origin'
  const host = headers.host?.toLowerCase()
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 'host'
  return null
}

/**
 * Plain-HTTP gate route (not MCP): a CLI hook script POSTs its hook payload and
 * prints the reply. Token-scoped like `/mcp/`, but owned by whoever opened it
 * (`openGate`), not by a conversation binding.
 */
const GATE_PATH_PREFIX = '/gate/'

/**
 * Upper bound on one request body to the bridge (MCP and gate paths). We pass
 * the body to the SDK pre-parsed, which skips its own 4 MiB check, so this is
 * the only limit. It guards against a runaway agent with a valid token
 * OOM-ing main with a single request. 64 MiB matches `MAX_EVENT_CHARS` in
 * StreamParserService: a tool call bigger than that couldn't get through the
 * agent's own stream, so no real `kleron_create_artifact` / `kleron_wiki_*`
 * payload is refused, with headroom for JSON escaping of large HTML.
 */
export const MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024

/** Same wording as the SDK's `requestBodyTooLargeMessage`. */
class RequestBodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Payload Too Large: Request body must not exceed ${maxBytes} bytes`)
  }
}

/**
 * Answers one gate POST: the parsed JSON body in, the response body out.
 * `wire` is the hook dialect the script named (`GATE_WIRE_HEADER`), when it did.
 */
export type GateHandler = (payload: unknown, wire: string | undefined) => string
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
  /** Temp --mcp-config file to delete on revoke (every Claude session). */
  configFilePath?: string
  /** The PM root this session's tools act on; unset → the window's open project (WS31-5). */
  projectRoot?: string
  /**
   * A chat's own space, pinned at issue (WS35-9): its tools act on it while
   * another space is visible. Unset for a Hub chat and a bound run.
   */
  spaceRoot?: string
  /** A Hub-scope chat (spec-hub H30), decided at issue with `spaceRoot`. */
  hub: boolean
  /**
   * Owning space id for scoping project-local widget MCP servers (WS55-7).
   * `null` for Hub chats (only global/dev widget MCP servers allowed).
   */
  spaceId: SpaceId | null
  /**
   * True for ephemeral delegate widget-only sessions: exposes ONLY scoped
   * widget companion MCP servers (never Kleron's chat tools) and requires
   * explicit `widgetDecision` approval on every tool call.
   */
  widgetOnly?: boolean
  /** Custom approval gate for delegate widget MCP tool calls. */
  widgetDecision?: KleronToolContext['requestDecision']
  /** The session's working directory (its worktree when bound). */
  cwd?: string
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
  /**
   * Pre-write a temp --mcp-config JSON file. Always done for Claude, whose
   * injection reads it; this asks for one for any other brand too.
   */
  wantsConfigFile?: boolean
  /** Bind the session's tools to this PM root instead of the window's project (WS31-5). */
  projectRoot?: string
  /** The session's working directory. */
  cwd?: string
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

/** One Kleron MCP tool result stashed for ACP agents that omit MCP output (`agy acp`). */
export interface RecentMcpToolResult {
  content: string
  truncated?: true
  isError: boolean
}

interface RecordedMcpResult extends RecentMcpToolResult {
  tool: string
  argsKey: string
}

/** Upper bound on unconsumed MCP tool results kept per conversation. */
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

/** Deterministic key for correlating an MCP call's args with an ACP `tool_call_update`. */
export function canonicalMcpArgs(args: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {}
  for (const key of Object.keys(args).sort()) {
    // agy injects `toolSummary` into its tool schema and echoes it in rawInput; Zod strips it.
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
  /**
   * MCP requests served per session token (WS31-19 tripwire): the first one
   * logs `session-consumed`, and `session-revoked` carries the final count,
   * so a declared-but-never-connected bridge (requests: 0) is visible in the
   * logs instead of silent. Keyed by token, cleared on revoke.
   */
  private mcpRequestCounts = new Map<string, number>()

  private gates = new Map<string, GateHandler>()
  /** Recent clipped Kleron tool results per conversation, for ACP agents that omit MCP outputs. */
  private recentResults = new Map<string, RecordedMcpResult[]>()
  /** The once-per-process sweep of crash-leftover config files. */
  private sweep: Promise<void> | null = null

  /**
   * Delete every `kleron-*.json` left in `<userData>/mcp`. Sessions live only
   * in memory, so any such file found at startup is left over from a crash or
   * a quit that didn't wait for `revoke`'s delete. Runs once per process;
   * `issueSession` awaits it before writing, so it never takes a live file.
   */
  sweepStaleConfigFiles(): Promise<void> {
    this.sweep ??= (async (): Promise<void> => {
      const dir = mcpConfigDir()
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        return // no dir yet: nothing to sweep
      }
      const stale = names.filter(
        (n) => n.startsWith(CONFIG_FILE_PREFIX) && n.endsWith(CONFIG_FILE_SUFFIX)
      )
      await Promise.all(
        stale.map((n) =>
          rm(join(dir, n), { force: true }).catch(() => {
            // force:true already tolerates a missing file; a stuck one is retried next launch
          })
        )
      )
      if (stale.length) slog('config-files-swept', { count: stale.length })
    })()
    return this.sweep
  }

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
      // Every brand's chat session comes through here, so this is the one pin.
      ...scope,
      spaceId,
      cwd: opts.cwd,
      buffer: [],
      createdAt: Date.now()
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
      console.info('[widget-backend] attached companion MCP servers to session', {
        conversationId: opts.conversationId,
        brand: opts.brand,
        spaceId: spaceId ?? null,
        widgetIds: widgetServers.map((w) => w.widgetId)
      })
    }

    // Claude always reads its server from a file: inline `--mcp-config` JSON
    // would put the token on the world-readable argv (WS38-4).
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
      // Owner-only, and `wx` refuses to follow anything already at the path.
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

  /**
   * Issue an ephemeral widget-only MCP bridge session for an eligible delegate
   * run (WS55-7). Exposes ONLY the active widget companion MCP servers visible
   * to `spaceId` (never Kleron's chat tools), and enforces explicit approval on
   * every tool invocation via `requestDecision`. Returns null when no widget
   * companion MCP servers are active for `spaceId`.
   */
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
      buffer: [],
      createdAt: Date.now()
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

    console.info('[widget-backend] attached companion MCP servers to delegate', {
      conversationId: opts.conversationId,
      brand: opts.brand,
      spaceId: opts.spaceId ?? null,
      widgetIds: widgetServers.map((w) => w.widgetId)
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

  /**
   * Count one served MCP request against its session (WS31-19): the first
   * logs `session-consumed` with the JSON-RPC method, so declared-vs-consumed
   * is observable per bridge instead of inferred from agent tool traffic.
   */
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

  revokeByConversation(conversationId: string): void {
    for (const [token, binding] of this.bindings) {
      if (binding.conversationId === conversationId) this.revoke(token)
    }
    this.recentResults.delete(conversationId)
    clearKleronToolConversation(conversationId)
  }

  /**
   * Stash a clipped Kleron MCP tool result for a conversation so an ACP
   * session whose agent omits MCP outputs (`agy acp`) can backfill its
   * `agent:tool-result` event and render rich Kleron tool cards.
   */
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
   * Consume the stashed Kleron MCP result for `(conversationId, tool, args)`.
   * Prefers an exact `(tool, args)` match (FIFO) so parallel calls to the same
   * tool with different arguments never swap; falls back to a tool-only match
   * only when a single pending entry exists for that tool.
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
    this.recentResults.clear()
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
        // Token-free route: the bearer header is the only credential.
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
      // On the path-token route a bearer header is optional, but must match.
      if (auth && auth !== `Bearer ${token}`) {
        res.writeHead(401).end()
        return
      }
      if (req.method !== 'POST') {
        // Stateless mode: no standalone SSE stream / session teardown.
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
      if (err instanceof RequestBodyTooLargeError) {
        slog('request-too-large', { path: req.url?.split('/')[1], maxBytes: err.maxBytes })
        if (!res.headersSent) {
          // Connection: close so Node drops the socket instead of draining
          // the rest of an oversized upload to keep it alive.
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

  /** Overridable so tests can exercise the cap without a 64 MiB upload. */
  private maxRequestBodyBytes = MAX_REQUEST_BODY_BYTES

  /**
   * Buffer and parse a JSON body, refusing anything over `maxRequestBodyBytes`
   * with a `RequestBodyTooLargeError`: up front on a declared Content-Length,
   * else as soon as the running byte count passes the cap. Later chunks are
   * dropped, never buffered.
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
          // surfaced: the rejection reaches the request handler's error path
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
      if (exposesKleronTool(tool, gateInput)) this.registerKleronTool(mcp, ctx, tool)
    }
    return mcp
  }

  /** Adapt one registry tool onto the MCP server for a binding's context. */
  private registerKleronTool(mcp: McpServer, ctx: KleronToolContext, tool: KleronTool): void {
    mcp.registerTool(
      tool.name,
      { description: toolDescription(tool), inputSchema: tool.inputSchema },
      async (args: Record<string, unknown>) => {
        const safeArgs = args ?? {}
        const result = await tool.handler(safeArgs, ctx)
        if (ctx.brand === 'antigravity') {
          this.recordRecentToolResult(ctx.conversationId, tool.name, safeArgs, result)
        }
        const nudges = result.isError ? [] : await nudgeBlocks(tool, ctx)
        return toCallToolResult(result, nudges)
      }
    )
  }

  /**
   * Serve a Kleron-managed widget companion MCP server over Streamable HTTP
   * (WS55-7). Re-verifies trust, kill switch, enabled state, and space scoping
   * on every request, and enforces Kleron's standard approval gate for brands
   * whose CLI does not interactively prompt (Codex, Cursor) and for delegate
   * widget sessions.
   */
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
      console.warn('[widget-backend] refused companion MCP request', {
        widgetId,
        spaceId: binding.spaceId ?? null,
        conversationId: binding.conversationId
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

      // Brands that prompt natively before calling external MCP servers (Claude
      // `can_use_tool`, Kiro/Antigravity ACP `session/request_permission`) already
      // gated this call. Codex, Cursor, and delegate widget sessions must go
      // through Kleron's standard approval gate here — never silently auto-approved.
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
        // surfaced: returned to the caller as an MCP tool error
        const msg = err instanceof Error ? err.message : String(err)
        console.warn('[widget-backend] companion MCP tool call failed', {
          widgetId,
          spaceId: binding.spaceId ?? null,
          toolName,
          error: msg
        })
        return {
          content: [{ type: 'text', text: `${attribution} tool "${toolName}" failed: ${msg}` }],
          isError: true
        }
      }
    })

    return server
  }

  /** The per-binding context the shared registry handlers run against. */
  private toolContext(binding: McpSessionBinding): KleronToolContext {
    return {
      conversationId: binding.conversationId,
      brand: binding.brand,
      projectRoot: binding.projectRoot,
      spaceRoot: binding.spaceRoot,
      hub: binding.hub,
      cwd: binding.cwd,
      emit: (partial) => this.emit(binding, partial),
      // Detachable: the agent's MCP client abandons a tool call at ~60s.
      requestDecision: (request) =>
        requestKleronDecision({
          conversationId: binding.conversationId,
          sessionToken: binding.sessionToken,
          emit: (partial) => this.emit(binding, partial),
          request,
          detachable: true
        })
    }
  }
}

export const kleronMcpService = new KleronMcpService()
