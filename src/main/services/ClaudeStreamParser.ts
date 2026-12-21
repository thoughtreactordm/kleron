// ---------------------------------------------------------------------------
// ClaudeStreamParser — per-terminal parser for Claude Code's stream-json
// ---------------------------------------------------------------------------
// Turns the CLI's NDJSON (pipe) or brace-framed (PTY) output into
// StreamEvents. Each top-level event `type` has its own handler in `handlers`;
// `CursorStreamParser` adds the Cursor `agent` CLI's extensions on top.
// Electron-free: the service in `StreamParserService.ts` does the broadcasting.

import { stripAnsi } from '../../shared/stripAnsi'
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData,
  TransportMode,
  PermissionSuggestion,
  UsageSource
} from '../../shared/streamEvents'
import { clipToolResult } from '../../shared/streamEvents'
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
/** Events that end a stream-session turn. */
const TURN_CLOSERS = new Set<string>(['turn:end', 'turn:waiting', 'agent:error', 'agent:complete'])
/**
 * Events of an interrupted turn that never reach the chat (see
 * `markTurnInterrupted`): its start and content. `agent:error` is here too: the
 * chat ends the whole session on it. Session facts pass: `agent:started`
 * (carries the CLI session id), usage and cost, task events (a background task
 * outlives its turn) and permission requests (the CLI waits on an answer).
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
/**
 * An interrupted turn's closing events. They pass while nothing newer was sent:
 * the chat has no bubble for them to close, and the Agents panel and the
 * background-wait chip still need them. Once a newer message is sent they are
 * dropped too, because the chat has opened that message's bubble and they would
 * close it (see `supersedeInterruptedTurn`).
 */
const INTERRUPTED_TURN_CLOSERS = new Set<string>(['turn:end', 'turn:waiting', 'agent:handoff'])
// Safety cap on a single stream event. Real events get big: one Read of a
// ~250 KB PNG is a ~1 MB `user` line, because the CLI carries the base64 twice
// (the tool_result block and `tool_use_result.file`). The old 512 KB cap reset
// the parser mid-object and desynced it for the rest of the process's life.
const MAX_EVENT_CHARS = 64 * 1024 * 1024
const MAX_STDERR_BUFFER = 4096

// Per-event logging is a synchronous (blocking) pipe write on Windows and sits
// directly in the parse hot path. Off by default; set KLERON_STREAM_DEBUG=1
// to re-enable when diagnosing the stream.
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

/** One content block being streamed as deltas (`--include-partial-messages`). */
interface StreamedBlock {
  kind: StreamedKind
  /**
   * Decided once, when the block is first seen, from the `streamReplies` setting.
   * A block that is not live emits no deltas and renders from its whole-block line.
   */
  live: boolean
  /** Set when the block's first delta is emitted; its whole-block line is then skipped. */
  emitted: boolean
  /** Text emitted so far (text blocks: trimmed at the start, and at the end until more follows). */
  sent: string
  /** Trailing whitespace of a text block, held back until more text follows. */
  heldSpace: string
  /** The block's single ring-buffer event, updated in place as deltas arrive. */
  ringEvent?: StreamEvent
}

/** Streaming bookkeeping for one API message, keyed by its id. */
interface StreamedMessage {
  /** Lookup by content-block index. */
  blocks: Map<number, StreamedBlock>
  /** Blocks per kind, in the order the whole-block lines will carry them. */
  byKind: Record<StreamedKind, StreamedBlock[]>
  /** Blocks the whole-block `assistant` lines have carried so far, per kind. */
  wholeSeen: Record<StreamedKind, number>
}

/** Characters of a block the chat-facing `message` previews. */
const PREVIEW_CHARS: Record<StreamedKind, number> = { text: 300, thinking: 150 }

/** The `message` of a whole text or thinking block's event. */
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

/** The `message` of an `assistant` line. */
interface AssistantMessage {
  id?: string
  model?: string
  content?: unknown[]
  usage?: AssistantUsage
}

/** Handles one top-level stream-json event. */
export type StreamHandler = (obj: Record<string, unknown>) => StreamEvent[]

/** Event types with no stream value. */
const IGNORED_EVENTS = [
  'control_response', // ack of a host→CLI control_request (set_permission_mode, etc.)
  'direct', // CLI direct output (non-agent text)
  'text', // Raw text content block
  'message' // Anthropic API message wrapper
]

