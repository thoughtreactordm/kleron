// ---------------------------------------------------------------------------
// CodexParserService — main-process JSONL parser for OpenAI Codex CLI output
// ---------------------------------------------------------------------------

import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData,
  TransportMode
} from '../../shared/streamEvents'
import { clipToolResult } from '../../shared/streamEvents'
import { extractChecklistSnapshot } from '../../shared/chat/checklist'
import { LineFramer, parseJsonLine } from '../util/ndjson'

const MAX_RING_BUFFER = 1000

interface CodexChange {
  file?: string
  path?: string
  filename?: string
  type?: string
  [key: string]: unknown
}

interface CodexItem {
  id?: string
  type?: string
  name?: string
  text?: string
  command?: string
  aggregated_output?: string
  status?: string
  exit_code?: number
  server?: string
  tool?: string
  arguments?: unknown
  result?: unknown
  query?: string
  message?: string
  changes?: CodexChange[]
  items?: { text?: string; completed?: boolean }[]
  plan?: { step?: string; status?: string; [key: string]: unknown }[]
  explanation?: string
  content?: unknown
  role?: string
  [key: string]: unknown
}

interface CodexUsage {
  input_tokens?: number
  output_tokens?: number
  total_cost_usd?: number
  cost_usd?: number
  cached_input_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

interface CodexEvent {
  type?: string
  thread_id?: string
  item?: CodexItem
  usage?: CodexUsage
  total_cost_usd?: number
  cost_usd?: number
  error?: { message?: string }
  message?: string
}

export class CodexParser {
  private cost: AgentCostData
  private readonly lines = new LineFramer()
  private ringBuffer: StreamEvent[] = []
  private turnCount = 0
  private sessionStartedAt: number | undefined
  private failed = false
  /** Codex thread id (captured from thread.started) — the resume anchor. */
  private threadId: string | undefined
  /** True once `agent:started` has been emitted (first turn only). */
  private startedEmitted = false
  /** Ring-buffer index marking the start of the current turn (stream-session). */
  private turnStartIndex = 0
  private turnSerial = 0
  private interrupted = false
  private calls = new Set<string>()
  private files = new Map<string, Set<string>>()
  private turnEndEmitted = false
  /**
   * Snapshot of the most recent native `todo_list` items, diffed into
   * TaskCreate/TaskUpdate events so the live checklist tracks Codex's plan
   * without any MCP round-trip. Positional: index i ↔ checklist task id `i+1`.
   */
  private todoItems: { text: string; completed: boolean }[] = []
  /** Last emitted `update_plan` JSON fingerprint so duplicate phases don't re-emit. */
  private lastPlanJson: string | undefined

  constructor(
    private agentId: string,
    private agentLabel: string,
    private emitFn: (event: StreamEvent) => void,
    private emitCostFn: (cost: AgentCostData) => void,
    private emitHandoffFn: (handoff: HandoffData) => void,
    private transportMode: TransportMode = 'one-shot'
  ) {
    this.cost = {
      agentId,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      cacheCreateTokens: 0,
      cacheReadTokens: 0
    }
  }

  feed(chunk: string): void {
    for (const line of this.lines.push(chunk)) {
      const trimmed = line.trim()
      if (!trimmed) continue

      const parsed = parseJsonLine<CodexEvent>(trimmed)
      if (parsed === undefined) {
        // non-JSON stdout line (banner, warning): surfaced as an agent:raw event
        this.emit(
          this.makeEvent('agent:raw', trimmed.slice(0, 200), { line: trimmed.slice(0, 500) })
        )
        continue
      }

      for (const event of this.processEvent(parsed)) {
        this.emit(event)
      }
    }
  }

  // A process may fail before sending even its first JSONL record.
  beginTurn(): void {
    this.turnSerial++
    this.turnEndEmitted = false
    this.interrupted = false
    this.failed = false
    this.calls.clear()
    this.files.clear()
    this.turnStartIndex = this.ringBuffer.length
  }

  markTurnInterrupted(): void {
    this.interrupted = true
  }

  completeStaleTurn(
    reason = 'missing turn.completed',
    errorOverride?: {
      message: string
      errorCode?: StreamEvent['errorCode']
      oom?: StreamEvent['oom']
    }
  ): void {
    if (this.transportMode !== 'stream-session') return
    const tail = this.lines.flush()
    if (tail.trim()) this.feed(tail + '\n')
    if (this.turnEndEmitted) return
    this.turnEndEmitted = true
    if (errorOverride) {
      this.emit(
        this.makeEvent('agent:error', errorOverride.message, {
          ...(errorOverride.errorCode !== undefined && { errorCode: errorOverride.errorCode }),
          ...(errorOverride.oom !== undefined && { oom: errorOverride.oom })
        })
      )
      return
    }
    this.emit(
      this.interrupted
        ? this.makeEvent('turn:end', 'Turn interrupted')
        : this.makeEvent('agent:error', `Unexpected Codex process exit (${reason})`)
    )
  }

