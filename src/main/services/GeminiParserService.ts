// ---------------------------------------------------------------------------
// GeminiParserService — main-process NDJSON parser for Gemini CLI output
// ---------------------------------------------------------------------------

import { stripAnsi } from '../../shared/stripAnsi'
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData
} from '../../shared/streamEvents'

const MAX_RING_BUFFER = 1000

const FILE_EDIT_TOOLS = new Set([
  'edit_file',
  'write_file',
  'create_file',
  'patch_file',
  'replace_in_file',
  'Write',
  'Edit'
])
const SHELL_CMD_TOOLS = new Set(['shell', 'run_shell', 'run_command', 'execute_command', 'Bash'])

interface GeminiModelStats {
  total_tokens?: number
  input_tokens?: number
  output_tokens?: number
  cached?: number
  input?: number
}

interface GeminiStats {
  total_tokens?: number
  input_tokens?: number
  output_tokens?: number
  cached?: number
  input?: number
  duration_ms?: number
  tool_calls?: number
  models?: Record<string, GeminiModelStats>
}

interface GeminiEvent {
  type?: string
  timestamp?: string
  session_id?: string
  model?: string
  role?: string
  content?: string
  delta?: boolean
  tool?: string
  name?: string
  input?: Record<string, unknown>
  result?: unknown
  is_error?: boolean
  status?: string
  stats?: GeminiStats
  message?: string
  error?: string | { message?: string }
  thinking?: string
}

export class GeminiParser {
  private cost: AgentCostData
  private lineBuffer = ''
  private ringBuffer: StreamEvent[] = []
  private accumulatedContent = ''
  private turnCount = 0
  private sessionStartedAt: number | undefined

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
    const clean = stripAnsi(chunk)
    this.lineBuffer += clean
    const lines = this.lineBuffer.split('\n')
    this.lineBuffer = lines.pop() ?? ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue

      let parsed: GeminiEvent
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
    if (this.lineBuffer.trim()) {
      this.emit(
        this.makeEvent('agent:raw', this.lineBuffer.trim().slice(0, 200), {
          line: this.lineBuffer.trim().slice(0, 500)
        })
      )
    }