export class ClaudeStreamParser {
  private jsonBuffer = ''
  private braceDepth = 0
  private inString = false
  private escapeNext = false
  /** Partial NDJSON line carried across chunks (stream-session pipes only). */
  private lineBuffer = ''
  /** A stream-session turn started and hasn't ended, for `completeStaleTurn`. */
  private turnOpen = false
  /**
   * `stopped` by `markTurnInterrupted`, `superseded` by `supersedeInterruptedTurn`;
   * back to `null` at the turn's `result` or at exit.
   */
  private interruptedTurn: 'stopped' | 'superseded' | null = null
  /** An over-cap line is being dropped up to its terminating newline. */
  private discardingLine = false
  private ringBuffer: StreamEvent[] = []
  private cost: AgentCostData
  private turn: TurnAccumulator = emptyTurn()
  /**
   * Usage already contributed by message ID within the current turn.
   * Claude stream-json emits repeated assistant frames for each content block
   * of the same message with identical usage. Tracking per-message usage
   * ensures multi-block assistant responses are counted exactly once.
   */
  private messageUsage = new Map<
    string,
    { inTok: number; cacheCreate: number; cacheRead: number }
  >()
  /** True if we received a `result` event with authoritative totals. */
  private gotResultEvent = false
  /**
   * Messages whose text or thinking was streamed as deltas, by API message id.
   * The whole-block `assistant` line still follows every block, so this lets the
   * `assistant` case skip what was already emitted. Cleared per turn on init.
   */
  private streamedMessages = new Map<string, StreamedMessage>()
  /** An API-error `assistant` line was already shown this turn, so its `result` adds no second warning. */
  private apiErrorShown = false
  /** Whether this turn has already emitted visible text or a warning (guards result-only local-command fallback). */
  private emittedTextThisTurn = false
  /** Slash command names from the most recent `system/init`. */
  private initSlashCommands: string[] = []
  /** Structured command list from `system/commands_changed` (richer descriptions & hints). */
  private richCommands: ClaudeRichCommand[] = []
  /** Skill names (lowercased) reported by `system/init.skills`. */
  private skillNames = new Set<string>()
  /** Terminal-only command names (lowercased) reported by `system/init.terminal_slash_commands`. */
  private terminalCommands = new Set<string>()
  /** Fingerprint of the last emitted `agent:commands` list to avoid redundant re-broadcasts on every turn. */
  private lastCommandsKey = ''
  /** Most recent model name (from system/init or assistant messages). */
  private model: string | undefined
  /**
   * Configured model id from `--model` (retains the `[1m]` marker the stream
   * strips). Seeds the fallback context limit before the `result` event.
   */
  private configuredModel: string | undefined
  /** Authoritative model context window — overridden by `result.modelUsage`. */
  private contextLimit: number | undefined
  /** Tokens occupying context on the most recent assistant turn. */
  private contextUsedTokens: number | undefined
  /** 5h rate-limit reset (unix seconds) — from `rate_limit_event`. */
  private fiveHourResetsAt: number | undefined
  /** Actual 5h window usage percentage (0–100) from the API. */
  private fiveHourPercentUsed: number | undefined
  /** 7-day rate-limit reset (unix seconds) — from `rate_limit_event` with `rateLimitType: 'seven_day'`. */
  private sevenDayResetsAt: number | undefined
  /** Actual 7-day window usage percentage (0–100) from the API. */
  private sevenDayPercentUsed: number | undefined
  private isUsingOverage = false
  private transportMode: TransportMode
  /** Number of system/init events received — distinguishes first turn from subsequent. */
  private initCount = 0
  /** Ring buffer index marking the start of the current turn (stream-session only). */
  private turnStartIndex = 0
  /** Timestamp (ms) of the first system/init event — session start time. */
  private sessionStartedAt: number | undefined
  /** Most recent rate-limit status string from rate_limit_event. */
  private rateLimitStatus: string | undefined
  /** Most recent cache miss reason (e.g. "tools_changed"). */
  private cacheMissReason: string | undefined
  /** Rolling buffer of recent stderr output — consumed by finalize on error exit. */
  private stderrBuffer = ''
  /** Background tasks and subagents (`system/task_*`). */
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
    /** Asked once per content block; false shows that block whole. Omitted: stream. */
    private streamReplies?: () => boolean
  ) {
    this.transportMode = transportMode
    this.usageSource = usageSource
    // Seed the context limit from the configured model id so the HUD
    // percentage is correct from the first usage event, not just after the
    // end-of-turn `result` event. `result.modelUsage` still overrides this
    // with the authoritative window when it arrives.
    if (configuredModel) {
      this.configuredModel = configuredModel
      this.contextLimit = fallbackContextLimit(configuredModel)
    }
    this.tasks = new BackgroundTaskTracker(
      (type, message, extra) => this.makeEvent(type, message, extra),
      STREAM_DEBUG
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
   * True while background tasks are in flight for this terminal. A parked
   * session waiting on a long `run_in_background` Bash / sub-agent produces no
   * stdout, so the idle reaper would otherwise kill it before the CLI can
   * auto-resume — the session layer consults this to defer the reap.
   */
  hasPendingBackgroundTasks(): boolean {
    return this.tasks.hasPending()
  }

  /**
   * True between `turn:start` and the turn's closing event. The CLI also starts
   * turns by itself (a finished background task), so this is the only signal
   * that a turn is running which Kleron did not send.
   */
  hasOpenTurn(): boolean {
    return this.turnOpen
  }

  /**
   * The current turn was interrupted, and the chat has already closed it. Drop
   * its remaining start and content (`INTERRUPTED_TURN_EVENTS`) up to and
   * including its `result`: the CLI can start a turn stopped before it began,
   * and a late `turn:start` would open a phantom bubble. Its closing events
   * still pass, unless `supersedeInterruptedTurn` follows. The parser's own
   * state still follows every event.
   * Only call this when a `result` is coming, or the next real turn is lost.
   */
  markTurnInterrupted(): void {
    this.interruptedTurn = 'stopped'
  }

  /**
   * A newer message was sent before the interrupted turn's `result`. The chat
   * has opened that message's bubble, so drop the interrupted turn's closing
   * events (`INTERRUPTED_TURN_CLOSERS`) too. No-op unless a turn is marked.
   */
  supersedeInterruptedTurn(): void {
    if (this.interruptedTurn) this.interruptedTurn = 'superseded'
  }

  private extractMeaningfulError(): string {
    const clean = stripAnsi(this.stderrBuffer).trim()
    const lines = clean.split('\n').filter((l) => l.trim())
    const tail = lines.slice(-3).join('\n').trim()
    return tail.slice(0, 500) || 'Agent process exited with an error'
  }

  /**
   * Called when the process exits. Behavior varies by transport mode:
   *
   * - **one-shot**: If no `result` event was received (e.g. Cursor agents),
   *   emit a final cost/complete/handoff based on accumulated usage.
   * - **stream-session**: Emit `agent:complete` — this is the true
   *   session-end event. Per-turn completions are handled by `turn:end`. A
   *   session that died mid-turn (`diedMidTurn`) or exited non-zero with
   *   stderr emits `agent:error` instead, so the turn reads as failed.
   */
  finalize(
    exitCode?: number,
    diedMidTurn?: string,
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
      // The session end is not part of an interrupted turn: always report it.
      this.interruptedTurn = null
      // The session is over and no snapshot will arrive. The renderer's
      // backgroundTasks store only reacts to agent:task-* events (nothing there
      // drops a terminal's running rows on agent:complete), so close them here.
      this.emitEvents(this.tasks.closeUnregisteredRows())
      const costPayload = this.buildCostPayload()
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
        this.emitEvents([this.makeEvent('agent:error', this.extractMeaningfulError(), costPayload)])
      } else if (diedMidTurn) {
        const why = hasStderr ? `${diedMidTurn} ${this.extractMeaningfulError()}` : diedMidTurn
        this.emitEvents([this.makeEvent('agent:error', why, costPayload)])
      } else {
        this.emitEvents([this.makeEvent('agent:complete', 'Agent session ended', costPayload)])
      }
      return
    }

    // One-shot: if we already got a result event (which may have emitted its
    // own agent:error or agent:complete), nothing more to do.
    if (this.gotResultEvent) return

    // Non-zero exit with stderr content — surface the real error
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
   * A per-turn CLI's process exited (Cursor `agent --resume`). Emit the final
   * line if it lacked its newline, then a `turn:end` if the turn never got its
   * `result`: an interrupt kills the process before it writes one.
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
    // Stream sessions read the CLI's stdout over a pipe, which is exact NDJSON:
    // one event per line, no ANSI or wrapping noise. Frame on newlines so one
    // event can never bleed into the next. The brace counter below stays for
    // PTY output, which may be wrapped or escape-laden.
    if (this.transportMode === 'stream-session') {
      this.feedLines(chunk)
      return
    }

    const clean = stripAnsi(chunk)

    for (const ch of clean) {
      // Skip all control characters (charCode < 0x20) — these are PTY artifacts
      // from line wrapping, cursor movement, etc. Valid JSON never contains raw
      // control chars; they're always escaped (\\n, \\t, \\uXXXX).
      if (ch.charCodeAt(0) < 0x20) continue

      // Track JSON string boundaries so braces inside strings are ignored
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
            // Start of a new top-level JSON object
            this.jsonBuffer = '{'
          } else {
            this.jsonBuffer += ch
          }
          this.braceDepth++
          continue
        }

        if (ch === '}') {
          // A stray `}` outside any object is noise. Counting it would drive the
          // depth negative, and from there no later object ever closes at 0.
          if (this.braceDepth === 0) continue
          this.braceDepth--
          this.jsonBuffer += ch
          if (this.braceDepth === 0) {
            // Complete JSON object — parse it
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
        // Safety: if buffer grows beyond limit, the JSON is malformed — reset
        if (this.jsonBuffer.length > MAX_EVENT_CHARS) {
          this.emitStreamWarning(this.jsonBuffer.length)
          this.jsonBuffer = ''
          this.braceDepth = 0
          this.inString = false
          this.escapeNext = false
        }
      }
      // Characters outside a JSON object are ignored (PTY wrapping noise, etc.)
    }
  }

  /** NDJSON framing for pipe transports — see `feed`. */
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

  /**
   * Tell the chat an agent event was dropped instead of going silent. The
   * agent itself is unaffected; only Kleron's copy of that event is missing.
   */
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
      console.warn(`[StreamParser] JSON parse failed (${json.length} chars):`, json.slice(0, 200))
      // A pipe line is a whole event, so a parse failure lost a real one. PTY
      // output is noisier: emit it as raw, as before.
      if (this.transportMode === 'stream-session') this.emitStreamWarning(json.length)
      else this.emitEvents(this.parseLine(json))
      return
    }
    const eventType = parsed.type as string | undefined
    if (STREAM_DEBUG) {
      console.log(
        `[StreamParser] Parsed event: ${eventType}${parsed.subtype ? `/${parsed.subtype}` : ''}`
      )
    }
    // An unexpected shape must cost one event, not the stdout handler.
    try {
      this.emitEvents(this.processStreamObject(parsed))
    } catch (err) {
      console.warn(`[StreamParser] failed to process ${eventType ?? 'unknown'} event:`, err)
      this.emitStreamWarning(json.length)
    }
    // A `result` ends the interrupted turn; whatever follows is the next turn.
    if (eventType === 'result') this.interruptedTurn = null
  }

  /** Whether an event of the interrupted turn is kept from the chat (see `markTurnInterrupted`). */
  private dropsInterrupted(type: string): boolean {
    if (!this.interruptedTurn) return false
    if (INTERRUPTED_TURN_EVENTS.has(type)) return true
    return this.interruptedTurn === 'superseded' && INTERRUPTED_TURN_CLOSERS.has(type)
  }

  private emitEvents(events: StreamEvent[]): void {
    for (const event of events) {
      if (event.type === 'turn:start') this.turnOpen = true
      else if (TURN_CLOSERS.has(event.type)) this.turnOpen = false
      if (this.dropsInterrupted(event.type)) continue
      this.remember(event)
      this.emitFn(event)
    }
  }

  private remember(event: StreamEvent): void {
    this.ringBuffer.push(event)
    if (this.ringBuffer.length > MAX_RING_BUFFER) this.ringBuffer.shift()
  }

  /**
   * Streamed text and thinking: the `stream_event` lines `--include-partial-messages`
   * adds. Deltas go out one by one as plain `agent:reasoning` / `agent:thinking`
   * events (house pattern, as the other brands); the ring buffer keeps ONE event
   * per block, shaped like the whole-block event, so handoff extraction is unchanged.
   */
  private handleStreamEvent(inner: Record<string, unknown>, messageId: string | undefined): void {
    if (!messageId) return
    // Deltas bypass `emitEvents`, so an interrupted turn's are dropped here; its
    // whole-block lines then go through `emitEvents` and are dropped there.
    if (this.interruptedTurn) return
    const index = inner.index
    if (typeof index !== 'number') return
    if (inner.type === 'content_block_start') {
      const type = (inner.content_block as { type?: string } | undefined)?.type
      if (type === 'text' || type === 'thinking') this.streamedBlock(messageId, index, type)
      return
    }
    if (inner.type !== 'content_block_delta') return
    // input_json_delta / signature_delta are ignored: tool calls come from the whole line.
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
      // Whole-block text is trimmed: drop leading whitespace, hold trailing whitespace
      // until more text follows, and emit nothing for a block that is only whitespace.
      let text = block.heldSpace + chunk
      if (!block.sent) text = text.trimStart()
      body = text.trimEnd()
      block.heldSpace = text.slice(body.length)
    }
    if (!body) return
    const type: StreamEventType = block.kind === 'text' ? 'agent:reasoning' : 'agent:thinking'
    block.emitted = true
    const before = block.sent.length
    block.sent += body
    if (block.ringEvent) {
      block.ringEvent.content = block.sent
      // Slicing flattens the accumulated string, so only do it while the preview can still change.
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

  /** True when the next whole-block text/thinking line of `messageId` was already streamed. */
  private wasStreamed(messageId: string | undefined, kind: StreamedKind): boolean {
    const message = messageId ? this.streamedMessages.get(messageId) : undefined
    if (!message) return false
    return message.byKind[kind][message.wholeSeen[kind]++]?.emitted === true
  }

  private parseLine(line: string): StreamEvent[] {
    // Fallback for malformed content — emit as raw
    return [this.makeEvent('agent:raw', line.slice(0, 200), { line: line.slice(0, 500) })]
  }

  /** Handlers by top-level event `type`. A dialect subclass adds its own. */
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

    // Unwrap stream_event envelope from Claude CLI
    if (eventType === 'stream_event') {
      const inner = obj.event as Record<string, unknown> | undefined
      if (!inner) return []
      // A subagent's stream (non-null parent) is routed from its whole lines, not streamed.
      if (!obj.parent_tool_use_id) this.handleStreamEvent(inner, obj.api_message_id as string)
      return []
    }

    const handler = eventType ? this.handlers.get(eventType) : undefined
    if (handler) return handler(obj)
    if (eventType && STREAM_DEBUG) {
      console.warn(`[StreamParser] Unhandled event type: ${eventType}`)
    }
    return []
  }

  private onSystem(obj: Record<string, unknown>): StreamEvent[] {
    // Background-task lifecycle (a `run_in_background` Bash, or a
    // `Task`/sub-agent): see `BackgroundTaskTracker`.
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
        return this.tasks.onTaskNotification(obj)
      case 'status':
        return this.onStatus(obj)
      case 'compact_boundary':
        return this.onCompactBoundary(obj)
      default:
        return []
    }
  }

  /**
   * `system/status`: `status: 'compacting'` opens a compaction. It closes with
   * `status: null` plus `compact_result`; on success the `compact_boundary`
   * that follows reports the numbers, so only a failure is emitted here.
   * (Wire shape captured from Claude Code 2.1.352, spec-chat-compaction §4.)
   */
  private onStatus(obj: Record<string, unknown>): StreamEvent[] {
    if (obj.status === 'compacting') {
      return [
        this.makeEvent('agent:compaction', 'Compacting context…', { compactionPhase: 'started' })
      ]
    }
    const result = obj.compact_result
    if (typeof result !== 'string' || result === 'success') return []
    // Not seen live: a failed compaction's field names are a best guess.
    const error =
      typeof obj.compact_error === 'string' && obj.compact_error ? obj.compact_error : result
    return [
      this.makeEvent('agent:compaction', `Context compaction failed: ${error}`, {
        compactionPhase: 'failed',
        compactionError: error
      })
    ]
  }

  /** `system/compact_boundary`: a compaction finished, with its token counts. */
  private onCompactBoundary(obj: Record<string, unknown>): StreamEvent[] {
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

  /** `system/init`: a new turn (and, the first time, the session) starts. */
  private onInit(obj: Record<string, unknown>): StreamEvent[] {
    const model = (obj.model as string) ?? 'unknown'
    const sessionId = obj.session_id as string | undefined
    // Where the CLI's credentials came from: `none` on a subscription login,
    // `ANTHROPIC_API_KEY` on the env key an API-billed Familiar run sets.
    const auth = typeof obj.apiKeySource === 'string' ? { apiKeySource: obj.apiKeySource } : {}
    this.model = model
    this.turn = emptyTurn()
    this.apiErrorShown = false
    this.emittedTextThisTurn = false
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

    // Messages produced INSIDE a subagent carry a non-null
    // `parent_tool_use_id` (the spawning `Agent`/`Task` tool_use id), plus
    // `subagent_type` / `task_description`. They must not contribute to
    // the parent's reasoning/tool-use/usage — instead each content block
    // becomes a `subagentStep` on the spawning background task. See
    // `routeSubagentStep` for the task-lookup/synthesis rule.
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

      // Text and thinking already streamed as deltas are not emitted again.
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
          // API failure: the text is the CLI's error message, not Claude's reply.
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

  /** Each text / tool_use block of a subagent's message, as a step on its task. */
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
      // `thinking` blocks have no SubagentStep representation — dropped,
      // same as they would be if the model chose not to think aloud.
    }
    return events
  }

  /**
   * Add an assistant message's input usage to the turn and the session. Claude
   * repeats the same usage on every content block's line of one message, so
   * only the growth since the message's last line counts.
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

    // Context occupancy is as of the last request input (fresh input plus
    // both cache buckets). assistant.usage.output_tokens is a placeholder
    // (authoritative output arrives on the result event), so output
    // tokens are excluded from totals and context occupancy mid-turn.
    const used = inTok + cacheCreate + cacheRead
    if (used > 0) {
      this.contextUsedTokens = used
      return [this.makeUsageEvent()]
    }
    return []
  }

  /**
   * Top-level `user` messages: Cursor echoes the user's own prompt back
   * this way (nothing to do with it), and Claude wraps every tool_result
   * — including its own top-level tool calls' — in one of these (mirrors
   * the Anthropic Messages API, where a tool_result is sent back as a
   * `user`-role turn). Claude never emits a top-level `tool_result`, so
   * this is the ONLY path its results arrive on; dropping the whole case
   * meant no Claude tool call ever produced an `agent:tool-result` at all
   * (tool cards showed no output, and GeneratingIndicator's "Editing
   * files… x/N done" — which counts results by callId — was pinned at 0).
   * Split by `parent_tool_use_id`: absent/null is the agent's own tool
   * call, which takes the same route as Cursor's top-level `tool_result`;
   * present means a subagent's tool_result, which nothing else reads, so
   * those route onto the spawning task as steps instead.
   * An echoed user prompt carries no `tool_result` block and so yields
   * nothing either way.
   */
  private onUser(obj: Record<string, unknown>): StreamEvent[] {
    const parentToolUseId = obj.parent_tool_use_id as string | null | undefined
    const msg = obj.message as { content?: unknown } | undefined

    // Local commands run by Claude CLI without the model (e.g. `/context`,
    // `/usage` on older CLI builds or replayed frames) return string content
    // wrapped in `<local-command-stdout>` / `<local-command-stderr>`. Skip
    // `/compact`: `system/compact_boundary` already renders its divider.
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

  private onResult(obj: Record<string, unknown>): StreamEvent[] {
    // Nothing is held while the session idles between turns.
    this.streamedMessages.clear()
    const cost = obj.total_cost_usd as number | undefined
    const duration = obj.duration_ms as number | undefined
    const usage = this.extractUsage(obj)
    const modelUsage = obj.modelUsage as Record<string, ModelUsageEntry> | undefined

    // Result event carries authoritative turn totals for tokens (excluding
    // subagent tokens), while total_cost_usd is cumulative across the CLI
    // session (including subagents, matching modelUsage.costUSD).
    // Correct session running totals by the delta between authoritative and
    // accumulated turn values so multi-turn sessions do not overwrite
    // earlier turns' contributions.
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

    // Authoritative context window from modelUsage. Use the parent model's
    // window (subagents appear in modelUsage too), and remember every window
    // under the reported id and canonicalModel, plus the parent's under the
    // configured id, so later sessions seed their fallback from turn 1.
    if (modelUsage) {
      const parentLimit = learnContextWindows(modelUsage, this.model, this.configuredModel)
      if (parentLimit) this.contextLimit = parentLimit
    }

    const events: StreamEvent[] = []
    // Emit a fresh usage snapshot now that contextLimit may have been upgraded.
    if (this.contextUsedTokens != null) events.push(this.makeUsageEvent())

    // Emit cost update with both session and per-turn values
    const costPayload = this.buildCostPayload()
    events.push(
      this.makeEvent('agent:cost-update', `Cost: $${this.cost.costUsd.toFixed(4)}`, costPayload)
    )
    this.emitCostFn(this.buildCostData())

    // Claude Code marks a failed turn with `is_error` (subtype stays `success`,
    // `error_max_turns` or `error_during_execution`). Warn rather than error:
    // `agent:error` would end a session whose process is still healthy. A user
    // interrupt (`aborted_streaming`) is not a failure.
    // A preceding API-error line already showed this failure, and the existing
    // `subtype === 'error'` branch below reports its own `agent:error`.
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
      // A turn can end while background tasks are still running. The CLI
      // keeps the session alive and auto-resumes when they complete, so this
      // is *parked*, not finished \u2014 emit `turn:waiting` so the UI shows a
      // waiting affordance instead of a completed turn.
      const pendingTasks = this.tasks.pending()
      if (pendingTasks.length > 0) {
        const label =
          pendingTasks.length === 1
            ? 'Waiting on 1 background task'
            : `Waiting on ${pendingTasks.length} background tasks`
        events.push(
          this.makeEvent('turn:waiting', label, {
            ...costPayload,
            pendingTaskCount: pendingTasks.length,
            pendingTasks
          })
        )
      } else {
        const parts: string[] = ['Turn finished']
        if (duration != null) parts.push(`${(duration / 1000).toFixed(1)}s`)
        if (cost != null) parts.push(`$${cost.toFixed(4)}`)
        events.push(this.makeEvent('turn:end', parts.join(' \u2014 '), costPayload))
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

      // Emit structured handoff on successful completion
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
    if (STREAM_DEBUG) console.log('[StreamParser] rate_limit_info:', JSON.stringify(info))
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
      // Fall back to top-level resetsAt if the matching window omitted it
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
      // Model-scoped extra keys (e.g. seven_day_opus) require new StreamEvent fields; skipped for now.
    } else {
      // Fallback for older CLIs emitting percentUsed on the single window event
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
    // The CLI asks the host to authorize a tool when launched with
    // `--permission-prompt-tool stdio`. We surface `can_use_tool` to the
    // renderer as a permission card; the renderer replies via
    // `claudeStream:respondToPermission`, which writes the control_response.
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
      turnCacheCreateTokens: this.turn.cacheCreateTokens,
      turnCacheReadTokens: this.turn.cacheReadTokens,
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

  /** Snapshot the current context window + 5h rate-limit state for the chat HUD. */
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
      turnCount: this.initCount,
      ...(this.sessionStartedAt != null && { sessionStartedAt: this.sessionStartedAt }),
      ...(this.rateLimitStatus && { rateLimitStatus: this.rateLimitStatus }),
      ...(this.cacheMissReason && { cacheMissReason: this.cacheMissReason })
    })
  }

  /** Extract structured handoff data from the ring buffer on agent completion.
   *  In stream-session mode, scopes to the current turn only. */
  private extractHandoff(): HandoffData {
    const filesChanged = new Map<string, 'created' | 'modified' | 'deleted'>()
    const decisions: string[] = []
    const warnings: string[] = []

    const events =
      this.transportMode === 'stream-session'
        ? this.ringBuffer.slice(this.turnStartIndex)
        : this.ringBuffer
    for (const event of events) {
      // Extract file changes from file-edit tool-use events
      if (event.type === 'agent:file-edit' && event.toolName && event.toolInput) {
        const input = event.toolInput as Record<string, unknown>
        const filePath =
          (input.file_path as string) ?? (input.path as string) ?? (input.filePath as string) ?? ''
        if (filePath) {
          // Write = created (or modified if already seen), Edit = modified
          const action =
            event.toolName === 'Write' && !filesChanged.has(filePath) ? 'created' : 'modified'
          filesChanged.set(filePath, action)
        }
      }

      // Best-effort decision extraction from reasoning events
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
        // Best-effort warning extraction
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

      // Extract warnings from error tool results
      if (event.type === 'agent:tool-result' && event.isError && event.content) {
        warnings.push(event.content.slice(0, 200))
      }
    }

    return {
      agentId: this.tabId,
      agentLabel: this.agentLabel,
      completedAt: Date.now(),
      filesChanged: [...filesChanged.entries()].map(([path, action]) => ({ path, action })),
      decisions: decisions.slice(0, 20),
      warnings: warnings.slice(0, 20),
      cost: { ...this.cost }
    }
  }
}
