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
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { AgentBrand, KleronMcpEndpoint } from '../../shared/adapters/types'
import { getAdapter } from '../../shared/adapters'
import type { StreamEvent } from '../../shared/streamEvents'
import { broadcast } from './windowBroadcast'
import { settingsService } from './SettingsService'
import { kleronMcpInteractionBroker } from './KleronMcpInteractionBroker'
import { getCurrentProjectPath } from './projectState'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import type { PreviewSession } from '../../shared/preview/preview'
import { kanbanService } from './KanbanService'
import { getBindingForConversation } from './TaskWorktreeService'
import { TRIAGE_STATUS, type KanbanCard, type KanbanTriageKind } from '../../shared/kanban'
import { wikiService } from './WikiService'
import { workstreamService } from './WorkstreamService'

const MCP_PATH_PREFIX = '/mcp/'
/** Buffered synthetic events older than this are dropped at bind time. */
const BIND_BUFFER_MAX_AGE_MS = 10_000
const KLERON_OPEN_CARD_CHANNEL = 'kleron:open-card'
const KLERON_OPEN_DOC_CHANNEL = 'kleron:open-doc'
const KANBAN_STATUS_LIFECYCLE_HINT =
  'Use "blocked" when stuck and "in-review" after work is pushed.'
const KANBAN_TRIAGE_LIFECYCLE_HINT =
  'Use status:"triage" with triageKind "bug", "suggestion", or "human-verify".'
const KANBAN_DONE_LIFECYCLE_HINT =
  '"done" stays human-gated; agents need humanInstructed:true only when the user explicitly asked in-conversation.'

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

function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Standard "user declined a gated tool" result, optionally carrying feedback. */
function declined(action: string, message?: string): CallToolResult {
  return textResult(
    `The user declined to ${action}.${message ? ` Feedback: ${message}` : ''}`,
    true
  )
}

/** Trim a card to the fields worth echoing back to the agent after a write. */
function kanbanCardSummary(card: KanbanCard): Record<string, unknown> {
  return {
    taskId: card.taskId,
    title: card.title,
    status: card.status,
    priority: card.priority,
    labels: card.labels,
    order: card.order
  }
}

function validateTriageCardCreate(
  status: string | undefined,
  triageKind: KanbanTriageKind | undefined
): string | null {
  if (status === TRIAGE_STATUS && !triageKind) {
    return 'Triage cards require triageKind: "bug", "suggestion", or "human-verify".'
  }
  if (status !== TRIAGE_STATUS && triageKind) {
    return `triageKind is only allowed when status is "${TRIAGE_STATUS}". Omit it for board columns.`
  }
  return null
}

function validateDoneStatusChange(
  status: string | undefined,
  humanInstructed: boolean | undefined
): string | null {
  if (status !== 'done' || humanInstructed) return null
  return (
    'Agents cannot set status to "done" without humanInstructed:true. Legitimate done paths: ' +
    'Kleron merge automation after a verified merge, a human drag in the UI, or ' +
    'humanInstructed:true only when the user asked in-conversation.'
  )
}

/**
 * When the effective `forceAssignment` is on, every card must belong to a
 * workstream. Returns an instructive error (listing the existing streams) when a
 * create omits `workstream`, so the agent assigns one or mints a new stream via
 * `kleron_workstream_create` instead of silently creating an unassigned card.
 */
function validateForceAssignment(workstream: string | undefined): string | null {
  if (workstream?.trim()) return null
  let forceAssignment = false
  let streams: { tag: string; name: string }[] = []
  try {
    // The feature toggle gates enforcement — when workstreams are off, cards
    // are never forced to belong to one (matches the renderer + tool gating).
    if (!settingsService.get('workstreams.enabled')) return null
    const snapshot = workstreamService.getSnapshot()
    forceAssignment = snapshot.config.forceAssignment
    streams = snapshot.workstreams.map((w) => ({ tag: w.tag, name: w.name }))
  } catch {
    // No project open / unreadable registry — let the create path surface that.
    return null
  }
  if (!forceAssignment) return null
  const existing = streams.length
    ? `Existing workstreams: ${streams.map((w) => `${w.tag} (${w.name})`).join(', ')}.`
    : 'No workstreams exist yet.'
  return (
    'Workstream assignment is required: every card must belong to a workstream. ' +
    `Pass "workstream" with one of the existing tags, or create a new one via ` +
    `kleron_workstream_create first. ${existing}`
  )
}

