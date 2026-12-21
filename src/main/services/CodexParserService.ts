// ---------------------------------------------------------------------------
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData,
  TransportMode
} from '../../shared/streamEvents'
import { clipToolResult } from '../../shared/streamEvents'
import { LineFramer, parseJsonLine } from '../util/ndjson'
import { createRepeatCollapser } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

const unhandledFold = createRepeatCollapser(60_000)

function recordUnhandled(msg: string, data: Record<string, unknown>): void {
  const key = `${msg}\u0000${String(data.eventType ?? data.itemType ?? '')}\u0000${String(data.phase ?? '')}`
  const { report, repeats } = unhandledFold(key, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'warn',
    tag: 'stream:parse',
    msg,
    data: { ...data, ...(repeats ? { repeats } : {}) }
  })
}

const MAX_RING_BUFFER = 1000

interface CodexChange {
  file?: string
  path?: string
  filename?: string
  type?: string
  [key: string]: unknown
}

interface CodexItem {
  type?: string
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

  private threadId: string | undefined

  private startedEmitted = false

  private turnStartIndex = 0

  private turnEndEmitted = false

  private todoItems: { text: string; completed: boolean }[] = []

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

  completeStaleTurn(): void {
    if (this.transportMode !== 'stream-session') return

    const tail = this.lines.flush()
    if (tail.trim()) this.feed(tail + '\n')

    if (!this.turnEndEmitted) {
      this.turnEndEmitted = true
      this.emit(this.makeEvent('turn:end', 'Turn finished (process exit)', {}))
    }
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
    if (event.thread_id) this.threadId = event.thread_id

    switch (event.type) {
      case 'thread.started': {
        if (this.sessionStartedAt == null) this.sessionStartedAt = Date.now()
        const events: StreamEvent[] = []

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
        if (this.transportMode === 'stream-session') {
          this.turnStartIndex = this.ringBuffer.length
          this.turnEndEmitted = false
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

        if (this.transportMode === 'stream-session') {
          this.turnEndEmitted = true
          results.push(this.makeEvent('turn:end', 'Turn finished', {}))
          const handoff = this.extractHandoff()
          this.emitHandoffFn(handoff)
        }
        return results
      }

      case 'turn.failed':
        this.failed = true
        return [this.makeEvent('agent:error', event.error?.message ?? 'Turn failed')]

      case 'error':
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
          recordUnhandled('unhandled event type', { eventType: event.type })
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

        if (phase === 'item.completed') {
          return [
            this.makeEvent(
              'agent:tool-result',
              `Modified ${filePaths.length || changes.length} file(s)`,
              {
                ...clipToolResult(
                  filePaths.length > 0 ? filePaths.join(', ') : JSON.stringify(changes)
                )
              }
            )
          ]
        }

        if (filePaths.length > 0) {
          return filePaths.map((fp) =>
            this.makeEvent('agent:file-edit', `Edit: ${fp}`, {
              toolName: 'file_change',
              toolInput: { file_path: fp }
            })
          )
        }
        return [
          this.makeEvent('agent:file-edit', `File changes: ${changes.length} file(s)`, {
            toolName: 'file_change',
            toolInput: { changes },
            content: JSON.stringify(changes).slice(0, 500)
          })
        ]
      }

      case 'mcp_tool_call': {
        if (phase === 'item.completed') {
          const resultStr =
            typeof item.result === 'string' ? item.result : JSON.stringify(item.result ?? '')
          return [
            this.makeEvent(
              'agent:tool-result',
              `Result: ${resultStr.slice(0, 100)}${resultStr.length > 100 ? '\u2026' : ''}`,
              clipToolResult(resultStr)
            )
          ]
        }
        const toolName = [item.server, item.tool].filter(Boolean).join(':')
        return [
          this.makeEvent('agent:tool-use', toolName || 'mcp_tool_call', {
            toolName: toolName || 'mcp_tool_call',
            toolInput: item.arguments
          })
        ]
      }

      case 'web_search':
        return [
          this.makeEvent('agent:tool-use', 'web_search', {
            toolName: 'web_search',
            toolInput: { query: item.query }
          })
        ]

      case 'todo_list':
        return this.diffTodoList(item.items ?? [])

      case 'error':
        this.failed = true
        return [this.makeEvent('agent:error', item.message ?? 'Item error')]

      default: {
        const text = this.extractItemText(item)
        if (text.trim()) {
          recordUnhandled('unhandled item type; extracting text', {
            itemType: item.type,
            phase,
            textChars: text.length
          })
          return [this.makeEvent('agent:reasoning', text.slice(0, 300), { content: text })]
        }
        recordUnhandled('unhandled item type', { itemType: item.type, phase })
        return []
      }
    }
  }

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

  private extractFilePaths(changes: CodexChange[]): string[] {
    const paths: string[] = []
    for (const change of changes) {
      const fp = change.file ?? change.path ?? change.filename
      if (typeof fp === 'string' && fp) paths.push(fp)
    }
    return paths
  }

  private extractHandoff(): HandoffData {
    const filesChanged = new Map<string, 'created' | 'modified' | 'deleted'>()
    const decisions: string[] = []
    const warnings: string[] = []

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