  finalize(): void {
    const tail = this.lines.flush().trim()
    if (tail) {
      this.emit(this.makeEvent('agent:raw', tail.slice(0, 200), { line: tail.slice(0, 500) }))
    }

    if (this.failed) {
      const handoff = this.extractHandoff()
      this.emitHandoffFn(handoff)
      this.emit(this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`))
      return
    }

    const parts: string[] = ['Agent finished']
    const totalTokens = this.cost.inputTokens + this.cost.outputTokens
    if (totalTokens > 0) {
      parts.push(`${(totalTokens / 1000).toFixed(1)}K tokens`)
    }
    this.emit(
      this.makeEvent('agent:complete', parts.join(' — '), {
        inputTokens: this.cost.inputTokens,
        outputTokens: this.cost.outputTokens
      })
    )

    const handoff = this.extractHandoff()
    this.emitHandoffFn(handoff)
    this.emit(this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`))
  }

  private emit(event: StreamEvent): void {
    this.ringBuffer.push(event)
    if (this.ringBuffer.length > MAX_RING_BUFFER) this.ringBuffer.shift()
    this.emitFn(event)
  }

  private processEvent(event: CodexEvent): StreamEvent[] {
    // thread_id rides on thread.started (and may re-appear on resume) — capture
    // it wherever it shows up so CodexExecSession can anchor the next `resume`.
    if (event.thread_id) this.threadId = event.thread_id

    if (this.turnEndEmitted && event.type === 'turn.started') this.beginTurn()
    if (this.interrupted || (this.turnEndEmitted && event.type !== 'thread.started')) return []
    switch (event.type) {
      case 'thread.started': {
        if (this.sessionStartedAt == null) this.sessionStartedAt = Date.now()
        const events: StreamEvent[] = []
        // `agent:started` is the once-per-session marker (drives sessionId
        // capture + the cost HUD). Resume turns re-emit thread.started with the
        // same id; don't fire a second session-start.
        if (!this.startedEmitted) {
          this.startedEmitted = true
          events.push(
            this.makeEvent('agent:started', 'Agent started (Codex)', {
              sessionId: event.thread_id
            })
          )
        }
        events.push(
          this.makeEvent('agent:usage', 'usage snapshot', {
            turnCount: this.turnCount,
            sessionStartedAt: this.sessionStartedAt
          })
        )
        return events
      }

      case 'turn.started':
        // In a persistent stream-session each turn is its own bubble — open one
        // with turn:start. One-shot runs use a single agent:started/complete pair.
        if (this.transportMode === 'stream-session') {
          this.turnStartIndex = this.ringBuffer.length
          if (!this.turnSerial) this.beginTurn()
          return [
            this.makeEvent('turn:start', 'Turn started (Codex)', {
              ...(this.threadId && { sessionId: this.threadId })
            })
          ]
        }
        return []

      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        return this.processItem(event.type, event.item)

      case 'turn.completed': {
        this.turnCount++
        const results: StreamEvent[] = []
        if (event.usage) {
          this.accumulateUsage(event.usage)
          this.emitCostFn({ ...this.cost })
        }
        results.push(this.makeUsageEvent())
        // Stream-session: end THIS turn's bubble (the process stays alive for
        // the next `resume`). One-shot: the session's single completion is
        // emitted by finalize() on process exit — don't double-complete here.
        if (this.transportMode === 'stream-session') {
          this.turnEndEmitted = true
          results.push(this.makeEvent('turn:end', 'Turn finished', {}))
          const handoff = this.extractHandoff()
          this.emitHandoffFn(handoff)
        }
        return results
      }

      case 'warning':
        return [this.makeEvent('agent:warning', event.message ?? 'Codex warning')]

      case 'turn.failed':
        this.turnEndEmitted = true
        this.failed = true
        return [
          this.makeEvent('agent:error', event.error?.message ?? event.message ?? 'Turn failed')
        ]

      case 'error':
        this.turnEndEmitted = true
        this.failed = true
        return [
          this.makeEvent('agent:error', event.error?.message ?? event.message ?? 'Unknown error')
        ]

      default:
        if (event.usage || event.total_cost_usd != null || event.cost_usd != null) {
          this.accumulateUsage(event.usage, event.total_cost_usd ?? event.cost_usd)
          this.emitCostFn({ ...this.cost })
          return [this.makeUsageEvent()]
        }
        if (event.type) {
          console.warn(
            `[CodexParser] Unhandled event type: ${event.type}`,
            JSON.stringify(event).slice(0, 300)
          )
        }
        return []
    }
  }

