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

const MCP_PATH_PREFIX = '/mcp/'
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

    return mcp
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
        return textResult(JSON.stringify({ ok: true }))
      }
    )
  }
}

export const kleronMcpService = new KleronMcpService()
