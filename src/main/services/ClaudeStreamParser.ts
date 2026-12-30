// One instance per terminal.
import { stripAnsi } from '../../shared/stripAnsi'
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData,
  TransportMode,
  PermissionSuggestion,
  SessionEntryRef,
  UsageSource
} from '../../shared/streamEvents'
import { diedUnexpectedly } from '../platform/agentExit'
import { clipToolResult } from '../../shared/streamEvents'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { parseJsonLine } from '../util/ndjson'
import { BackgroundTaskTracker } from './streamParser/BackgroundTaskTracker'
import {
  SYNTHETIC_MODEL,
  fallbackContextLimit,
  learnContextWindows,
  type ModelUsageEntry
} from './streamParser/contextWindow'
import {
  describeImageResult,
  extractTextContent,
  formatToolMessage,
  toolEventType,
  type ImageToolUseResult
} from './streamParser/toolMessages'
import {
  buildClaudeAgentCommands,
  extractLocalCommandOutput,
  parseClaudeCommandsChanged,
  type ClaudeRichCommand
} from './streamParser/claudeCommands'

const MAX_RING_BUFFER = 1000
const streamParseDrops = createRepeatCollapser(60_000)

const TURN_CLOSERS = new Set<string>(['turn:end', 'turn:waiting', 'agent:error', 'agent:complete'])

/**
 * Drops an interrupted turn's start and content, plus `agent:error`, which would end the whole
 * chat session. Session facts still pass: `agent:started` (carries the session id), usage, task
 * events and permission requests, since the CLI waits on an answer.
 */
const INTERRUPTED_TURN_EVENTS = new Set<string>([
  'turn:start',
  'agent:error',
  'agent:warning',
  'agent:reasoning',
  'agent:thinking',
  'agent:tool-use',
  'agent:file-edit',
  'agent:shell-cmd',
  'agent:tool-result',
  'agent:raw'
])

/** A turn with one of these said or did something. */
const TURN_OUTPUT_EVENTS = new Set<string>([
  ...[...INTERRUPTED_TURN_EVENTS].filter((type) => type !== 'turn:start'),
  'agent:compaction'
])

/**
 * Closing events pass while nothing newer was sent, because the Agents panel and background-wait
 * chip need them.
 * Once a newer message is sent they are dropped too, or they would close that message's bubble.
 */
const INTERRUPTED_TURN_CLOSERS = new Set<string>(['turn:end', 'turn:waiting', 'agent:handoff'])

// Real events get big: one Read of a ~250 KB PNG is a ~1 MB line, because the CLI carries the
// base64 twice. The old 512 KB cap reset the parser mid-object and desynced it for the rest of
// the process's life.
const MAX_EVENT_CHARS = 64 * 1024 * 1024
const MAX_STDERR_BUFFER = 4096

// Per-event logging is a synchronous (blocking) pipe write on Windows and sits directly in the
// parse hot path. Off by default; set KLERON_STREAM_DEBUG=1 to re-enable when diagnosing the
// stream.
export const STREAM_DEBUG = process.env.KLERON_STREAM_DEBUG === '1'

interface TurnAccumulator {
  inputTokens: number
  outputTokens: number
  cacheCreateTokens: number
  cacheReadTokens: number
  costUsd: number
}

interface ParsedUsage {
  inputTokens?: number
  outputTokens?: number
  cacheCreateTokens?: number
  cacheReadTokens?: number
  costUsd?: number
}

function emptyTurn(): TurnAccumulator {
  return { inputTokens: 0, outputTokens: 0, cacheCreateTokens: 0, cacheReadTokens: 0, costUsd: 0 }
}

type StreamedKind = 'text' | 'thinking'

interface StreamedBlock {
  kind: StreamedKind

  live: boolean

  emitted: boolean

  sent: string

  heldSpace: string

  ringEvent?: StreamEvent
}

interface StreamedMessage {
  blocks: Map<number, StreamedBlock>

  byKind: Record<StreamedKind, StreamedBlock[]>

  wholeSeen: Record<StreamedKind, number>
}

const PREVIEW_CHARS: Record<StreamedKind, number> = { text: 300, thinking: 150 }

function blockPreview(kind: StreamedKind, text: string): string {
  const preview = text.slice(0, PREVIEW_CHARS[kind])
  return kind === 'text'
    ? preview
    : `Thinking: ${preview}${text.length > PREVIEW_CHARS[kind] ? '…' : ''}`
}

/** The input usage on an `assistant` line (`output_tokens` is a placeholder until `result`). */
interface AssistantUsage {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  cache_miss_reason?: string
}

interface AssistantMessage {
  id?: string
  model?: string
  content?: unknown[]
  usage?: AssistantUsage
}

export type StreamHandler = (obj: Record<string, unknown>) => StreamEvent[]

const IGNORED_EVENTS = ['control_response', 'direct', 'text', 'message']

export interface MidTurnDeath {
  message: string
  signal: string | null
  oomRuledOut: boolean
}

export class ClaudeStreamParser {
  private jsonBuffer = ''
  private braceDepth = 0
  private inString = false
  private escapeNext = false

  private lineBuffer = ''

  private turnOpen = false

  private interruptedTurn: 'stopped' | 'superseded' | null = null

  private awaiting: 'reply' | 'command' | null = null
  private taskNotified = false
  private startedByNotification = false
  private turnHadOutput = false

  private discardingLine = false
  private ringBuffer: StreamEvent[] = []
  private cost: AgentCostData
  private turn: TurnAccumulator = emptyTurn()

  private messageUsage = new Map<
    string,
    { inTok: number; cacheCreate: number; cacheRead: number }
  >()

  private gotResultEvent = false

  private streamedMessages = new Map<string, StreamedMessage>()

  private apiErrorShown = false
  private emittedTextThisTurn = false
  private compactionStarted = false
  private initSlashCommands: string[] = []
  private richCommands: ClaudeRichCommand[] = []
  private skillNames = new Set<string>()
  private terminalCommands = new Set<string>()
  private lastCommandsKey = ''
  private model: string | undefined

  private configuredModel: string | undefined

  private contextLimit: number | undefined

  private contextUsedTokens: number | undefined

  private fiveHourResetsAt: number | undefined

  private fiveHourPercentUsed: number | undefined

  private sevenDayResetsAt: number | undefined

  private sevenDayPercentUsed: number | undefined
  private isUsingOverage = false
  private transportMode: TransportMode

  private initCount = 0
  /** Messages sent, not inits: the CLI also starts turns by itself after a background task. */
  private userTurns: number
  private sessionEntry: SessionEntryRef | undefined

  private turnStartIndex = 0

  private sessionStartedAt: number | undefined

  private rateLimitStatus: string | undefined

  private cacheMissReason: string | undefined

