// ---------------------------------------------------------------------------
// PiParserService — main-process JSONL parser for Pi coding agent output
// ---------------------------------------------------------------------------

import { stripAnsi } from '../../shared/stripAnsi'
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData
} from '../../shared/streamEvents'

const MAX_RING_BUFFER = 1000

const FILE_EDIT_TOOLS = new Set(['write', 'edit', 'Write', 'Edit'])
const SHELL_CMD_TOOLS = new Set(['bash', 'Bash'])

interface PiUsage {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  totalTokens?: number
  cost?: {
    input?: number
    output?: number
    cacheRead?: number
    cacheWrite?: number
    total?: number
  }
}

interface PiAssistantMessage {
  role?: string
  model?: string
  provider?: string
  usage?: PiUsage
  stopReason?: string
  errorMessage?: string
  content?: Array<{
    type?: string
    text?: string
    thinking?: string
    name?: string
    id?: string
    arguments?: unknown
  }>
}

interface PiAssistantMessageEvent {
  type?: string
  delta?: string
  content?: string
  contentIndex?: number
  toolCall?: {
    name?: string
    id?: string
    arguments?: unknown
  }
  partial?: PiAssistantMessage
  message?: PiAssistantMessage
  reason?: string
  error?: PiAssistantMessage
}

interface PiEvent {
  type?: string
  // session header
  version?: number
  id?: string
  timestamp?: string
  cwd?: string
  // message events
  message?: PiAssistantMessage
  assistantMessageEvent?: PiAssistantMessageEvent
  // tool execution events
  toolCallId?: string
  toolName?: string
  args?: unknown
  result?: unknown
  partialResult?: unknown
  isError?: boolean
  // turn_end
  toolResults?: Array<{ toolName?: string; isError?: boolean }>
  // agent_end
  messages?: PiAssistantMessage[]
  // compaction
  reason?: string
  // auto_retry
  attempt?: number
  maxAttempts?: number
  delayMs?: number
  errorMessage?: string
  success?: boolean
  finalError?: string
}

export class PiParser {
  private cost: AgentCostData
  private lineBuffer = ''
  private ringBuffer: StreamEvent[] = []
  private model: string | undefined
  private gotEndEvent = false
  private thinkingBuffer = ''
  private thinkingFlushTimer: ReturnType<typeof setTimeout> | null = null
  private static readonly THINKING_FLUSH_MS = 120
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
      const trimmed = line.replace(/\r$/, '').trim()
      if (!trimmed) continue

      let parsed: PiEvent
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
    this.flushThinking()

    if (this.lineBuffer.trim()) {
      this.emit(
        this.makeEvent('agent:raw', this.lineBuffer.trim().slice(0, 200), {
          line: this.lineBuffer.trim().slice(0, 500)
        })
      )
    }

    if (this.gotEndEvent) return

    const parts: string[] = ['Agent finished']
    const totalTokens = this.cost.inputTokens + this.cost.outputTokens
    if (totalTokens > 0) parts.push(`${(totalTokens / 1000).toFixed(1)}K tokens`)
    if (this.cost.costUsd > 0) parts.push(`$${this.cost.costUsd.toFixed(4)}`)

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