  private accumulateUsage(usage?: CodexUsage, costUsd?: number): void {
    if (!usage && costUsd == null) return
    if (usage?.input_tokens != null) this.cost.inputTokens += usage.input_tokens
    if (usage?.output_tokens != null) this.cost.outputTokens += usage.output_tokens
    if (usage?.cached_input_tokens != null) this.cost.cacheReadTokens += usage.cached_input_tokens
    if (usage?.cache_read_input_tokens != null) {
      this.cost.cacheReadTokens += usage.cache_read_input_tokens
    }
    if (usage?.cache_creation_input_tokens != null) {
      this.cost.cacheCreateTokens += usage.cache_creation_input_tokens
    }
    const reportedCost = costUsd ?? usage?.total_cost_usd ?? usage?.cost_usd
    if (reportedCost != null) this.cost.costUsd = reportedCost
  }

  private processItem(phase: string, item: CodexItem | undefined): StreamEvent[] {
    if (!item) return []

    const callId = item.id ? JSON.stringify([this.turnSerial, item.id]) : undefined
    if (
      callId &&
      phase !== 'item.completed' &&
      ['command_execution', 'mcp_tool_call', 'web_search'].includes(item.type ?? '') &&
      item.tool !== 'update_plan'
    ) {
      if (this.calls.has(callId)) return []
      this.calls.add(callId)
    }
    switch (item.type) {
      case 'agent_message': {
        const text = this.extractItemText(item)
        if (!text.trim()) return []
        return [this.makeEvent('agent:reasoning', text.slice(0, 300), { content: text })]
      }

      case 'reasoning': {
        const text = item.text ?? ''
        if (!text.trim()) return []
        const preview = text.slice(0, 150)
        return [
          this.makeEvent(
            'agent:thinking',
            `Thinking: ${preview}${text.length > 150 ? '\u2026' : ''}`,
            { content: text }
          )
        ]
      }

      case 'command_execution': {
        if (phase === 'item.completed') {
          const statusParts: string[] = []
          if (item.exit_code != null) statusParts.push(`exit ${item.exit_code}`)
          if (item.status) statusParts.push(item.status)
          const statusStr = statusParts.length > 0 ? ` (${statusParts.join(', ')})` : ''
          return [
            this.makeEvent('agent:tool-result', `Shell result${statusStr}`, {
              callId,
              ...(item.aggregated_output != null && clipToolResult(item.aggregated_output)),
              isError: item.exit_code != null && item.exit_code !== 0,
              ...(item.exit_code != null && { exitCode: item.exit_code })
            })
          ]
        }
        const cmd = item.command ?? ''
        return [
          this.makeEvent(
            'agent:shell-cmd',
            `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '\u2026' : ''}`,
            {
              callId,
              toolName: 'command_execution',
              toolInput: { command: item.command },
              content: item.aggregated_output?.slice(0, 500)
            }
          )
        ]
      }

      case 'file_change': {
        const changes = item.changes ?? []
        const filePaths = this.extractFilePaths(changes)

        // Older frames may omit the item ID. Keep file identities separate
        // from anonymous shell/MCP calls even in that case.
        const key = callId ?? 'anonymous-files'
        const seen = this.files.get(key) ?? new Set<string>()
        this.files.set(key, seen)
        const fileId = (path: string): string => JSON.stringify([this.turnSerial, item.id, path])
        const events: StreamEvent[] = []
        if (!filePaths.length && !seen.size && changes.length) filePaths.push('')
        for (const path of filePaths) {
          if (seen.has(path)) continue
          seen.add(path)
          events.push(
            this.makeEvent(
              'agent:file-edit',
              path ? `Edit: ${path}` : `File changes: ${changes.length} file(s)`,
              {
                callId: fileId(path),
                toolName: 'file_change',
                toolInput: path ? { file_path: path } : { changes }
              }
            )
          )
        }
        if (phase === 'item.completed') {
          for (const path of seen) {
            events.push(
              this.makeEvent('agent:tool-result', path ? `Modified ${path}` : 'File changes', {
                callId: fileId(path),
                ...clipToolResult(path || JSON.stringify(changes)),
                isError: item.status === 'failed'
              })
            )
          }
          this.files.delete(key)
        }
        return events
      }

      case 'mcp_tool_call': {
        if (item.tool === 'update_plan') {
          const planEvents = this.normalizeUpdatePlan(item.arguments ?? item)
          if (planEvents !== null) return planEvents
        }
        if (phase === 'item.completed') {
          const resultStr =
            typeof item.result === 'string' ? item.result : JSON.stringify(item.result ?? '')
          return [
            this.makeEvent(
              'agent:tool-result',
              `Result: ${resultStr.slice(0, 100)}${resultStr.length > 100 ? '\u2026' : ''}`,
              { callId, ...clipToolResult(resultStr), isError: item.status === 'failed' }
            )
          ]
        }
        const toolName = [item.server, item.tool].filter(Boolean).join(':')
        return [
          this.makeEvent('agent:tool-use', toolName || 'mcp_tool_call', {
            callId,
            toolName: toolName || 'mcp_tool_call',
            toolInput: item.arguments
          })
        ]
      }

      case 'web_search':
        if (callId && phase === 'item.completed' && this.calls.has(callId)) {
          return [this.makeEvent('agent:tool-result', 'Search finished', { callId })]
        }
        return [
          this.makeEvent('agent:tool-use', 'web_search', {
            callId,
            toolName: 'web_search',
            toolInput: { query: item.query }
          })
        ]

      case 'todo_list':
        return this.diffTodoList(item.items ?? [])

      case 'update_plan':
        return (
          this.normalizeUpdatePlan(item.plan !== undefined ? item : (item.arguments ?? item)) ?? []
        )

      case 'warning':
      case 'error':
        return [this.makeEvent('agent:warning', item.message ?? 'Item error')]

      default: {
        if (
          (item.type === 'function_call' ||
            item.type === 'tool_call' ||
            item.type === 'custom_tool_call') &&
          (item.name === 'update_plan' || item.tool === 'update_plan')
        ) {
          const planEvents = this.normalizeUpdatePlan(item.arguments ?? item)
          if (planEvents !== null) return planEvents
        }
        const text = this.extractItemText(item)
        if (text.trim()) {
          console.warn(
            `[CodexParser] Unhandled item type "${item.type}" (phase=${phase}) — extracting text`,
            text.slice(0, 200)
          )
          return [this.makeEvent('agent:reasoning', text.slice(0, 300), { content: text })]
        }
        console.warn(
          `[CodexParser] Unhandled item type "${item.type}" (phase=${phase})`,
          JSON.stringify(item).slice(0, 300)
        )
        return []
      }
    }
  }