  private stderrBuffer = ''

  private readonly tasks: BackgroundTaskTracker
  private usageSource: UsageSource

  constructor(
    private tabId: string,
    private agentLabel: string,
    private emitFn: (event: StreamEvent) => void,
    private emitCostFn: (cost: AgentCostData) => void,
    private emitHandoffFn: (handoff: HandoffData) => void,
    transportMode: TransportMode = 'one-shot',
    configuredModel?: string,
    usageSource: UsageSource = 'claude',

    private streamReplies?: () => boolean
  ) {
    this.transportMode = transportMode
    // A one-shot run got its only message on the command line.
    this.userTurns = transportMode === 'one-shot' ? 1 : 0
    this.usageSource = usageSource

    // Seed the limit from the model id so the HUD percentage is right from the first usage event.
    // `result.modelUsage` overrides it at the end of the turn.
    if (configuredModel) {
      this.configuredModel = configuredModel
      this.contextLimit = fallbackContextLimit(configuredModel)
    }
    this.tasks = new BackgroundTaskTracker(
      (type, message, extra) => this.makeEvent(type, message, extra),
      STREAM_DEBUG,
      usageSource === 'claude'
    )
    this.cost = {
      agentId: tabId,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      cacheCreateTokens: 0,
      cacheReadTokens: 0
    }
  }

  feedStderr(data: string): void {
    this.stderrBuffer += data
    if (this.stderrBuffer.length > MAX_STDERR_BUFFER) {
      this.stderrBuffer = this.stderrBuffer.slice(-MAX_STDERR_BUFFER)
    }
  }

  /**
   * A parked session waiting on a background task prints nothing, so the idle reaper would kill it
   * before the CLI can auto-resume. The session layer checks this to defer the reap.
   */
  hasPendingBackgroundTasks(): boolean {
    return this.tasks.hasPending()
  }

  /**
   * True between `turn:start` and the turn's closing event. The CLI also starts turns by itself (a
   * finished background task), so this is the only signal that a turn is running which Kleron did
   * not send.
   */
  hasOpenTurn(): boolean {
    return this.turnOpen
  }

  /**
   * Drops the rest of the interrupted turn up to and including its `result`: a late `turn:start`
   * would open a phantom bubble.
   * Only call this when a `result` is coming, or the next real turn is lost.
   */
  markTurnInterrupted(): void {
    this.interruptedTurn = 'stopped'
  }

  /**
   * A newer message was sent before the interrupted turn's `result`. The chat has opened that
   * message's bubble, so drop the interrupted turn's closing events (`INTERRUPTED_TURN_CLOSERS`)
   * too. No-op unless a turn is marked.
   */
  supersedeInterruptedTurn(): void {
    if (this.interruptedTurn) this.interruptedTurn = 'superseded'
  }

  messageSent(text: string): void {
    this.awaiting = text.trimStart().startsWith('/') ? 'command' : 'reply'
  }

  /** Whether the last message sent has yet to have its own turn end. */
  isAwaitingReply(): boolean {
    return this.awaiting !== null
  }

  /** Ends the rows of the tasks still running, for a session that can't report on them any more. */
  closeTasks(): void {
    this.emitEvents(this.tasks.closeAll())
  }

  beginTurn(): void {
    this.userTurns++
  }

  private extractMeaningfulError(): string {
    const clean = stripAnsi(this.stderrBuffer).trim()
    const lines = clean.split('\n').filter((l) => l.trim())
    const tail = lines.slice(-3).join('\n').trim()
    return tail.slice(0, 500) || 'Agent process exited with an error'
  }