    const parts: string[] = ['Agent finished']
    const totalTokens = this.cost.inputTokens + this.cost.outputTokens
    if (totalTokens > 0) {
      parts.push(`${(totalTokens / 1000).toFixed(1)}K tokens`)
    }
    if (this.cost.costUsd > 0) {
      parts.push(`$${this.cost.costUsd.toFixed(4)}`)
    }
    this.emit(
      this.makeEvent('agent:complete', parts.join(' — '), {
        inputTokens: this.cost.inputTokens,
        outputTokens: this.cost.outputTokens,
        costUsd: this.cost.costUsd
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

  private processEvent(event: GeminiEvent): StreamEvent[] {
    switch (event.type) {
      case 'init':
        this.sessionStartedAt = Date.now()
        return [
          this.makeEvent('agent:started', `Agent started (${event.model ?? 'Gemini'})`, {
            model: event.model,
            sessionId: event.session_id
          }),
          this.makeEvent('agent:usage', 'usage snapshot', {
            turnCount: 0,
            sessionStartedAt: this.sessionStartedAt
          })
        ]

      case 'message':
        return this.processMessage(event)

      case 'thinking': {
        const text = event.content ?? event.thinking ?? ''
        if (!text.trim()) return []
        const preview = text.slice(0, 150)
        return [
          this.makeEvent('agent:thinking', `Thinking: ${preview}${text.length > 150 ? '…' : ''}`, {
            content: text
          })
        ]
      }

      case 'tool_use':
      case 'tool_call': {
        const toolName = event.tool ?? event.name ?? 'unknown'
        const evType = this.classifyTool(toolName)
        const message =
          evType === 'agent:shell-cmd'
            ? `Shell: ${((event.input?.command as string) ?? '').slice(0, 80)}`
            : evType === 'agent:file-edit'
              ? `${toolName}: ${(event.input?.file_path as string) ?? (event.input?.path as string) ?? 'file'}`
              : toolName
        return [
          this.makeEvent(evType, message, {
            toolName,
            toolInput: event.input
          })
        ]
      }

      case 'tool_result': {
        const content =
          typeof event.result === 'string'
            ? event.result
            : typeof event.content === 'string'
              ? event.content
              : JSON.stringify(event.result ?? '')
        const isError = event.is_error ?? false
        return [
          this.makeEvent(
            'agent:tool-result',
            `Result: ${content.slice(0, 100)}${content.length > 100 ? '…' : ''}`,
            { content: content.slice(0, 500), isError }
          )
        ]
      }

      case 'result':
        return this.processResult(event)

      case 'error': {
        const msg =
          typeof event.error === 'string'
            ? event.error
            : (event.error?.message ?? event.message ?? 'Unknown error')
        return [this.makeEvent('agent:error', msg)]
      }

      default:
        return []
    }
  }

  private processMessage(event: GeminiEvent): StreamEvent[] {
    if (event.role === 'user') return []

    if (event.role === 'assistant') {
      const content = event.content ?? ''
      if (!content.trim()) return []

      // Gemini may send full accumulated text OR true deltas — detect and normalize
      let delta: string
      if (this.accumulatedContent && content.startsWith(this.accumulatedContent)) {
        delta = content.slice(this.accumulatedContent.length)
        this.accumulatedContent = content
      } else {
        delta = content
        this.accumulatedContent = content
      }

      if (!delta) return []
      return [this.makeEvent('agent:reasoning', delta.slice(0, 300), { content: delta })]
    }

    return []
  }

  private processResult(event: GeminiEvent): StreamEvent[] {
    const stats = event.stats
    const events: StreamEvent[] = []

    this.turnCount++

    if (stats) {
      let totalInput = 0
      let totalOutput = 0

      if (stats.models) {
        for (const modelStats of Object.values(stats.models)) {
          totalInput += modelStats.input_tokens ?? modelStats.input ?? 0
          totalOutput += modelStats.output_tokens ?? 0
        }
      } else {
        totalInput = stats.input_tokens ?? stats.input ?? 0
        totalOutput = stats.output_tokens ?? 0
      }

      this.cost.inputTokens = totalInput
      this.cost.outputTokens = totalOutput
      this.emitCostFn({ ...this.cost })
    }

    events.push(
      this.makeEvent('agent:usage', 'usage snapshot', {
        inputTokens: this.cost.inputTokens,
        outputTokens: this.cost.outputTokens,
        turnCount: this.turnCount,
        ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt })
      })
    )

    events.push(
      this.makeEvent(
        'agent:cost-update',
        `Cost: ${((this.cost.inputTokens + this.cost.outputTokens) / 1000).toFixed(1)}K tokens`,
        {
          inputTokens: this.cost.inputTokens,
          outputTokens: this.cost.outputTokens,
          costUsd: this.cost.costUsd
        }
      )
    )

    if (event.status === 'error' || event.status === 'failed') {
      const errMsg =
        typeof event.error === 'string'
          ? event.error
          : (event.error?.message ?? event.message ?? 'Agent error')
      events.push(this.makeEvent('agent:error', errMsg))
    } else {
      const parts: string[] = ['Agent finished']
      const totalTokens = this.cost.inputTokens + this.cost.outputTokens
      if (totalTokens > 0) parts.push(`${(totalTokens / 1000).toFixed(1)}K tokens`)
      events.push(
        this.makeEvent('agent:complete', parts.join(' — '), {
          inputTokens: this.cost.inputTokens,
          outputTokens: this.cost.outputTokens,
          costUsd: this.cost.costUsd
        })
      )

      const handoff = this.extractHandoff()
      this.emitHandoffFn(handoff)
      events.push(
        this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`)
      )
    }

    return events
  }

  private classifyTool(toolName: string): StreamEventType {
    if (FILE_EDIT_TOOLS.has(toolName)) return 'agent:file-edit'
    if (SHELL_CMD_TOOLS.has(toolName)) return 'agent:shell-cmd'
    const lower = toolName.toLowerCase()
    if (
      (lower.includes('file') &&
        (lower.includes('edit') ||
          lower.includes('write') ||
          lower.includes('create') ||
          lower.includes('patch'))) ||
      lower.includes('replace_in_file')
    ) {
      return 'agent:file-edit'
    }
    if (
      lower.includes('shell') ||
      lower.includes('command') ||
      lower.includes('bash') ||
      lower.includes('terminal')
    ) {
      return 'agent:shell-cmd'
    }
    return 'agent:tool-use'
  }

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