export class KleronMcpService {
  private server: Server | null = null
  private port = 0
  private starting: Promise<number> | null = null
  private bindings = new Map<string, McpSessionBinding>()
  /** Sequential task ids per conversation — mirrors the chat store's "Nth TaskCreate is id N". */
  private taskCounters = new Map<string, number>()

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
  }

  revokeByConversation(conversationId: string): void {
    for (const [token, binding] of this.bindings) {
      if (binding.conversationId === conversationId) this.revoke(token)
    }
    this.taskCounters.delete(conversationId)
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

  // ── Tool registration ─────────────────────────────────────────────────────

  private buildServerFor(binding: McpSessionBinding): McpServer {
    const mcp = new McpServer({ name: 'kleron', version: app.getVersion() })
    const adapter = getAdapter(binding.brand)

    // Parity tools. Native interaction tools (Claude's AskUserQuestion) only
    // surface over the stream-session control protocol — one-shot spawns get
    // kleron_ask_user even for brands with native tools. Task tools stay
    // native-only for Claude (TaskCreate/TaskUpdate work headless and already
    // drive the checklist; a parallel kleron counter would double-count).
    const nativeInteractive =
      adapter.capabilities.nativeInteractionTools && binding.transport === 'stream-session'
    if (!nativeInteractive) {
      this.registerAskUser(mcp, binding)
    }
    if (!adapter.capabilities.nativeInteractionTools) {
      this.registerTaskTools(mcp, binding)
    }
    // Emulated plan flow (Codex): the blocking plan-approval tool. Claude's
    // plan flow is CLI-native (ExitPlanMode over the control protocol), so it
    // never gets this — only `planFlow: 'emulated'` brands do.
    if (
      adapter.capabilities.planFlow === 'emulated' &&
      this.planFlowEnabled() &&
      binding.transport === 'stream-session'
    ) {
      this.registerProposePlan(mcp, binding)
    }
    this.registerReportProgress(mcp, binding)
    // Domain tools — available to every brand (Claude included, which otherwise
    // gets no parity tools on stream sessions). Writes go through the gated
    // broker path + always-allow; the read-only status tool runs unprompted.
    this.registerPreviewTools(mcp, binding)
    if (this.kanbanEnabled()) {
      this.registerKanbanTools(mcp, binding)
      if (this.workstreamsEnabled()) {
        this.registerWorkstreamTools(mcp, binding)
      }
    }
    if (this.wikiEnabled()) {
      this.registerWikiTools(mcp, binding)
    }

    return mcp
  }

  private kanbanEnabled(): boolean {
    try {
      return settingsService.get('kanban.enabled')
    } catch {
      return true
    }
  }

  private workstreamsEnabled(): boolean {
    try {
      return settingsService.get('workstreams.enabled')
    } catch {
      return false
    }
  }

  private wikiEnabled(): boolean {
    try {
      return settingsService.get('wiki.enabled')
    } catch {
      return true
    }
  }

  /**
   * Gated-blocking approval for a state-mutating domain tool: surface the real
   * tool name as a permission card and block until the user decides. The
   * renderer auto-allows tools listed in `agents.mcp.alwaysAllow` (and in Auto
   * mode) without showing a card. Throws on timeout/cancellation.
   */
  private async gatedApproval(
    binding: McpSessionBinding,
    toolName: string,
    toolInput: Record<string, unknown>,
    message: string
  ): Promise<{ allowed: boolean; message?: string }> {
    const requestId = kleronMcpInteractionBroker.nextRequestId()
    this.emit(binding, {
      type: 'agent:permission-request',
      message,
      permission: { requestId, toolName, toolInput }
    })
    try {
      const decision = await kleronMcpInteractionBroker.wait({
        requestId,
        conversationId: binding.conversationId,
        sessionToken: binding.sessionToken,
        toolName,
        timeoutMinutes: this.interactionTimeoutMinutes()
      })
      return { allowed: decision.behavior === 'allow', message: decision.message }
    } catch (err) {
      broadcast('kleronMcp:interaction-cancelled', {
        conversationId: binding.conversationId,
        requestId
      })
      throw err
    }
  }

  /** Live preview sessions scoped to the open project (or all if none open). */
  private previewSessionsForProject(): PreviewSession[] {
    const projectRoot = getCurrentProjectPath()
    const sessions = getPreviewSessionManager().list()
    return projectRoot ? sessions.filter((s) => s.projectRoot === projectRoot) : sessions
  }

  private registerPreviewTools(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_preview_status',
      {
        description:
          "Check whether a live preview (dev server) is running for the user's project. " +
          'Returns the running state and the localhost URL when available.',
        inputSchema: {}
      },
      async () => {
        const sessions = this.previewSessionsForProject()
        const live = sessions.find((s) => s.status === 'ready' || s.status === 'starting')
        return textResult(
          JSON.stringify({
            running: !!live,
            status: live?.status ?? sessions[0]?.status ?? 'idle',
            url: live?.url ?? null,
            sessionCount: sessions.length
          })
        )
      }
    )

    mcp.registerTool(
      'kleron_preview_start',
      {
        description:
          "Start (or resume) the live preview dev server for the user's project and return its " +
          'localhost URL. Requires user approval. Use after making changes the user should see running.',
        inputSchema: {}
      },
      async () => {
        const projectRoot = getCurrentProjectPath()
        if (!projectRoot) return textResult('No project is open in Kleron.', true)

        let gate: { allowed: boolean; message?: string }
        try {
          gate = await this.gatedApproval(
            binding,
            'kleron_preview_start',
            { projectRoot },
            'Agent wants to start the live preview'
          )
        } catch (err) {
          return textResult(err instanceof Error ? err.message : String(err), true)
        }
        if (!gate.allowed) {
          return textResult(
            `The user declined to start the preview.${gate.message ? ` Feedback: ${gate.message}` : ''}`,
            true
          )
        }

        const manager = getPreviewSessionManager()
        try {
          let session = this.previewSessionsForProject().find((s) => s.status !== 'crashed')
          if (!session) {
            const support = await manager.detectSupport(projectRoot)
            if (!support.devCommand) {
              return textResult(
                'No dev command could be detected for this project — start the preview from the Kleron UI first.',
                true
              )
            }
            session = manager.create({
              worktreeId: `kleron-mcp-${binding.conversationId}`,
              projectRoot,
              devCommand: support.devCommand,
              projectSupport: support
            })
          }
          const started = await manager.start(session.id)
          return textResult(
            JSON.stringify({ url: started.url, status: started.status, sessionId: started.id })
          )
        } catch (err) {
          return textResult(
            `Failed to start preview: ${err instanceof Error ? err.message : String(err)}`,
            true
          )
        }
      }
    )

    mcp.registerTool(
      'kleron_preview_stop',
      {
        description:
          "Stop the running live preview dev server(s) for the user's project. Requires user approval.",
        inputSchema: {}
      },
      async () => {
        const sessions = this.previewSessionsForProject()
        if (sessions.length === 0) return textResult(JSON.stringify({ stopped: 0 }))

        let gate: { allowed: boolean; message?: string }
        try {
          gate = await this.gatedApproval(
            binding,
            'kleron_preview_stop',
            { sessions: sessions.length },
            'Agent wants to stop the live preview'
          )
        } catch (err) {
          return textResult(err instanceof Error ? err.message : String(err), true)
        }
        if (!gate.allowed) {
          return textResult(
            `The user declined to stop the preview.${gate.message ? ` Feedback: ${gate.message}` : ''}`,
            true
          )
        }

        const manager = getPreviewSessionManager()
        let stopped = 0
        for (const s of sessions) {
          try {
            await manager.stop(s.id)
            stopped++
          } catch {
            // best-effort — report what we managed to stop
          }
        }
        return textResult(JSON.stringify({ stopped }))
      }
    )
  }

  private planFlowEnabled(): boolean {
    try {
      return settingsService.get('agents.planFlow.enabled')
    } catch {
      return true
    }
  }

  /**
   * Resolve the kanban card this chat session is working, via the D1
   * card↔worktree binding (keyed by conversationId). Cached once found — the
   * taskId mapping is stable for the session (the card's *status* is not, so
   * callers re-read the card). Returns null for non-task chats. Retries until a
   * binding exists, so an early tool call before kickoff finishes binding still
   * resolves on a later call.
   */
  private resolveBoundTaskId(binding: McpSessionBinding): string | null {
    if (binding.boundTaskId) return binding.boundTaskId
    try {
      const projectPath = getCurrentProjectPath()
      if (!projectPath) return null
      const bound = getBindingForConversation(projectPath, binding.conversationId)
      if (bound) binding.boundTaskId = bound.taskId
      return bound?.taskId ?? null
    } catch {
      return null
    }
  }

  /** The bound card, freshly read, or null when this chat isn't working a card. */
  private boundCard(binding: McpSessionBinding): KanbanCard | null {
    const taskId = this.resolveBoundTaskId(binding)
    if (!taskId) return null
    try {
      return kanbanService.getCard(taskId)
    } catch {
      return null
    }
  }

  /**
   * A one-line lifecycle reminder for the bound card, keyed off its current
   * status. Piggybacks on tool results the agent already reads (board/card reads,
   * progress notes) so the kickoff lifecycle rules stay salient as the transcript
   * grows — instead of decaying in the first-message preamble. Null for non-task
   * chats and terminal states (done) where there's nothing left to nudge.
   */
  private lifecycleNudge(binding: McpSessionBinding): string | null {
    const card = this.boundCard(binding)
    if (!card) return null
    const ref = card.workstreamId || card.taskId
    switch (card.status) {
      case 'in-progress':
        return (
          `You're working card ${ref} ("${card.title}"). When your branch is pushed, call ` +
          `kleron_task_in_review to move it to In Review — never set it Done yourself. ` +
          `If you get stuck, call kleron_task_blocked with a reason.`
        )
      case 'in-review':
        return `Card ${ref} is In Review awaiting human sign-off — no further board action needed.`
      case 'blocked':
        return `Card ${ref} is Blocked. Once unblocked, move it back to In Progress with kleron_kanban_move_card.`
      case 'done':
        return null
      default:
        return (
          `Heads up: you're working card ${ref} ("${card.title}") but it's still in ` +
          `"${card.status}". Move it to In Progress with kleron_kanban_move_card while you work it.`
        )
    }
  }

  /**
   * Append the lifecycle nudge (when there is one) as a second text block, so the
   * tool's primary JSON payload stays cleanly parseable. Skipped on error results.
   */
  private withNudge(binding: McpSessionBinding, result: CallToolResult): CallToolResult {
    if (result.isError) return result
    const nudge = this.lifecycleNudge(binding)
    if (!nudge) return result
    return {
      ...result,
      content: [...result.content, { type: 'text', text: `[Kleron lifecycle] ${nudge}` }]
    }
  }

  /**
   * Kanban domain tools over the project's `.kleron/` store. Reads
   * (get_board/list_cards/get_card) are auto-allowed; writes
   * (create/update/move/delete_card) go through the gated broker + always-allow,
   * exactly like the preview tools. Handlers call KanbanService directly in main
   * — it resolves paths against the open project root, never the agent cwd.
   */
  private registerKanbanTools(mcp: McpServer, binding: McpSessionBinding): void {
    const priorityEnum = z.enum(['none', 'low', 'medium', 'high', 'urgent'])
    const triageKindEnum = z.enum(['bug', 'suggestion', 'human-verify'])
    const effortEnum = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])

    mcp.registerTool(
      'kleron_kanban_get_board',
      {
        description:
          "Read the user's Kleron kanban board: its columns and every card. Returns null when " +
          'no board has been created yet. Use this to understand the current state before making changes.',
        inputSchema: {}
      },
      async () => {
        try {
          return this.withNudge(binding, textResult(JSON.stringify(kanbanService.getBoard())))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_list_cards',
      {
        description:
          'List kanban cards, optionally filtered to a single column (status). Returns cards ' +
          'sorted by column then position.',
        inputSchema: {
          status: z
            .string()
            .optional()
            .describe('Column id to filter by (e.g. "todo" or "triage"). Omit to list all cards.')
        }
      },
      async ({ status }) => {
        try {
          return this.withNudge(
            binding,
            textResult(JSON.stringify(kanbanService.listCards(status ? { status } : undefined)))
          )
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_get_card',
      {
        description: 'Read a single kanban card by its taskId. Returns null if not found.',
        inputSchema: {
          taskId: z.string().describe('The ULID taskId of the card')
        }
      },
      async ({ taskId }) => {
        try {
          return this.withNudge(binding, textResult(JSON.stringify(kanbanService.getCard(taskId))))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_create_card',
      {
        description: `Create a kanban card. ${KANBAN_TRIAGE_LIFECYCLE_HINT} Requires user approval.`,
        inputSchema: {
          title: z.string().describe('Card title (required)'),
          status: z
            .string()
            .optional()
            .describe('Column id, or "triage" for an off-board triage card'),
          triageKind: triageKindEnum
            .optional()
            .describe('Required when status is "triage": "bug", "suggestion", or "human-verify"'),
          priority: priorityEnum.optional().describe('Card priority (defaults to "none")'),
          labels: z.array(z.string()).optional().describe('Freeform labels'),
          workstream: z
            .string()
            .optional()
            .describe(
              'Workstream tag to assign (e.g. "WA"); allocates a static id from that stream'
            ),
          workstreamDependsOn: z
            .array(z.string())
            .optional()
            .describe('Workstream tags this card depends on'),
          dependsOn: z
            .array(z.string())
            .optional()
            .describe('taskIds of other cards this card depends on / is blocked by'),
          agent: z
            .string()
            .optional()
            .describe('Preferred kickoff agent id from the catalog (e.g. "claude-opus-4.8")'),
          effort: effortEnum.optional().describe('Preferred reasoning effort for kickoff'),
          body: z.string().optional().describe('Markdown description / body of the card')
        }
      },
      async ({
        title,
        status,
        triageKind,
        priority,
        labels,
        workstream,
        workstreamDependsOn,
        dependsOn,
        agent,
        effort,
        body
      }) => {
        const validationError = validateTriageCardCreate(status, triageKind)
        if (validationError) return textResult(validationError, true)
        const forceError = validateForceAssignment(workstream)
        if (forceError) return textResult(forceError, true)
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_create_card',
          { title, status, triageKind, workstream },
          `Agent wants to create a card: "${title}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('create the card', gate.message)
        try {
          const card = kanbanService.createCard({
            title,
            status,
            triageKind,
            priority,
            labels,
            workstream,
            workstreamDependsOn,
            dependsOn,
            agent,
            effort,
            body
          })
          return textResult(JSON.stringify(kanbanCardSummary(card)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_update_card',
      {
        description:
          `Update fields on a kanban card. ${KANBAN_STATUS_LIFECYCLE_HINT} ` +
          `${KANBAN_DONE_LIFECYCLE_HINT} Requires user approval.`,
        inputSchema: {
          taskId: z.string().describe('The ULID taskId of the card to update'),
          title: z.string().optional(),
          status: z
            .string()
            .optional()
            .describe(
              'Move the card to this column id; use "blocked" when stuck, "in-review" after push, and "done" only with humanInstructed:true'
            ),
          priority: priorityEnum.optional(),
          labels: z.array(z.string()).optional(),
          workstream: z
            .string()
            .optional()
            .describe('Reassign the workstream tag (re-sequences the static id); "" clears it'),
          workstreamDependsOn: z
            .array(z.string())
            .optional()
            .describe('Replace the workstream tags this card depends on'),
          dependsOn: z
            .array(z.string())
            .optional()
            .describe('Replace the taskIds of cards this card depends on / is blocked by'),
          agent: z
            .string()
            .optional()
            .describe('Preferred kickoff agent id from the catalog; "" clears it'),
          effort: effortEnum.optional().describe('Preferred reasoning effort for kickoff'),
          body: z.string().optional().describe('Replace the markdown body'),
          order: z.number().optional().describe('Position within the column'),
          humanInstructed: z
            .boolean()
            .optional()
            .describe('Required for status:"done" only when the user asked in-conversation')
        }
      },
      async ({
        taskId,
        title,
        status,
        priority,
        labels,
        workstream,
        workstreamDependsOn,
        dependsOn,
        agent,
        effort,
        body,
        order,
        humanInstructed
      }) => {
        const validationError = validateDoneStatusChange(status, humanInstructed)
        if (validationError) return textResult(validationError, true)
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_update_card',
          { taskId, status, workstream, humanInstructed },
          'Agent wants to update a kanban card'
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('update the card', gate.message)
        try {
          const card = kanbanService.updateCard(taskId, {
            title,
            status,
            priority,
            labels,
            ...(workstream !== undefined ? { workstream } : {}),
            ...(workstreamDependsOn !== undefined ? { workstreamDependsOn } : {}),
            ...(dependsOn !== undefined ? { dependsOn } : {}),
            ...(agent !== undefined ? { agent } : {}),
            ...(effort !== undefined ? { effort } : {}),
            body,
            order
          })
          return textResult(JSON.stringify(kanbanCardSummary(card)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_move_card',
      {
        description:
          `Move a kanban card to a different column. ${KANBAN_STATUS_LIFECYCLE_HINT} ` +
          `${KANBAN_DONE_LIFECYCLE_HINT} Requires user approval.`,
        inputSchema: {
          taskId: z.string().describe('The ULID taskId of the card to move'),
          status: z
            .string()
            .describe(
              'Destination column id; use "blocked" when stuck, "in-review" after push, and "done" only with humanInstructed:true'
            ),
          order: z.number().optional().describe('Position within the destination column'),
          humanInstructed: z
            .boolean()
            .optional()
            .describe('Required for status:"done" only when the user asked in-conversation')
        }
      },
      async ({ taskId, status, order, humanInstructed }) => {
        const validationError = validateDoneStatusChange(status, humanInstructed)
        if (validationError) return textResult(validationError, true)
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_move_card',
          { taskId, status, humanInstructed },
          `Agent wants to move a card to "${status}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('move the card', gate.message)
        try {
          const card = kanbanService.moveCard(taskId, status, order)
          return textResult(JSON.stringify(kanbanCardSummary(card)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_kanban_delete_card',
      {
        description:
          'Delete a kanban card by its taskId. Requires user approval. Returns whether a card was removed.',
        inputSchema: {
          taskId: z.string().describe('The ULID taskId of the card to delete')
        }
      },
      async ({ taskId }) => {
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_delete_card',
          { taskId },
          'Agent wants to delete a kanban card'
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('delete the card', gate.message)
        try {
          return textResult(JSON.stringify({ deleted: kanbanService.deleteCard(taskId) }))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_open_card',
      {
        description:
          'Focus the Kanban panel and highlight a card in the UI. Until richer navigation lands, ' +
          'this primarily brings the board forward. Requires user approval.',
        inputSchema: {
          taskId: z.string().describe('The ULID taskId of the card to surface in the UI')
        }
      },
      async ({ taskId }) => {
        let card: KanbanCard | null
        try {
          card = kanbanService.getCard(taskId)
        } catch (err) {
          return textResult(errMessage(err), true)
        }
        if (!card) {
          return textResult(`No card found with taskId "${taskId}".`, true)
        }

        const gate = await this.gateOr(
          binding,
          'kleron_open_card',
          { taskId },
          `Agent wants to open the kanban card "${card.title}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('open the card', gate.message)

        broadcast(KLERON_OPEN_CARD_CHANNEL, { taskId })
        slog('open-card-broadcast', {
          conversationId: binding.conversationId,
          taskId
        })
        return textResult(
          JSON.stringify({
            taskId,
            title: card.title,
            channel: KLERON_OPEN_CARD_CHANNEL,
            highlightRequested: true
          })
        )
      }
    )

    this.registerCardLifecycleTools(mcp, binding)
  }

  /**
   * Card-bound lifecycle tools (D1 card-awareness). These resolve the card from
   * the session's worktree binding, so the agent never has to echo a taskId — the
   * top source of missed and mis-targeted status moves. `kleron_task_status` is
   * the zero-arg reader; `kleron_task_in_review` and `kleron_task_blocked` are the
   * two transitions agents most often forget. All act ONLY on the bound card and
   * gate through the same broker identity as `kleron_kanban_move_card`, so an
   * existing always-allow for moves covers them too.
   */
  private registerCardLifecycleTools(mcp: McpServer, binding: McpSessionBinding): void {
    const noCardError =
      'This chat is not linked to a kanban card, so there is no card to move. Use ' +
      'kleron_kanban_move_card with an explicit taskId instead.'

    mcp.registerTool(
      'kleron_task_status',
      {
        description:
          'Read the status of the kanban card THIS chat is working — resolved from the worktree ' +
          'binding, so no taskId is needed. Returns { bound: false } when this chat is not linked ' +
          'to a card.',
        inputSchema: {}
      },
      async () => {
        const card = this.boundCard(binding)
        if (!card) {
          return textResult(
            JSON.stringify({
              bound: false,
              message:
                'This chat is not linked to a kanban card. Use kleron_kanban_get_card with an explicit taskId instead.'
            })
          )
        }
        return textResult(JSON.stringify({ bound: true, ...kanbanCardSummary(card) }))
      }
    )

    mcp.registerTool(
      'kleron_task_in_review',
      {
        description:
          'Move the card THIS chat is working to In Review — call it right after you push your ' +
          'branch. No taskId needed (resolved from the worktree binding). Never marks a card Done. ' +
          'Requires user approval.',
        inputSchema: {}
      },
      async () => {
        const taskId = this.resolveBoundTaskId(binding)
        if (!taskId) return textResult(noCardError, true)
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_move_card',
          { taskId, status: 'in-review' },
          'Agent wants to move its card to In Review'
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('move the card to In Review', gate.message)
        try {
          return textResult(
            JSON.stringify(kanbanCardSummary(kanbanService.moveCard(taskId, 'in-review')))
          )
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_task_blocked',
      {
        description:
          'Move the card THIS chat is working to Blocked when you hit a blocker you cannot resolve, ' +
          'and surface the reason to the user in chat. No taskId needed (resolved from the worktree ' +
          'binding). Requires user approval.',
        inputSchema: {
          reason: z.string().describe('Short explanation of what is blocking the work')
        }
      },
      async ({ reason }) => {
        const taskId = this.resolveBoundTaskId(binding)
        if (!taskId) return textResult(noCardError, true)
        const gate = await this.gateOr(
          binding,
          'kleron_kanban_move_card',
          { taskId, status: 'blocked', reason },
          `Agent is blocked: ${reason}`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('move the card to Blocked', gate.message)
        try {
          const card = kanbanService.moveCard(taskId, 'blocked')
          // Surface *why* in the chat transcript so the user can unblock it.
          this.emit(binding, {
            type: 'agent:reasoning',
            message: `Blocked: ${reason}`,
            content: `Blocked: ${reason}`
          })
          return textResult(JSON.stringify(kanbanCardSummary(card)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )
  }

  /**
   * Wiki domain tools over the project's `.kleron/wiki/` vault. Reads
   * (wiki_read/wiki_list/wiki_search) are auto-allowed; writes (wiki_create/wiki_update)
   * and navigation (open_doc) go through the gated broker. Path confinement is
   * enforced inside WikiService — no duplicate checks needed here.
   */
  private registerWikiTools(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_wiki_list',
      {
        description:
          'List all wiki documents in the `.kleron/wiki/` vault. Returns an empty array when no vault exists yet.',
        inputSchema: {}
      },
      async () => {
        try {
          return textResult(JSON.stringify(wikiService.list()))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_wiki_read',
      {
        description:
          'Read a single wiki document by its vault-relative name (without the `.md` extension). Returns null when not found.',
        inputSchema: {
          name: z
            .string()
            .describe('Vault-relative document name, e.g. "architecture" or "notes/setup"')
        }
      },
      async ({ name }) => {
        try {
          return textResult(JSON.stringify(wikiService.read(name)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_wiki_search',
      {
        description:
          'Search wiki documents and board cards by title and content. Returns scored results.',
        inputSchema: {
          query: z.string().describe('Search query')
        }
      },
      async ({ query }) => {
        try {
          return textResult(JSON.stringify(wikiService.search(query)))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_wiki_create',
      {
        description:
          'Create a new wiki document in the vault. The vault is created lazily on first write. Requires user approval.',
        inputSchema: {
          title: z.string().describe('Document title (required)'),
          name: z
            .string()
            .optional()
            .describe('Explicit vault-relative name/slug. Derived from title when omitted.'),
          body: z.string().optional().describe('Initial markdown body')
        }
      },
      async ({ title, name, body }) => {
        const gate = await this.gateOr(
          binding,
          'kleron_wiki_create',
          { title, name },
          `Agent wants to create wiki doc: "${title}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('create the wiki doc', gate.message)
        try {
          const doc = wikiService.create({ title, name, body })
          return textResult(JSON.stringify(doc))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_wiki_update',
      {
        description:
          'Update the title or body of an existing wiki document. The filename is immutable so wikilinks stay valid. Requires user approval.',
        inputSchema: {
          name: z.string().describe('Vault-relative document name (immutable identifier)'),
          title: z.string().optional().describe('New document title'),
          body: z.string().optional().describe('Replacement markdown body')
        }
      },
      async ({ name, title, body }) => {
        const gate = await this.gateOr(
          binding,
          'kleron_wiki_update',
          { name },
          `Agent wants to update wiki doc: "${name}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('update the wiki doc', gate.message)
        try {
          const doc = wikiService.update(name, { title, body })
          return textResult(JSON.stringify(doc))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_open_doc',
      {
        description:
          'Focus the Wiki panel and open a document in the UI. Falls back to a plain file-open until the Wiki panel ships. Requires user approval.',
        inputSchema: {
          path: z.string().describe('Vault-relative document name to open in the UI')
        }
      },
      async ({ path: docPath }) => {
        const gate = await this.gateOr(
          binding,
          'kleron_open_doc',
          { path: docPath },
          `Agent wants to open wiki doc: "${docPath}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('open the wiki doc', gate.message)

        broadcast(KLERON_OPEN_DOC_CHANNEL, { path: docPath })
        slog('open-doc-broadcast', {
          conversationId: binding.conversationId,
          path: docPath
        })
        return textResult(
          JSON.stringify({
            path: docPath,
            channel: KLERON_OPEN_DOC_CHANNEL,
            openRequested: true
          })
        )
      }
    )
  }

  /**
   * Workstream registry tools over `.kleron/workstreams.json`. The list tool is
   * auto-allowed (read-only, like the wiki/kanban readers); create + update go
   * through the gated broker + always-allow. `kleron_workstream_create` mirrors
   * the kanban `humanInstructed` pattern: an auto-fallback minting (the agent
   * inventing a stream) still gets the normal gated approval, while
   * `humanInstructed:true` (the user asked in-conversation) skips a redundant
   * per-stream prompt and uses a single standard approval.
   */
  private registerWorkstreamTools(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_workstream_list',
      {
        description:
          'List the workstreams (higher-order card groupings) plus the effective config ' +
          '(type name, tag prefix, numbering model, forceAssignment). Returns the registry snapshot.',
        inputSchema: {}
      },
      async () => {
        try {
          return textResult(JSON.stringify(workstreamService.getSnapshot()))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_workstream_create',
      {
        description:
          'Create a workstream. The tag is auto-generated from the numbering model unless one is ' +
          'supplied. Set humanInstructed:true only when the user explicitly asked for this stream ' +
          'in-conversation. Requires user approval.',
        inputSchema: {
          name: z.string().describe('Workstream name (required)'),
          tag: z
            .string()
            .optional()
            .describe('Explicit tag (e.g. a decimal minor "W2.4"); auto-generated when omitted'),
          description: z.string().optional(),
          color: z.string().optional().describe('Nuxt UI color token (e.g. "blue")'),
          dependsOn: z
            .array(z.string())
            .optional()
            .describe('Workstream tags this workstream depends on'),
          humanInstructed: z
            .boolean()
            .optional()
            .describe(
              'True only when the user explicitly asked to create this workstream in-conversation'
            )
        }
      },
      async ({ name, tag, description, color, dependsOn, humanInstructed }) => {
        // Auto-fallback minting (the agent inventing a stream) and an explicit
        // user request both surface a single standard approval card; the
        // humanInstructed flag is carried through to the card so the renderer /
        // always-allow can distinguish them.
        const gate = await this.gateOr(
          binding,
          'kleron_workstream_create',
          { name, tag, humanInstructed: !!humanInstructed },
          humanInstructed
            ? `Agent wants to create the workstream the user asked for: "${name}"`
            : `Agent wants to create a new workstream: "${name}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('create the workstream', gate.message)
        try {
          const ws = workstreamService.createWorkstream({
            name,
            tag,
            description,
            color,
            dependsOn
          })
          return textResult(JSON.stringify(ws))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )

    mcp.registerTool(
      'kleron_workstream_update',
      {
        description:
          'Update fields on a workstream (the tag is immutable). Requires user approval.',
        inputSchema: {
          tag: z.string().describe('The tag of the workstream to update (immutable identifier)'),
          name: z.string().optional(),
          description: z.string().optional(),
          color: z.string().optional().describe('Nuxt UI color token'),
          order: z.number().optional().describe('Display order'),
          dependsOn: z
            .array(z.string())
            .optional()
            .describe('Replace the workstream tags this workstream depends on')
        }
      },
      async ({ tag, name, description, color, order, dependsOn }) => {
        const gate = await this.gateOr(
          binding,
          'kleron_workstream_update',
          { tag },
          `Agent wants to update the workstream "${tag}"`
        )
        if ('error' in gate) return gate.error
        if (!gate.allowed) return declined('update the workstream', gate.message)
        try {
          const ws = workstreamService.updateWorkstream(tag, {
            ...(name !== undefined ? { name } : {}),
            ...(description !== undefined ? { description } : {}),
            ...(color !== undefined ? { color } : {}),
            ...(order !== undefined ? { order } : {}),
            ...(dependsOn !== undefined ? { dependsOn } : {})
          })
          return textResult(JSON.stringify(ws))
        } catch (err) {
          return textResult(errMessage(err), true)
        }
      }
    )
  }

  /**
   * Wrap `gatedApproval` so tool handlers stay flat: returns the decision, or an
   * `{ error }` CallToolResult when the broker times out / is cancelled.
   */
  private async gateOr(
    binding: McpSessionBinding,
    toolName: string,
    toolInput: Record<string, unknown>,
    message: string
  ): Promise<{ allowed: boolean; message?: string } | { error: CallToolResult }> {
    try {
      return await this.gatedApproval(binding, toolName, toolInput, message)
    } catch (err) {
      return { error: textResult(errMessage(err), true) }
    }
  }

  private registerProposePlan(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_propose_plan',
      {
        description:
          'Present your implementation plan to the user for approval and wait for their decision. ' +
          'Call this when you are in plan mode and the plan is ready. ' +
          'If the user requests changes, the result tells you their feedback — revise and call again. ' +
          'Do not begin implementation until a later turn.',
        inputSchema: {
          plan: z
            .string()
            .describe('The complete implementation plan as markdown for the user to review')
        }
      },
      async ({ plan }) => {
        const requestId = kleronMcpInteractionBroker.nextRequestId()
        // Shaped exactly like Claude's native ExitPlanMode can_use_tool request
        // so the existing plan-review card renders it with zero UI changes.
        this.emit(binding, {
          type: 'agent:permission-request',
          message: 'Plan ready for review',
          permission: {
            requestId,
            toolName: 'ExitPlanMode',
            toolInput: { plan }
          }
        })
        try {
          const decision = await kleronMcpInteractionBroker.wait({
            requestId,
            conversationId: binding.conversationId,
            sessionToken: binding.sessionToken,
            toolName: 'kleron_propose_plan',
            timeoutMinutes: this.interactionTimeoutMinutes()
          })
          if (decision.behavior === 'allow') {
            return textResult(
              JSON.stringify({
                approved: true,
                message:
                  'The user approved the plan. Stop here — implementation begins on the next user turn.'
              })
            )
          }
          return textResult(
            JSON.stringify({
              approved: false,
              feedback:
                decision.message ??
                'The user requested changes. Revise the plan and call kleron_propose_plan again.'
            })
          )
        } catch (err) {
          broadcast('kleronMcp:interaction-cancelled', {
            conversationId: binding.conversationId,
            requestId
          })
          return textResult(err instanceof Error ? err.message : String(err), true)
        }
      }
    )
  }

  private registerAskUser(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_ask_user',
      {
        description:
          'Ask the user one or more multiple-choice questions through the Kleron UI and wait for their answers. ' +
          'Use this whenever you need a decision, clarification, or preference from the user mid-task. ' +
          'Returns a JSON object mapping each question to the chosen option label(s), plus optional free-text notes.',
        inputSchema: {
          questions: z
            .array(
              z.object({
                question: z.string().describe('The complete question to ask the user'),
                header: z.string().optional().describe('Very short label/chip (max ~12 chars)'),
                multiSelect: z.boolean().optional().describe('Allow selecting multiple options'),
                options: z
                  .array(
                    z.object({
                      label: z.string().describe('Concise display text for this choice'),
                      description: z
                        .string()
                        .optional()
                        .describe('What this option means or implies')
                    })
                  )
                  .min(2)
                  .describe('2-4 distinct choices; the user can always answer free-form')
              })
            )
            .min(1)
            .max(4)
        }
      },
      async ({ questions }) => {
        const requestId = kleronMcpInteractionBroker.nextRequestId()
        this.emit(binding, {
          type: 'agent:permission-request',
          message: 'Question from agent',
          permission: {
            requestId,
            toolName: 'AskUserQuestion',
            toolInput: { questions }
          }
        })
        try {
          const decision = await kleronMcpInteractionBroker.wait({
            requestId,
            conversationId: binding.conversationId,
            sessionToken: binding.sessionToken,
            toolName: 'kleron_ask_user',
            timeoutMinutes: this.interactionTimeoutMinutes()
          })
          if (decision.behavior === 'allow') {
            const input = decision.updatedInput ?? {}
            return textResult(
              JSON.stringify({
                answers: input.answers ?? {},
                ...(input.annotations ? { annotations: input.annotations } : {})
              })
            )
          }
          return textResult(
            `The user declined to answer.${decision.message ? ` Feedback: ${decision.message}` : ''}`
          )
        } catch (err) {
          // Timeout or cancellation — tell the renderer to drop the now-dead
          // question card so it doesn't linger awaiting an answer nobody reads.
          broadcast('kleronMcp:interaction-cancelled', {
            conversationId: binding.conversationId,
            requestId
          })
          return textResult(err instanceof Error ? err.message : String(err), true)
        }
      }
    )
  }

  private registerTaskTools(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_task_create',
      {
        description:
          'Add a task to the live checklist Kleron shows the user above the chat composer. ' +
          'Create tasks when starting multi-step work so the user can follow progress. ' +
          'Returns the taskId to use with kleron_task_update.',
        inputSchema: {
          subject: z.string().describe('Brief task title in imperative form'),
          activeForm: z
            .string()
            .optional()
            .describe('Present-continuous form shown while in progress (e.g. "Running tests")')
        }
      },
      async ({ subject, activeForm }) => {
        const count = (this.taskCounters.get(binding.conversationId) ?? 0) + 1
        this.taskCounters.set(binding.conversationId, count)
        this.emit(binding, {
          type: 'agent:tool-use',
          toolName: 'TaskCreate',
          toolInput: { subject, activeForm },
          message: `Task created: ${subject}`
        })
        return textResult(JSON.stringify({ taskId: String(count) }))
      }
    )

    mcp.registerTool(
      'kleron_task_update',
      {
        description:
          "Update a task on the user's live checklist — set status to in_progress when starting " +
          'and completed when done. Only mark completed when fully accomplished.',
        inputSchema: {
          taskId: z.string().describe('Id returned by kleron_task_create'),
          status: z.enum(['pending', 'in_progress', 'completed']).optional(),
          subject: z.string().optional().describe('New task title'),
          activeForm: z.string().optional().describe('New present-continuous form')
        }
      },
      async ({ taskId, status, subject, activeForm }) => {
        this.emit(binding, {
          type: 'agent:tool-use',
          toolName: 'TaskUpdate',
          toolInput: { taskId, status, subject, activeForm },
          message: `Task ${taskId} updated`
        })
        return textResult(JSON.stringify({ ok: true }))
      }
    )
  }

  private registerReportProgress(mcp: McpServer, binding: McpSessionBinding): void {
    mcp.registerTool(
      'kleron_report_progress',
      {
        description:
          'Surface a short progress note to the user in the Kleron chat transcript. ' +
          'Use sparingly for meaningful milestones during long-running work.',
        inputSchema: {
          message: z.string().describe('One-line progress note')
        }
      },
      async ({ message }) => {
        this.emit(binding, {
          type: 'agent:reasoning',
          message,
          content: message
        })
        return this.withNudge(binding, textResult(JSON.stringify({ ok: true })))
      }
    )
  }
}

export const kleronMcpService = new KleronMcpService()