  private processEvent(event: PiEvent): StreamEvent[] {
    switch (event.type) {
      case 'session':
        this.sessionStartedAt = Date.now()
        return [
          this.makeEvent(
            'agent:started',
            `Agent started (Pi${event.id ? ` · ${event.id.slice(0, 8)}` : ''})`,
            {
              sessionId: event.id
            }
          ),
          this.makeEvent('agent:usage', 'usage snapshot', {
            usageSource: 'pi',
            turnCount: 0,
            sessionStartedAt: this.sessionStartedAt
          })
        ]

      case 'agent_start':
        return []

      case 'agent_end': {
        this.gotEndEvent = true
        const events: StreamEvent[] = []

        // Extract final usage from the last assistant message
        if (event.messages?.length) {
          const lastMsg = [...event.messages].reverse().find((m) => m.role === 'assistant')
          if (lastMsg) this.accumulateUsage(lastMsg)
        }

        if (this.cost.inputTokens > 0 || this.cost.outputTokens > 0) {
          events.push(
            this.makeEvent(
              'agent:cost-update',
              this.cost.costUsd > 0
                ? `Cost: $${this.cost.costUsd.toFixed(4)}`
                : `Cost: ${((this.cost.inputTokens + this.cost.outputTokens) / 1000).toFixed(1)}K tokens`,
              {
                costUsd: this.cost.costUsd,
                inputTokens: this.cost.inputTokens,
                outputTokens: this.cost.outputTokens
              }
            )
          )
          this.emitCostFn({ ...this.cost })
        }

        const parts: string[] = ['Agent finished']
        const totalTokens = this.cost.inputTokens + this.cost.outputTokens
        if (totalTokens > 0) parts.push(`${(totalTokens / 1000).toFixed(1)}K tokens`)
        if (this.cost.costUsd > 0) parts.push(`$${this.cost.costUsd.toFixed(4)}`)

        events.push(
          this.makeEvent('agent:complete', parts.join(' — '), {
            costUsd: this.cost.costUsd,
            inputTokens: this.cost.inputTokens,
            outputTokens: this.cost.outputTokens
          })
        )

        const handoff = this.extractHandoff()
        this.emitHandoffFn(handoff)
        events.push(
          this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`)
        )

        return events
      }

      case 'turn_start':
        return []

      case 'turn_end': {
        this.turnCount++
        const results: StreamEvent[] = []

        if (event.message) {
          this.accumulateUsage(event.message)
          this.emitCostFn({ ...this.cost })
        }

        results.push(
          this.makeEvent('agent:usage', 'usage snapshot', {
            usageSource: 'pi',
            inputTokens: this.cost.inputTokens,
            outputTokens: this.cost.outputTokens,
            ...(this.cost.costUsd > 0 && { costUsd: this.cost.costUsd }),
            turnCount: this.turnCount,
            ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt })
          })
        )

        return results
      }

      case 'message_start': {
        const model = event.message?.model
        if (model && !this.model) {
          this.model = model
          return [this.makeEvent('agent:started', `Agent started (${model})`, { model })]
        }
        return []
      }

      case 'message_update':
        return this.processMessageUpdate(event)

      case 'message_end':
        return []

      case 'tool_execution_start': {
        const toolName = event.toolName ?? 'unknown'
        const evType = this.classifyTool(toolName)
        let message: string
        if (evType === 'agent:shell-cmd') {
          const cmd =
            typeof event.args === 'object' && event.args !== null
              ? (((event.args as Record<string, unknown>).command as string) ?? '')
              : ''
          message = `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '…' : ''}`
        } else if (evType === 'agent:file-edit') {
          const input = event.args as Record<string, unknown> | undefined
          const filePath = (input?.file_path as string) ?? (input?.path as string) ?? 'file'
          message = `${toolName}: ${filePath}`
        } else {
          message = toolName
        }
        return [
          this.makeEvent(evType, message, {
            toolName,
            toolInput: event.args,
            callId: event.toolCallId
          })
        ]
      }

      case 'tool_execution_update':
        return []

      case 'tool_execution_end': {
        const content =
          typeof event.result === 'string'
            ? event.result
            : JSON.stringify(event.result ?? '').slice(0, 500)
        const isError = event.isError ?? false
        return [
          this.makeEvent(
            'agent:tool-result',
            `Result: ${content.slice(0, 100)}${content.length > 100 ? '…' : ''}`,
            {
              callId: event.toolCallId,
              content: content.slice(0, 500),
              isError
            }
          )
        ]
      }

      case 'compaction_start':
        return [
          this.makeEvent('agent:reasoning', `Context compaction (${event.reason ?? 'auto'})`, {})
        ]

      case 'compaction_end':
        return []

      case 'auto_retry_start':
        return [
          this.makeEvent(
            'agent:reasoning',
            `Retrying (attempt ${event.attempt}/${event.maxAttempts})`,
            { content: event.errorMessage }
          )
        ]

      case 'auto_retry_end':
        if (!event.success && event.finalError) {
          return [this.makeEvent('agent:error', event.finalError)]
        }
        return []

      case 'queue_update':
        return []

      default:
        return []
    }
  }

  private processMessageUpdate(event: PiEvent): StreamEvent[] {
    const ame = event.assistantMessageEvent
    if (!ame) return []

    // Capture model from partial message
    const model = ame.partial?.model ?? event.message?.model
    if (model && !this.model) this.model = model

    console.log(`[PiParser] message_update subtype: ${ame.type}`)

    switch (ame.type) {
      case 'text_delta': {
        const delta = ame.delta ?? ''
        if (!delta) return []
        this.flushThinking()
        return [this.makeEvent('agent:reasoning', delta.slice(0, 300), { content: delta })]
      }

      case 'thinking_delta': {
        const delta = ame.delta ?? ''
        if (!delta) return []
        this.thinkingBuffer += delta
        if (!this.thinkingFlushTimer) {
          this.thinkingFlushTimer = setTimeout(
            () => this.flushThinking(),
            PiParser.THINKING_FLUSH_MS
          )
        }
        return []
      }

      case 'toolcall_end': {
        const tc = ame.toolCall
        if (!tc) return []
        const toolName = tc.name ?? 'unknown'
        const evType = this.classifyTool(toolName)
        let message: string
        if (evType === 'agent:shell-cmd') {
          const cmd =
            typeof tc.arguments === 'object' && tc.arguments !== null
              ? (((tc.arguments as Record<string, unknown>).command as string) ?? '')
              : ''
          message = `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '…' : ''}`
        } else if (evType === 'agent:file-edit') {
          const input = tc.arguments as Record<string, unknown> | undefined
          const filePath = (input?.file_path as string) ?? (input?.path as string) ?? 'file'
          message = `${toolName}: ${filePath}`
        } else {
          message = toolName
        }
        return [
          this.makeEvent(evType, message, {
            toolName,
            toolInput: tc.arguments,
            callId: tc.id
          })
        ]
      }

      case 'done': {
        // Extract usage from final message
        const msg = ame.message
        if (msg) this.accumulateUsage(msg)
        return []
      }

      case 'error': {
        const errMsg = ame.error?.errorMessage ?? 'Agent error'
        this.gotEndEvent = true
        return [this.makeEvent('agent:error', errMsg)]
      }

      default:
        return []
    }
  }

  private accumulateUsage(msg: PiAssistantMessage): void {
    if (!msg.usage) return
    this.cost.inputTokens += (msg.usage.input ?? 0) + (msg.usage.cacheRead ?? 0)
    this.cost.outputTokens += msg.usage.output ?? 0
    if (msg.usage.cost?.total != null) {
      this.cost.costUsd += msg.usage.cost.total
    }
  }

  private classifyTool(toolName: string): StreamEventType {
    if (FILE_EDIT_TOOLS.has(toolName)) return 'agent:file-edit'
    if (SHELL_CMD_TOOLS.has(toolName)) return 'agent:shell-cmd'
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
          (input.file_path as string) ?? (input.path as string) ?? (input.filePath as string) ?? ''
        if (filePath) {
          const action =
            event.toolName === 'write' && !filesChanged.has(filePath) ? 'created' : 'modified'
          filesChanged.set(filePath, action)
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

  private flushThinking(): void {
    if (this.thinkingFlushTimer) {
      clearTimeout(this.thinkingFlushTimer)
      this.thinkingFlushTimer = null
    }
    if (this.thinkingBuffer) {
      const content = this.thinkingBuffer
      this.thinkingBuffer = ''
      this.emit(this.makeEvent('agent:thinking', content.slice(0, 300), { content }))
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