  /**
   * Extract text from a Codex item, trying `text` first, then falling back to
   * a `content` array (Responses API `output_text` blocks).
   */
  private extractItemText(item: CodexItem): string {
    if (typeof item.text === 'string') return item.text
    if (Array.isArray(item.content)) {
      return (item.content as Array<{ type?: string; text?: string }>)
        .filter((b) => (b.type === 'output_text' || b.type === 'text') && b.text)
        .map((b) => b.text)
        .join('\n')
    }
    if (typeof item.content === 'string') return item.content
    return ''
  }

  /**
   * Diff a native `todo_list` payload into synthetic TaskCreate/TaskUpdate
   * events so the live checklist mirrors Codex's plan — the same checklist
   * Claude drives with its native Task tools, free of any MCP round-trip.
   *
   * Mapping is positional: the renderer assigns the Nth TaskCreate id "N", so
   * item index i ↔ task id `i+1`. Codex re-emits the full list each tick with
   * toggled `completed` flags; we create on first sight and update on change.
   * Reordering/removal isn't represented (best-effort parity, v1).
   */
  private diffTodoList(items: { text?: string; completed?: boolean }[]): StreamEvent[] {
    const events: StreamEvent[] = []
    for (let i = 0; i < items.length; i++) {
      const text = items[i].text ?? ''
      const completed = !!items[i].completed
      const status = completed ? 'completed' : 'pending'
      const prev = this.todoItems[i]
      if (!prev) {
        events.push(
          this.makeEvent('agent:tool-use', `Task created: ${text}`, {
            toolName: 'TaskCreate',
            toolInput: { subject: text }
          })
        )
        if (completed) {
          events.push(
            this.makeEvent('agent:tool-use', `Task ${i + 1} updated`, {
              toolName: 'TaskUpdate',
              toolInput: { taskId: String(i + 1), status }
            })
          )
        }
        this.todoItems[i] = { text, completed }
      } else if (prev.text !== text || prev.completed !== completed) {
        events.push(
          this.makeEvent('agent:tool-use', `Task ${i + 1} updated`, {
            toolName: 'TaskUpdate',
            toolInput: {
              taskId: String(i + 1),
              status,
              ...(prev.text !== text && { subject: text })
            }
          })
        )
        this.todoItems[i] = { text, completed }
      }
    }
    return events
  }

