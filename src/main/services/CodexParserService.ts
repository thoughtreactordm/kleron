// ---------------------------------------------------------------------------
// CodexParserService — main-process JSONL parser for OpenAI Codex CLI output
// ---------------------------------------------------------------------------

import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData
} from '../../shared/streamEvents'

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
}

interface CodexUsage {
  input_tokens?: number
  output_tokens?: number
}

interface CodexEvent {
  type?: string
  thread_id?: string
  item?: CodexItem
  usage?: CodexUsage
  error?: { message?: string }
}

export class CodexParser {
  private cost: AgentCostData
  private jsonBuffer = ''
  private ringBuffer: StreamEvent[] = []
  private turnCount = 0
  private sessionStartedAt: number | undefined
  private failed = false

  constructor(
    private agentId: string,
    private agentLabel: string,
    private emitFn: (event: StreamEvent) => void,
    private emitCostFn: (cost: AgentCostData) => void,
    private emitHandoffFn: (handoff: HandoffData) => void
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
    this.jsonBuffer += chunk
    const lines = this.jsonBuffer.split('\n')
    this.jsonBuffer = lines.pop() ?? ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue

      let parsed: CodexEvent
      try {
        parsed = JSON.parse(trimmed)
      } catch {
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

  finalize(): void {
    if (this.jsonBuffer.trim()) {
      this.emit(
        this.makeEvent('agent:raw', this.jsonBuffer.trim().slice(0, 200), {
          line: this.jsonBuffer.trim().slice(0, 500)
        })
      )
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
    switch (event.type) {
      case 'thread.started':
        this.sessionStartedAt = Date.now()
        return [
          this.makeEvent('agent:started', 'Agent started (Codex)', {
            sessionId: event.thread_id
          }),
          this.makeEvent('agent:usage', 'usage snapshot', {
            turnCount: 0,
            sessionStartedAt: this.sessionStartedAt
          })
        ]

      case 'turn.started':
        return []

      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        return this.processItem(event.type, event.item)

      case 'turn.completed': {
        this.turnCount++
        const results: StreamEvent[] = []
        if (event.usage) {
          if (event.usage.input_tokens != null) this.cost.inputTokens += event.usage.input_tokens
          if (event.usage.output_tokens != null) this.cost.outputTokens += event.usage.output_tokens
          this.emitCostFn({ ...this.cost })
        }
        results.push(
          this.makeEvent('agent:usage', 'usage snapshot', {
            inputTokens: this.cost.inputTokens,
            outputTokens: this.cost.outputTokens,
            turnCount: this.turnCount,
            ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt })
          })
        )
        return results
      }

      case 'turn.failed':
        this.failed = true
        return [this.makeEvent('agent:error', event.error?.message ?? 'Turn failed')]

      case 'error':
        this.failed = true
        return [this.makeEvent('agent:error', event.error?.message ?? 'Unknown error')]

      default:
        return []
    }
  }

  private processItem(phase: string, item: CodexItem | undefined): StreamEvent[] {
    if (!item) return []

    switch (item.type) {
      case 'agent_message': {
        const text = item.text ?? ''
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
              content: item.aggregated_output?.slice(0, 500),
              isError: item.exit_code != null && item.exit_code !== 0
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
                content:
                  filePaths.length > 0
                    ? filePaths.join(', ')
                    : JSON.stringify(changes).slice(0, 500)
              }
            )
          ]
        }
        // Emit per-file events for proper timeline display and handoff extraction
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
              { content: resultStr.slice(0, 500) }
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

      case 'todo_list': {
        const items = item.items ?? []
        const done = items.filter((i) => i.completed).length
        return [
          this.makeEvent('agent:reasoning', `Todo: ${done}/${items.length} complete`, {
            content: items.map((i) => `${i.completed ? '[x]' : '[ ]'} ${i.text}`).join('\n')
          })
        ]
      }

      case 'error':
        this.failed = true
        return [this.makeEvent('agent:error', item.message ?? 'Item error')]

      default:
        return []
    }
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

    for (const event of this.ringBuffer) {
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