  finalize(
    exitCode?: number,
    diedMidTurn?: MidTurnDeath,
    errorOverride?: {
      message: string
      errorCode?: StreamEvent['errorCode']
      oom?: StreamEvent['oom']
    }
  ): void {
    const isErrorExit = exitCode != null && exitCode !== 0
    const hasStderr = this.stderrBuffer.trim().length > 0

    if (this.transportMode === 'stream-session') {
      // A final event the CLI wrote without its trailing newline.
      if (this.lineBuffer && !this.discardingLine) this.emitLine(this.lineBuffer)
      this.lineBuffer = ''

      this.interruptedTurn = null

      this.closeTasks()
      const costPayload = this.buildCostPayload()
      const died =
        !!diedMidTurn &&
        !this.apiErrorShown &&
        diedUnexpectedly({ code: exitCode ?? null, stderr: hasStderr, ...diedMidTurn })
      const cause = died ? { errorCode: 'process-died' as const } : {}
      const hasCost = this.cost.inputTokens > 0 || this.cost.outputTokens > 0
      if (hasCost) {
        this.emitEvents([
          this.makeEvent('agent:cost-update', `Cost: $${this.cost.costUsd.toFixed(4)}`, costPayload)
        ])
        this.emitCostFn(this.buildCostData())
      }
      if (errorOverride) {
        this.emitEvents([
          this.makeEvent('agent:error', errorOverride.message, {
            ...costPayload,
            ...(errorOverride.errorCode !== undefined && { errorCode: errorOverride.errorCode }),
            ...(errorOverride.oom !== undefined && { oom: errorOverride.oom })
          })
        ])
      } else if (isErrorExit && hasStderr) {
        this.emitEvents([
          this.makeEvent('agent:error', this.extractMeaningfulError(), { ...costPayload, ...cause })
        ])
      } else if (diedMidTurn) {
        const { message } = diedMidTurn
        const why = hasStderr ? `${message} ${this.extractMeaningfulError()}` : message
        this.emitEvents([this.makeEvent('agent:error', why, { ...costPayload, ...cause })])
      } else {
        this.emitEvents([this.makeEvent('agent:complete', 'Agent session ended', costPayload)])
      }
      return
    }

    if (this.gotResultEvent) return

    if (isErrorExit && hasStderr) {
      this.emitEvents([this.makeEvent('agent:error', this.extractMeaningfulError())])
      return
    }

    const hasCost = this.cost.inputTokens > 0 || this.cost.outputTokens > 0

    const costPayload = this.buildCostPayload()

    if (hasCost) {
      this.emitEvents([
        this.makeEvent(
          'agent:cost-update',
          `Cost: ${this.cost.inputTokens + this.cost.outputTokens} tokens`,
          costPayload
        )
      ])
      this.emitCostFn(this.buildCostData())
    }

    const parts: string[] = ['Agent finished']
    if (hasCost) {
      parts.push(`${((this.cost.inputTokens + this.cost.outputTokens) / 1000).toFixed(1)}K tokens`)
    }
    this.emitEvents([this.makeEvent('agent:complete', parts.join(' — '), costPayload)])

    const handoff = this.extractHandoff()
    this.emitHandoffFn(handoff)
    this.emitEvents([
      this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`)
    ])
  }

  /**
   * A per-turn CLI's process exited (Cursor `agent --resume`). Emit the final line if it lacked
   * its newline, then a `turn:end` if the turn never got its `result`: an interrupt kills the
   * process before it writes one.
   */
  completeStaleTurn(
    _reason?: string,
    errorOverride?: {
      message: string
      errorCode?: StreamEvent['errorCode']
      oom?: StreamEvent['oom']
    }
  ): void {
    if (this.transportMode !== 'stream-session') return
    if (this.lineBuffer && !this.discardingLine) this.emitLine(this.lineBuffer)
    this.lineBuffer = ''
    if (errorOverride) {
      this.turnOpen = false
      this.emitEvents([
        this.makeEvent('agent:error', errorOverride.message, {
          ...this.buildCostPayload(),
          ...(errorOverride.errorCode !== undefined && { errorCode: errorOverride.errorCode }),
          ...(errorOverride.oom !== undefined && { oom: errorOverride.oom })
        })
      ])
      return
    }
    if (this.turnOpen) {
      this.emitEvents([
        this.makeEvent('turn:end', 'Turn finished (process exit)', this.buildCostPayload())
      ])
    }
  }

  feed(chunk: string): void {
    // A pipe is exact NDJSON, so frame on newlines and one event can never bleed into the next. The
    // brace counter below stays for PTY output, which may be wrapped or full of ANSI.
    if (this.transportMode === 'stream-session') {
      this.feedLines(chunk)
      return
    }

    const clean = stripAnsi(chunk)

    for (const ch of clean) {
      // Skip all control characters (charCode < 0x20) — these are PTY artifacts from line wrapping,
      // cursor movement, etc. Valid JSON never contains raw control chars; they're always escaped
      // (\\n, \\t, \\uXXXX).
      if (ch.charCodeAt(0) < 0x20) continue

      if (this.escapeNext) {
        this.escapeNext = false
        if (this.braceDepth > 0) this.jsonBuffer += ch
        continue
      }

      if (ch === '\\' && this.inString) {
        this.escapeNext = true
        if (this.braceDepth > 0) this.jsonBuffer += ch
        continue
      }

      if (ch === '"' && this.braceDepth > 0) {
        this.inString = !this.inString
        this.jsonBuffer += ch
        continue
      }

      if (!this.inString) {
        if (ch === '{') {
          if (this.braceDepth === 0) {
            this.jsonBuffer = '{'
          } else {
            this.jsonBuffer += ch
          }
          this.braceDepth++
          continue
        }

        if (ch === '}') {
          // A stray `}` outside any object is noise. Counting it would drive the depth negative, and from
          // there no later object ever closes at 0.
          if (this.braceDepth === 0) continue
          this.braceDepth--
          this.jsonBuffer += ch
          if (this.braceDepth === 0) {
            this.emitParsedObject(this.jsonBuffer)
            this.jsonBuffer = ''
            this.inString = false
            this.escapeNext = false
          }
          continue
        }
      }

      if (this.braceDepth > 0) {
        this.jsonBuffer += ch

        if (this.jsonBuffer.length > MAX_EVENT_CHARS) {
          this.emitStreamWarning(this.jsonBuffer.length)
          this.jsonBuffer = ''
          this.braceDepth = 0
          this.inString = false
          this.escapeNext = false
        }
      }
    }
  }

  private feedLines(chunk: string): void {
    let start = 0
    let nl = chunk.indexOf('\n')
    while (nl !== -1) {
      if (this.discardingLine) {
        this.discardingLine = false
      } else {
        const line = this.lineBuffer + chunk.slice(start, nl)
        this.lineBuffer = ''
        this.emitLine(line)
      }
      start = nl + 1
      nl = chunk.indexOf('\n', start)
    }
    if (start >= chunk.length || this.discardingLine) return
    this.lineBuffer += chunk.slice(start)
    if (this.lineBuffer.length > MAX_EVENT_CHARS) {
      this.emitStreamWarning(this.lineBuffer.length)
      this.lineBuffer = ''
      this.discardingLine = true
    }
  }

  private emitLine(line: string): void {
    const trimmed = line.trim()

    // The CLI writes only JSON to stdout; anything else is stray noise.
    if (trimmed.startsWith('{')) this.emitParsedObject(trimmed)
  }

  private emitStreamWarning(chars: number): void {
    const size =
      chars >= 1024 * 1024
        ? `${(chars / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.ceil(chars / 1024)} KB`
    this.emitEvents([
      this.makeEvent(
        'agent:warning',
        `Kleron couldn't read one event from the agent (${size}), so part of this reply may be missing here. The agent kept working.`
      )
    ])
  }

  private emitParsedObject(json: string): void {
    const parsed = parseJsonLine<Record<string, unknown>>(json)
    if (parsed === undefined) {
      const { report, repeats } = streamParseDrops(`parse\u0000${this.transportMode}`, Date.now())
      if (report) {
        recordDiagnostic({
          level: 'warn',
          tag: 'stream:parse',
          msg: 'JSON parse failed; the event was dropped or emitted raw',
          data: {
            chars: json.length,
            transportMode: this.transportMode,
            ...(repeats ? { repeats } : {})
          }
        })
      }

      if (this.transportMode === 'stream-session') this.emitStreamWarning(json.length)
      else this.emitEvents(this.parseLine(json))
      return
    }
    const eventType = parsed.type as string | undefined
    if (STREAM_DEBUG) {
      recordDiagnostic({
        level: 'debug',
        tag: 'stream:parse',
        msg: 'parsed event',
        data: { eventType: eventType ?? null, subtype: parsed.subtype ?? null }
      })
    }

    // An unexpected shape must cost one event, not the stdout handler.
    try {
      this.emitEvents(this.processStreamObject(parsed))
    } catch (err) {
      const { report, repeats } = streamParseDrops(
        `process\u0000${eventType ?? 'unknown'}`,
        Date.now()
      )
      if (report) {
        recordDiagnostic({
          level: 'warn',
          tag: 'stream:parse',
          msg: 'failed to process a parsed event',
          data: {
            eventType: eventType ?? null,
            chars: json.length,
            ...(repeats ? { repeats } : {}),
            error: serializeError(err)
          }
        })
      }
      this.emitStreamWarning(json.length)
    }

    if (eventType === 'result') this.interruptedTurn = null
  }

  private dropsInterrupted(type: string): boolean {
    if (!this.interruptedTurn) return false
    if (INTERRUPTED_TURN_EVENTS.has(type)) return true
    return this.interruptedTurn === 'superseded' && INTERRUPTED_TURN_CLOSERS.has(type)
  }

  private emitEvents(events: StreamEvent[]): void {
    for (const event of events) {
      if (event.type === 'turn:start') this.turnOpen = true
      else if (TURN_CLOSERS.has(event.type)) this.turnOpen = false
      if (TURN_OUTPUT_EVENTS.has(event.type)) this.turnHadOutput = true
      if (this.dropsInterrupted(event.type)) continue
      this.remember(event)
      this.emitFn(event)
    }
  }

  private remember(event: StreamEvent): void {
    this.ringBuffer.push(event)
    if (this.ringBuffer.length > MAX_RING_BUFFER) {
      this.ringBuffer.shift()
      this.turnStartIndex = Math.max(0, this.turnStartIndex - 1)
    }
  }

  private handleStreamEvent(inner: Record<string, unknown>, messageId: string | undefined): void {
    if (!messageId) return

    if (this.interruptedTurn) return
    const index = inner.index
    if (typeof index !== 'number') return
    if (inner.type === 'content_block_start') {
      const type = (inner.content_block as { type?: string } | undefined)?.type
      if (type === 'text' || type === 'thinking') this.streamedBlock(messageId, index, type)
      return
    }
    if (inner.type !== 'content_block_delta') return

    const delta = inner.delta as { type?: string; text?: string; thinking?: string } | undefined
    const kind: StreamedKind | null =
      delta?.type === 'text_delta' ? 'text' : delta?.type === 'thinking_delta' ? 'thinking' : null
    const chunk = kind === 'text' ? delta?.text : delta?.thinking
    if (!kind || typeof chunk !== 'string' || !chunk) return
    const block = this.streamedBlock(messageId, index, kind)
    if (block.live) this.emitDelta(block, chunk)
  }

  private streamedBlock(messageId: string, index: number, kind: StreamedKind): StreamedBlock {
    let message = this.streamedMessages.get(messageId)
    if (!message) {
      message = {
        blocks: new Map(),
        byKind: { text: [], thinking: [] },
        wholeSeen: { text: 0, thinking: 0 }
      }
      this.streamedMessages.set(messageId, message)
    }
    let block = message.blocks.get(index)
    if (!block) {
      block = {
        kind,
        live: this.streamReplies?.() ?? true,
        emitted: false,
        sent: '',
        heldSpace: ''
      }
      message.blocks.set(index, block)
      message.byKind[kind].push(block)
    }
    return block
  }

  private emitDelta(block: StreamedBlock, chunk: string): void {
    let body = chunk
    if (block.kind === 'text') {
      let text = block.heldSpace + chunk
      if (!block.sent) text = text.trimStart()
      body = text.trimEnd()
      block.heldSpace = text.slice(body.length)
    }
    if (!body) return
    const type: StreamEventType = block.kind === 'text' ? 'agent:reasoning' : 'agent:thinking'
    block.emitted = true
    this.turnHadOutput = true
    const before = block.sent.length
    block.sent += body
    if (block.ringEvent) {
      block.ringEvent.content = block.sent

      if (before <= PREVIEW_CHARS[block.kind]) {
        block.ringEvent.message = blockPreview(block.kind, block.sent)
      }
    } else {
      block.ringEvent = this.makeEvent(type, blockPreview(block.kind, block.sent), {
        content: block.sent
      })
      this.remember(block.ringEvent)
    }
    this.emitFn(this.makeEvent(type, '', { content: body }))
  }

  private wasStreamed(messageId: string | undefined, kind: StreamedKind): boolean {
    const message = messageId ? this.streamedMessages.get(messageId) : undefined
    if (!message) return false
    return message.byKind[kind][message.wholeSeen[kind]++]?.emitted === true
  }

  private parseLine(line: string): StreamEvent[] {
    return [this.makeEvent('agent:raw', line.slice(0, 200), { line: line.slice(0, 500) })]
  }

  protected readonly handlers = new Map<string, StreamHandler>([
    ['system', (o) => this.onSystem(o)],
    ['assistant', (o) => this.onAssistant(o)],
    ['user', (o) => this.onUser(o)],
    ['result', (o) => this.onResult(o)],
    ['rate_limit_event', (o) => this.onRateLimit(o)],
    ['usage', (o) => this.onUsage(o)],
    ['control_request', (o) => this.onControlRequest(o)],
    ...IGNORED_EVENTS.map((type): [string, StreamHandler] => [type, () => []])
  ])

  private processStreamObject(obj: Record<string, unknown>): StreamEvent[] {
    const eventType = obj.type as string | undefined

    if (eventType === 'stream_event') {
      const inner = obj.event as Record<string, unknown> | undefined
      if (!inner) return []

      if (!obj.parent_tool_use_id) this.handleStreamEvent(inner, obj.api_message_id as string)
      return []
    }

    // The turn's results are entries too, and an interrupted turn can end on one.
    if ((eventType === 'assistant' || eventType === 'user') && !obj.parent_tool_use_id) {
      if (typeof obj.uuid === 'string' && typeof obj.session_id === 'string')
        this.sessionEntry = { sessionId: obj.session_id, entryId: obj.uuid }
    }

    const handler = eventType ? this.handlers.get(eventType) : undefined
    if (handler) return handler(obj)
    if (eventType && STREAM_DEBUG) {
      recordDiagnostic({
        level: 'debug',
        tag: 'stream:parse',
        msg: 'unhandled event type',
        data: { eventType }
      })
    }
    return []
  }

  private onSystem(obj: Record<string, unknown>): StreamEvent[] {
    switch (obj.subtype) {
      case 'init':
        return this.onInit(obj)
      case 'commands_changed':
        return this.onCommandsChanged(obj)
      case 'background_tasks_changed':
        return this.tasks.onTasksChanged(obj)
      case 'task_started':
        return this.tasks.onTaskStarted(obj)
      case 'task_updated':
        return this.tasks.onTaskUpdated(obj)
      case 'task_notification':
        this.taskNotified = true
        return this.tasks.onTaskNotification(obj)
      case 'status':
        return this.onStatus(obj)
      case 'compact_boundary':
        return this.onCompactBoundary(obj)
      default:
        return []
    }
  }

  private onStatus(obj: Record<string, unknown>): StreamEvent[] {
    if (obj.status === 'compacting') {
      if (this.compactionStarted) return []
      this.compactionStarted = true
      return [
        this.makeEvent('agent:compaction', 'Compacting context…', { compactionPhase: 'started' })
      ]
    }
    const result = obj.compact_result
    if (typeof result === 'string' || obj.status === null) this.compactionStarted = false
    if (typeof result !== 'string' || result === 'success') return []
    const error =
      typeof obj.compact_error === 'string' && obj.compact_error ? obj.compact_error : result
    return [
      this.makeEvent('agent:compaction', `Context compaction failed: ${error}`, {
        compactionPhase: 'failed',
        compactionError: error
      })
    ]
  }

  private onCompactBoundary(obj: Record<string, unknown>): StreamEvent[] {
    this.compactionStarted = false
    // A fork that ends before the boundary would lose the summary.
    this.sessionEntry = undefined
    const meta = (obj.compact_metadata ?? {}) as Record<string, unknown>
    const trigger = meta.trigger === 'manual' ? 'manual' : 'auto'
    const preTokens = this.numberField(meta, ['pre_tokens'])
    const postTokens = this.numberField(meta, ['post_tokens'])
    return [
      this.makeEvent('agent:compaction', `Context compacted (${trigger})`, {
        compactionPhase: 'completed',
        compactionTrigger: trigger,
        ...(preTokens != null && { compactionPreTokens: preTokens }),
        ...(postTokens != null && { compactionPostTokens: postTokens })
      })
    ]
  }

  private onInit(obj: Record<string, unknown>): StreamEvent[] {
    const model = (obj.model as string) ?? 'unknown'
    const sessionId = obj.session_id as string | undefined

    const auth = typeof obj.apiKeySource === 'string' ? { apiKeySource: obj.apiKeySource } : {}
    this.model = model
    this.turn = emptyTurn()
    this.startedByNotification = this.taskNotified
    this.taskNotified = false
    this.turnHadOutput = false
    this.sessionEntry = undefined
    this.apiErrorShown = false
    this.emittedTextThisTurn = false
    this.compactionStarted = false
    this.messageUsage.clear()
    this.streamedMessages.clear()
    this.cacheMissReason = undefined
    if (this.contextLimit == null)
      this.contextLimit = fallbackContextLimit(this.configuredModel ?? model)
    this.initCount++
    if (this.initCount === 1) this.sessionStartedAt = Date.now()

    const commandEvent = this.ingestInitCommands(obj)

    if (this.transportMode === 'stream-session') {
      this.turnStartIndex = this.ringBuffer.length
      const events: StreamEvent[] = []
      if (this.initCount === 1) {
        events.push(
          this.makeEvent('agent:started', `Agent started (${model})`, {
            model,
            ...(sessionId && { sessionId }),
            ...auth
          })
        )
        events.push(this.makeUsageEvent())
      }
      if (commandEvent) events.push(commandEvent)
      events.push(
        this.makeEvent('turn:start', `Turn started (${model})`, {
          model,
          ...(sessionId && { sessionId }),
          ...auth
        })
      )
      return events
    }

    const events: StreamEvent[] = [
      this.makeEvent('agent:started', `Agent started (${model})`, {
        model,
        ...(sessionId && { sessionId }),
        ...auth
      })
    ]
    if (this.initCount === 1) {
      events.push(this.makeUsageEvent())
    }
    if (commandEvent) events.push(commandEvent)
    return events
  }

  /** Record `slash_commands`, `skills`, and `terminal_slash_commands` from `system/init`. */
  private ingestInitCommands(obj: Record<string, unknown>): StreamEvent | null {
    if (Array.isArray(obj.terminal_slash_commands)) {
      this.terminalCommands = new Set(
        obj.terminal_slash_commands
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    }
    if (Array.isArray(obj.skills)) {
      this.skillNames = new Set(
        obj.skills
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    }
    if (Array.isArray(obj.slash_commands)) {
      this.initSlashCommands = obj.slash_commands.filter(
        (s): s is string => typeof s === 'string' && s.trim().length > 0
      )
    }
    if (this.initSlashCommands.length === 0 && this.richCommands.length === 0) return null
    return this.buildCommandsEventIfChanged()
  }

  /** `system/commands_changed`: full slash-command catalog with descriptions and hints. */
  private onCommandsChanged(obj: Record<string, unknown>): StreamEvent[] {
    const parsed = parseClaudeCommandsChanged(obj.commands)
    if (parsed.length === 0) return []
    this.richCommands = parsed
    const event = this.buildCommandsEventIfChanged()
    return event ? [event] : []
  }

  private buildCommandsEventIfChanged(): StreamEvent | null {
    const commands = buildClaudeAgentCommands({
      initNames: this.initSlashCommands,
      richCommands: this.richCommands,
      skillNames: this.skillNames,
      terminalCommands: this.terminalCommands
    })
    const key = JSON.stringify(commands)
    if (key === this.lastCommandsKey) return null
    this.lastCommandsKey = key
    return this.makeEvent('agent:commands', '', { commands })
  }

  private onAssistant(obj: Record<string, unknown>): StreamEvent[] {
    const msg = obj.message as AssistantMessage | undefined
    if (!msg) return []

    // A non-null `parent_tool_use_id` means the message came from inside a subagent. It must not
    // count toward the parent's reasoning, tool use or usage; its blocks become steps on the
    // spawning task.
    const parentToolUseId = obj.parent_tool_use_id as string | null | undefined
    if (parentToolUseId) return this.routeSubagentMessage(obj, msg, parentToolUseId)

    // `<synthetic>` marks CLI-written lines (slash-command output, API errors), not a real model.
    if (msg.model && msg.model !== SYNTHETIC_MODEL) {
      this.model = msg.model
      if (this.contextLimit == null)
        this.contextLimit = fallbackContextLimit(this.configuredModel ?? msg.model)
    }

    const results: StreamEvent[] = msg.usage ? this.countUsage(msg.id, msg.usage) : []

    if (!msg.content) return results

    for (const block of msg.content) {
      const b = block as {
        type: string
        text?: string
        thinking?: string
        name?: string
        input?: Record<string, unknown>
        id?: string
      }

      if (
        typeof obj.error !== 'string' &&
        (b.type === 'text' || b.type === 'thinking') &&
        this.wasStreamed(msg.id, b.type)
      ) {
        continue
      }

      if (b.type === 'thinking' && b.thinking) {
        results.push(
          this.makeEvent('agent:thinking', blockPreview('thinking', b.thinking), {
            content: b.thinking
          })
        )
      } else if (b.type === 'text' && b.text?.trim()) {
        const isLocal =
          msg.model === SYNTHETIC_MODEL || typeof obj.local_command_source === 'string'
        const full = (isLocal ? stripAnsi(b.text) : b.text).trim()
        if (!full) continue
        this.emittedTextThisTurn = true
        if (typeof obj.error === 'string') {
          this.apiErrorShown = true
          results.push(this.makeEvent('agent:warning', full))
        } else {
          results.push(
            this.makeEvent('agent:reasoning', blockPreview('text', full), { content: full })
          )
        }
      } else if (b.type === 'tool_use' && b.name) {
        const evType = toolEventType(b.name)
        results.push(
          this.makeEvent(evType, formatToolMessage(b.name, b.input), {
            toolName: b.name,
            toolInput: b.input,
            callId: b.id
          })
        )
      }
    }
    return results
  }

  private routeSubagentMessage(
    obj: Record<string, unknown>,
    msg: AssistantMessage,
    parentToolUseId: string
  ): StreamEvent[] {
    if (!msg.content) return []
    const taskDescription = obj.task_description as string | undefined
    const subagentType = obj.subagent_type as string | undefined
    const events: StreamEvent[] = []
    for (const block of msg.content) {
      const b = block as {
        type: string
        text?: string
        name?: string
        input?: Record<string, unknown>
        id?: string
      }
      if (b.type === 'text' && b.text?.trim()) {
        events.push(
          ...this.tasks.routeSubagentStep(
            parentToolUseId,
            { kind: 'text', timestamp: Date.now(), text: b.text.trim() },
            taskDescription,
            subagentType,
            msg.model
          )
        )
      } else if (b.type === 'tool_use' && b.name) {
        events.push(
          ...this.tasks.routeSubagentStep(
            parentToolUseId,
            {
              kind: 'tool-use',
              timestamp: Date.now(),
              toolName: b.name,
              toolInput: b.input,
              callId: b.id
            },
            taskDescription,
            subagentType,
            msg.model
          )
        )
      }
    }
    return events
  }

  /**
   * Add an assistant message's input usage to the turn and the session. Claude repeats the same
   * usage on every content block's line of one message, so only the growth since the message's
   * last line counts.
   */
  private countUsage(messageId: string | undefined, usage: AssistantUsage): StreamEvent[] {
    const inTok = usage.input_tokens ?? 0
    const cacheCreate = usage.cache_creation_input_tokens ?? 0
    const cacheRead = usage.cache_read_input_tokens ?? 0

    let deltaIn = inTok
    let deltaCacheCreate = cacheCreate
    let deltaCacheRead = cacheRead

    if (messageId) {
      const prev = this.messageUsage.get(messageId) ?? {
        inTok: 0,
        cacheCreate: 0,
        cacheRead: 0
      }
      deltaIn = inTok - prev.inTok
      deltaCacheCreate = cacheCreate - prev.cacheCreate
      deltaCacheRead = cacheRead - prev.cacheRead
      this.messageUsage.set(messageId, { inTok, cacheCreate, cacheRead })
    }

    this.turn.inputTokens += deltaIn
    this.turn.cacheCreateTokens += deltaCacheCreate
    this.turn.cacheReadTokens += deltaCacheRead

    this.cost.inputTokens += deltaIn
    this.cost.cacheCreateTokens += deltaCacheCreate
    this.cost.cacheReadTokens += deltaCacheRead
    this.emitCostFn(this.buildCostData())

    if (usage.cache_miss_reason) {
      this.cacheMissReason = usage.cache_miss_reason
    }

    const used = inTok + cacheCreate + cacheRead
    if (used > 0) {
      this.contextUsedTokens = used
      return [this.makeUsageEvent()]
    }
    return []
  }

  /**
   * Claude never emits a top-level `tool_result`; this is the only path its results arrive on, so
   * dropping this case leaves every tool card without output.
   * With `parent_tool_use_id` the result belongs to a subagent and becomes a step on its task.
   */
  private onUser(obj: Record<string, unknown>): StreamEvent[] {
    const parentToolUseId = obj.parent_tool_use_id as string | null | undefined
    const msg = obj.message as { content?: unknown } | undefined

    // Local commands run without the model (e.g. `/context`, or `/usage` on older CLI builds or
    // replayed frames) return string content wrapped in `<local-command-stdout>` or
    // `<local-command-stderr>`. Skip `/compact`: `system/compact_boundary` already renders its
    // divider.
    if (typeof msg?.content === 'string') {
      if (parentToolUseId) return []
      const localRun = obj.local_command_run as { command?: unknown } | undefined
      if (localRun?.command === 'compact') return []
      const output = extractLocalCommandOutput(msg.content)
      if (!output) return []
      const events: StreamEvent[] = []
      if (output.stdout) {
        this.emittedTextThisTurn = true
        events.push(
          this.makeEvent('agent:reasoning', blockPreview('text', output.stdout), {
            content: output.stdout
          })
        )
      }
      if (output.stderr) {
        this.emittedTextThisTurn = true
        events.push(this.makeEvent('agent:warning', output.stderr))
      }
      return events
    }

    if (!Array.isArray(msg?.content)) return []
    const events: StreamEvent[] = []
    for (const block of msg.content) {
      const b = block as {
        type?: string
        tool_use_id?: string
        content?: unknown
        is_error?: boolean
      }
      if (b.type !== 'tool_result') continue
      const text =
        extractTextContent(b.content) ||
        describeImageResult(b.content, obj.tool_use_result as ImageToolUseResult | undefined)
      const isError = b.is_error ?? false
      if (parentToolUseId) {
        events.push(
          ...this.tasks.routeSubagentStep(parentToolUseId, {
            kind: 'tool-result',
            timestamp: Date.now(),
            text: text.slice(0, 500),
            callId: b.tool_use_id,
            isError
          })
        )
        continue
      }
      events.push(
        this.makeEvent(
          'agent:tool-result',
          `Result: ${text.slice(0, 100)}${text.length > 100 ? '…' : ''}`,
          { callId: b.tool_use_id, ...clipToolResult(text), isError }
        )
      )
    }
    return events
  }

  /**
   * The CLI runs a finished background task's notification as a turn of its own, ahead of a message
   * sent meanwhile. Anything unclear counts as an answer, or that message's reply would stay open.
   */
  private answeredNothing(result: Record<string, unknown>): boolean {
    const origin = result.origin as { kind?: string } | undefined
    const byNotification = origin?.kind
      ? origin.kind === 'task-notification'
      : this.startedByNotification
    return (
      byNotification &&
      !this.turnHadOutput &&
      !this.interruptedTurn &&
      this.awaiting !== 'command' &&
      this.turn.outputTokens === 0 &&
      result.is_error !== true &&
      typeof result.local_command !== 'string'
    )
  }

  private onResult(obj: Record<string, unknown>): StreamEvent[] {
    this.streamedMessages.clear()
    const cost = obj.total_cost_usd as number | undefined
    const duration = obj.duration_ms as number | undefined
    const usage = this.extractUsage(obj)
    const modelUsage = obj.modelUsage as Record<string, ModelUsageEntry> | undefined

    // `result` tokens are per turn and exclude subagents, but total_cost_usd is cumulative across
    // the CLI session. Correct the running totals by the delta, so a turn doesn't overwrite earlier
    // ones.
    if (usage?.inputTokens != null) {
      this.cost.inputTokens += usage.inputTokens - this.turn.inputTokens
      this.turn.inputTokens = usage.inputTokens
    }
    if (usage?.outputTokens != null) {
      this.cost.outputTokens += usage.outputTokens - this.turn.outputTokens
      this.turn.outputTokens = usage.outputTokens
    }
    if (usage?.cacheCreateTokens != null) {
      const delta = usage.cacheCreateTokens - this.turn.cacheCreateTokens
      this.cost.cacheCreateTokens += delta
      this.turn.cacheCreateTokens = usage.cacheCreateTokens
    }
    if (usage?.cacheReadTokens != null) {
      const delta = usage.cacheReadTokens - this.turn.cacheReadTokens
      this.cost.cacheReadTokens += delta
      this.turn.cacheReadTokens = usage.cacheReadTokens
    }
    const reportedCost = cost ?? usage?.costUsd
    if (reportedCost != null) {
      this.turn.costUsd = reportedCost - this.cost.costUsd
      this.cost.costUsd = reportedCost
    }
    this.gotResultEvent = true

    if (modelUsage) {
      const parentLimit = learnContextWindows(modelUsage, this.model, this.configuredModel)
      if (parentLimit) this.contextLimit = parentLimit
    }

    const events: StreamEvent[] = []

    if (this.contextUsedTokens != null) events.push(this.makeUsageEvent())

    const answeredNothing = this.answeredNothing(obj)
    if (!answeredNothing) this.awaiting = null
    const ending = answeredNothing && { answeredNothing }
    const costPayload = this.buildCostPayload()
    events.push(
      this.makeEvent('agent:cost-update', `Cost: $${this.cost.costUsd.toFixed(4)}`, costPayload)
    )
    this.emitCostFn(this.buildCostData())

    // A failed turn has `is_error` while its subtype can still be `success`. Warn only:
    // `agent:error` would end a session whose process is healthy. A user interrupt
    // (`aborted_streaming`) is not a failure.
    const alreadyShown = this.apiErrorShown
    const hadText = this.emittedTextThisTurn
    this.apiErrorShown = false
    this.emittedTextThisTurn = false

    // Fallback for local-command turns whose output arrived only on `result`.
    if (
      !hadText &&
      obj.is_error !== true &&
      typeof obj.local_command === 'string' &&
      obj.local_command !== 'compact' &&
      typeof obj.result === 'string'
    ) {
      const text = stripAnsi(obj.result).trim()
      if (text) {
        events.push(
          this.makeEvent('agent:reasoning', blockPreview('text', text), { content: text })
        )
      }
    }
    if (
      obj.is_error === true &&
      obj.terminal_reason !== 'aborted_streaming' &&
      obj.subtype !== 'error' &&
      !alreadyShown
    ) {
      const errors = Array.isArray(obj.errors) ? obj.errors : []
      const failureText =
        (typeof errors[0] === 'string' && errors[0].trim()) ||
        (typeof obj.result === 'string' && obj.result.trim()) ||
        'The agent could not complete this turn.'
      events.push(this.makeEvent('agent:warning', failureText))
    }

    if (obj.subtype === 'error') {
      const errMsg = (obj.error as string) ?? 'Agent error'
      events.push(this.makeEvent('agent:error', errMsg))
    } else if (this.transportMode === 'stream-session') {
      // A turn can end while background tasks still run; the CLI auto-resumes when they finish. It is
      // parked, not finished, so emit `turn:waiting`.
      const pendingTasks = this.tasks.pending()
      const entry = this.sessionEntry && { sessionEntry: this.sessionEntry }
      if (pendingTasks.length > 0) {
        const label =
          pendingTasks.length === 1
            ? 'Waiting on 1 background task'
            : `Waiting on ${pendingTasks.length} background tasks`
        events.push(
          this.makeEvent('turn:waiting', label, {
            ...costPayload,
            ...ending,
            ...entry,
            pendingTasks
          })
        )
      } else {
        const parts: string[] = ['Turn finished']
        if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
        if (cost != null) parts.push(`$${cost.toFixed(4)}`)
        events.push(
          this.makeEvent('turn:end', parts.join(' \u2014 '), {
            ...costPayload,
            ...ending,
            ...entry
          })
        )
      }

      const handoff = this.extractHandoff()
      this.emitHandoffFn(handoff)
      events.push(
        this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`)
      )
    } else {
      const parts: string[] = ['Agent finished']
      if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
      if (cost != null) parts.push(`$${cost.toFixed(4)}`)
      events.push(this.makeEvent('agent:complete', parts.join(' \u2014 '), costPayload))

      const handoff = this.extractHandoff()
      this.emitHandoffFn(handoff)
      events.push(
        this.makeEvent('agent:handoff', `Handoff: ${handoff.filesChanged.length} file(s)`)
      )
    }
    return events
  }

  private onRateLimit(obj: Record<string, unknown>): StreamEvent[] {
    const info = obj.rate_limit_info as
      | {
          status?: string
          resetsAt?: number
          rateLimitType?: string
          isUsingOverage?: boolean
          percentUsed?: number
          unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }>
        }
      | undefined
    if (!info) return []
    if (STREAM_DEBUG) {
      recordDiagnostic({
        level: 'debug',
        tag: 'stream:parse',
        msg: 'rate limit info',
        data: { info }
      })
    }
    if (info.unifiedWindows && typeof info.unifiedWindows === 'object') {
      const fiveHour = info.unifiedWindows.five_hour
      if (fiveHour) {
        if (typeof fiveHour.resetsAt === 'number') this.fiveHourResetsAt = fiveHour.resetsAt
        if (typeof fiveHour.utilization === 'number') {
          this.fiveHourPercentUsed = Math.round(fiveHour.utilization * 100)
        }
      }
      const sevenDay = info.unifiedWindows.seven_day
      if (sevenDay) {
        if (typeof sevenDay.resetsAt === 'number') this.sevenDayResetsAt = sevenDay.resetsAt
        if (typeof sevenDay.utilization === 'number') {
          this.sevenDayPercentUsed = Math.round(sevenDay.utilization * 100)
        }
      }

      if (typeof info.resetsAt === 'number') {
        if (info.rateLimitType === 'seven_day' && this.sevenDayResetsAt == null) {
          this.sevenDayResetsAt = info.resetsAt
        } else if (
          (info.rateLimitType === 'five_hour' || info.rateLimitType == null) &&
          this.fiveHourResetsAt == null
        ) {
          this.fiveHourResetsAt = info.resetsAt
        }
      }
    } else {
      const isSevenDay = info.rateLimitType === 'seven_day'
      const isFiveHour = info.rateLimitType === 'five_hour' || info.rateLimitType == null
      if (isFiveHour) {
        if (typeof info.resetsAt === 'number') this.fiveHourResetsAt = info.resetsAt
        if (typeof info.percentUsed === 'number') this.fiveHourPercentUsed = info.percentUsed
      } else if (isSevenDay) {
        if (typeof info.resetsAt === 'number') this.sevenDayResetsAt = info.resetsAt
        if (typeof info.percentUsed === 'number') this.sevenDayPercentUsed = info.percentUsed
      }
    }
    if (typeof info.isUsingOverage === 'boolean') {
      this.isUsingOverage = info.isUsingOverage
    }
    if (info.status) {
      this.rateLimitStatus =
        info.status === 'allowed' || !info.rateLimitType
          ? info.status
          : `${info.status}:${info.rateLimitType}`
    }
    return [this.makeUsageEvent()]
  }

  private onUsage(obj: Record<string, unknown>): StreamEvent[] {
    const usage = this.extractUsage(obj)
    if (!usage) return []
    if (usage.inputTokens != null) this.cost.inputTokens += usage.inputTokens
    if (usage.outputTokens != null) this.cost.outputTokens += usage.outputTokens
    if (usage.cacheCreateTokens != null) this.cost.cacheCreateTokens += usage.cacheCreateTokens
    if (usage.cacheReadTokens != null) this.cost.cacheReadTokens += usage.cacheReadTokens
    if (usage.costUsd != null) this.cost.costUsd = usage.costUsd
    this.emitCostFn(this.buildCostData())
    return [this.makeUsageEvent()]
  }

  private onControlRequest(obj: Record<string, unknown>): StreamEvent[] {
    const req = obj.request as
      | {
          subtype?: string
          tool_name?: string
          display_name?: string
          input?: Record<string, unknown>
          description?: string
          tool_use_id?: string
          permission_suggestions?: Array<Record<string, unknown>>
        }
      | undefined
    const requestId = obj.request_id as string | undefined
    if (req?.subtype !== 'can_use_tool' || !requestId || !req.tool_name) return []
    return [
      this.makeEvent(
        'agent:permission-request',
        `Permission requested: ${req.display_name ?? req.tool_name}`,
        {
          toolName: req.tool_name,
          permission: {
            requestId,
            toolName: req.tool_name,
            toolInput: req.input ?? {},
            description: req.description,
            toolUseId: req.tool_use_id,
            permissionSuggestions: req.permission_suggestions as PermissionSuggestion[] | undefined
          }
        }
      )
    ]
  }

  private buildCostData(): AgentCostData {
    return {
      ...this.cost,
      turnInputTokens: this.turn.inputTokens,
      turnOutputTokens: this.turn.outputTokens,
      turnCostUsd: this.turn.costUsd
    }
  }

  private buildCostPayload(): Partial<StreamEvent> {
    return this.buildCostData()
  }

  private numberField(obj: Record<string, unknown>, keys: string[]): number | undefined {
    for (const key of keys) {
      const value = obj[key]
      if (typeof value === 'number' && Number.isFinite(value)) return value
    }
    return undefined
  }

  private extractUsage(obj: Record<string, unknown>): ParsedUsage | undefined {
    const raw =
      obj.usage && typeof obj.usage === 'object'
        ? ({ ...(obj.usage as Record<string, unknown>), ...obj } as Record<string, unknown>)
        : obj
    const usage: ParsedUsage = {}
    usage.inputTokens = this.numberField(raw, [
      'input_tokens',
      'inputTokens',
      'prompt_tokens',
      'promptTokens'
    ])
    usage.outputTokens = this.numberField(raw, [
      'output_tokens',
      'outputTokens',
      'completion_tokens',
      'completionTokens'
    ])
    usage.cacheCreateTokens = this.numberField(raw, [
      'cache_creation_input_tokens',
      'cacheCreateTokens',
      'cache_write_input_tokens'
    ])
    usage.cacheReadTokens = this.numberField(raw, [
      'cache_read_input_tokens',
      'cacheReadTokens',
      'cached_input_tokens'
    ])
    usage.costUsd = this.numberField(raw, ['total_cost_usd', 'cost_usd', 'costUsd'])
    return Object.values(usage).some((value) => value != null) ? usage : undefined
  }

  protected makeEvent(
    type: StreamEventType,
    message: string,
    extra?: Partial<StreamEvent>
  ): StreamEvent {
    return {
      type,
      message,
      agentId: this.tabId,
      agentLabel: this.agentLabel,
      timestamp: Date.now(),
      ...extra
    }
  }

  private makeUsageEvent(): StreamEvent {
    return this.makeEvent('agent:usage', 'usage snapshot', {
      usageSource: this.usageSource,
      inputTokens: this.cost.inputTokens,
      outputTokens: this.cost.outputTokens,
      costUsd: this.cost.costUsd,
      cacheCreateTokens: this.cost.cacheCreateTokens,
      cacheReadTokens: this.cost.cacheReadTokens,
      turnInputTokens: this.turn.inputTokens,
      turnOutputTokens: this.turn.outputTokens,
      turnCostUsd: this.turn.costUsd,
      ...(this.contextUsedTokens != null && { contextUsedTokens: this.contextUsedTokens }),
      ...(this.contextLimit != null && { contextLimit: this.contextLimit }),
      ...(this.fiveHourResetsAt != null && { fiveHourResetsAt: this.fiveHourResetsAt }),
      ...(this.fiveHourPercentUsed != null && { fiveHourPercentUsed: this.fiveHourPercentUsed }),
      ...(this.sevenDayResetsAt != null && { sevenDayResetsAt: this.sevenDayResetsAt }),
      ...(this.sevenDayPercentUsed != null && { sevenDayPercentUsed: this.sevenDayPercentUsed }),
      isUsingOverage: this.isUsingOverage,
      ...(this.model && { model: this.model }),
      turnCount: this.userTurns,
      ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt }),
      ...(this.rateLimitStatus && { rateLimitStatus: this.rateLimitStatus }),
      ...(this.cacheMissReason && { cacheMissReason: this.cacheMissReason })
    })
  }

  private extractHandoff(): HandoffData {
    const filesChanged = new Map<string, 'created' | 'modified' | 'deleted'>()

    const events =
      this.transportMode === 'stream-session'
        ? this.ringBuffer.slice(this.turnStartIndex)
        : this.ringBuffer
    for (const event of events) {
      if (event.type === 'agent:file-edit' && event.toolName && event.toolInput) {
        const input = event.toolInput as Record<string, unknown>
        const filePath =
          (input.file_path as string) ?? (input.path as string) ?? (input.filePath as string) ?? ''
        if (filePath) {
          const action =
            event.toolName === 'Write' && !filesChanged.has(filePath) ? 'created' : 'modified'
          filesChanged.set(filePath, action)
        }
      }
    }

    return {
      agentId: this.tabId,
      agentLabel: this.agentLabel,
      completedAt: Date.now(),
      filesChanged: [...filesChanged.entries()].map(([path, action]) => ({ path, action })),
      cost: { ...this.cost }
    }
  }
}