  /**
   * Normalize a Codex `update_plan` payload into an `agent:tool-use` event with
   * canonical `{ plan: [{ step, status }] }` input so the renderer's unified
   * checklist reducer updates `conversationTasks` cleanly without tool chips.
   * Returns `null` when `raw` does not contain a valid plan array.
   */
  private normalizeUpdatePlan(raw: unknown): StreamEvent[] | null {
    const parsed =
      typeof raw === 'string'
        ? parseJsonLine<Record<string, unknown>>(raw.trim())
        : raw && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : undefined
    const items = extractChecklistSnapshot(parsed)
    if (items === null) return null

    const plan = items.map((item) => ({
      step: item.subject,
      status: item.status,
      ...(item.activeForm ? { activeForm: item.activeForm } : {})
    }))
    const explanation =
      typeof parsed?.explanation === 'string' && parsed.explanation.trim()
        ? parsed.explanation.trim()
        : undefined
    const fingerprint = JSON.stringify(plan)
    if (fingerprint === this.lastPlanJson) return []
    this.lastPlanJson = fingerprint

    return [
      this.makeEvent('agent:tool-use', 'Update plan', {
        toolName: 'update_plan',
        toolInput: {
          plan,
          ...(explanation ? { explanation } : {})
        }
      })
    ]
  }

  /** Extract file paths from a Codex changes array, trying multiple property names. */
  private extractFilePaths(changes: CodexChange[]): string[] {
    const paths: string[] = []
    for (const change of changes) {
      const fp = change.file ?? change.path ?? change.filename
      if (typeof fp === 'string' && fp) paths.push(fp)
    }
    return paths
  }

  /** Extract structured handoff data from the ring buffer on agent completion. */
  private extractHandoff(): HandoffData {
    const filesChanged = new Map<string, 'created' | 'modified' | 'deleted'>()
    const decisions: string[] = []
    const warnings: string[] = []

    // Stream-session handoff is per-turn; one-shot is whole-run.
    const events =
      this.transportMode === 'stream-session'
        ? this.ringBuffer.slice(this.turnStartIndex)
        : this.ringBuffer
    for (const event of events) {
      if (event.type === 'agent:file-edit' && event.toolInput) {
        const input = event.toolInput as Record<string, unknown>
        const filePath =
          (input.file_path as string) ?? (input.path as string) ?? (input.file as string) ?? ''
        if (filePath) {
          filesChanged.set(filePath, 'modified')
        }
      }

      if (event.type === 'agent:reasoning' && event.message) {
        const msg = event.message.toLowerCase()
        if (
          msg.includes('decided to') ||
          msg.includes('choosing') ||
          msg.includes('will use') ||
          msg.includes('going with') ||
          msg.includes('approach:')
        ) {
          decisions.push(event.message.slice(0, 200))
        }
        if (
          msg.includes('warning') ||
          msg.includes('caution') ||
          msg.includes('careful') ||
          msg.includes('risk') ||
          msg.includes('note:')
        ) {
          warnings.push(event.message.slice(0, 200))
        }
      }

      if (event.type === 'agent:tool-result' && event.isError && event.content) {
        warnings.push(event.content.slice(0, 200))
      }
    }

    return {
      agentId: this.agentId,
      agentLabel: this.agentLabel,
      completedAt: Date.now(),
      filesChanged: [...filesChanged.entries()].map(([path, action]) => ({ path, action })),
      decisions: decisions.slice(0, 20),
      warnings: warnings.slice(0, 20),
      cost: { ...this.cost }
    }
  }

  /**
   * Session usage snapshot. Every counter is sent, zero included: the renderer
   * keeps a field's previous value when an event omits it, so a skipped zero
   * would carry a finished process's cost and cache totals into the next one.
   */
  private makeUsageEvent(): StreamEvent {
    return this.makeEvent('agent:usage', 'usage snapshot', {
      usageSource: 'codex',
      inputTokens: this.cost.inputTokens,
      outputTokens: this.cost.outputTokens,
      costUsd: this.cost.costUsd,
      cacheReadTokens: this.cost.cacheReadTokens,
      cacheCreateTokens: this.cost.cacheCreateTokens,
      turnCount: this.turnCount,
      ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt })
    })
  }

  private makeEvent(
    type: StreamEventType,
    message: string,
    extra?: Partial<StreamEvent>
  ): StreamEvent {
    return {
      type,
      message,
      agentId: this.agentId,
      agentLabel: this.agentLabel,
      timestamp: Date.now(),
      ...extra
    }
  }
}
