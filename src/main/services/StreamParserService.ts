// ---------------------------------------------------------------------------
// StreamParserService — main-process stream-json parser for agent PTY output
// ---------------------------------------------------------------------------

import { broadcast } from './windowBroadcast'
import { stripAnsi } from '../../shared/stripAnsi'
import type {
  StreamEvent,
  StreamEventType,
  AgentCostData,
  HandoffData,
  TransportMode,
  BackgroundTask,
  SubagentStep,
  UsageSource,
  PermissionRequest
} from '../../shared/streamEvents'
import { clipToolResult } from '../../shared/streamEvents'

const FILE_EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SHELL_CMD_TOOLS = new Set(['Bash'])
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
const STREAM_DEBUG = process.env.KLERON_STREAM_DEBUG === '1'

// ---------------------------------------------------------------------------
// AgentParser — per-terminal parser instance
// ---------------------------------------------------------------------------

// Model families whose *native* context window is 1M even without the `[1m]`
// beta marker. The stream echoes the bare API name (e.g. "claude-opus-4-8"),
// and the configured id for these carries no marker either, so they must be
// recognized by name — otherwise they'd be scored against the 200k fallback
// until the end-of-turn `result` event arrives, inflating the HUD past 100% on
// turn 1. Opus 4.6 is deliberately absent: it is 200k unless the explicit
// `claude-opus-4-6[1m]` variant is selected.
const NATIVE_1M_MODEL = /opus-5|opus-4-8|opus-4-7|sonnet-5|haiku-5|fable/

/** `message.model` the CLI stamps on lines it wrote itself (not a model that replied). */
const SYNTHETIC_MODEL = '<synthetic>'

// Bare Claude CLI aliases (`--model haiku`). The CLI resolves them, and from
// 2.1.294 all three point at 1M-window models (Opus 5.5 / Sonnet 5.5 / Haiku
// 5.5). An older CLI still on a 200k model is corrected by the `result` event.
const NATIVE_1M_ALIAS = /^(opus|sonnet|haiku)$/

// Context windows learned from authoritative `result.modelUsage`. Keyed by the
// id the CLI reports, its `canonicalModel`, and Kleron's configured id (the
// value the fallback is looked up with), so a model's true window seeds the
// fallback from turn 1 of later sessions. Persists across parser instances for
// this process; re-learned after an app restart, with no on-disk state.
const learnedContextWindows = new Map<string, number>()

type ModelUsageEntry = { contextWindow?: number; canonicalModel?: string }

/**
 * The parent model's context window from `result.modelUsage`. Subagent models
 * are listed there too, so taking the largest window would let a subagent on a
 * bigger-window model shrink the parent's ctx bar. Matches the session's model
 * (the `system/init` name) by id or `canonicalModel`; falls back to the only
 * entry, then to the largest when nothing matches.
 */
export function parentContextWindow(
  modelUsage: Record<string, ModelUsageEntry>,
  model: string | undefined
): number | undefined {
  const entries = Object.entries(modelUsage).filter(
    ([, e]) => typeof e?.contextWindow === 'number' && e.contextWindow > 0
  )
  if (!entries.length) return undefined
  if (model) {
    const bare = model.replace(/\[1m\]$/i, '')
    const hit = entries.find(
      ([id, e]) =>
        id.replace(/\[1m\]$/i, '') === bare || e.canonicalModel === bare || id.startsWith(bare)
    )
    if (hit) return hit[1].contextWindow
  }
  if (entries.length === 1) return entries[0][1].contextWindow
  return Math.max(...entries.map(([, e]) => e.contextWindow as number))
}

// Fallback context-window limit per model. Used until the CLI's `result` event
// reports an authoritative `modelUsage.<model>.contextWindow`.
//
// Resolution order: (1) a window already learned from a prior `result` this
// process; (2) the `[1m]` beta marker, which only survives on the *configured*
// model id (the value passed to `--model`, e.g. "claude-opus-4-6[1m]"); (3) a
// known natively-1M family or bare CLI alias. The model name echoed in the stream's `system/init`
// / `assistant` events is the bare API name with any marker stripped, so prefer
// the configured id when known.
function fallbackContextLimit(model: string | undefined): number {
  if (!model) return 200_000
  const learned = learnedContextWindows.get(model)
  if (learned) return learned
  if (/\[1m\]/.test(model)) return 1_000_000
  if (NATIVE_1M_MODEL.test(model) || NATIVE_1M_ALIAS.test(model)) return 1_000_000
  return 200_000
}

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

/** The `tool_use_result` Claude attaches to a Read of an image file. */
interface ImageToolUseResult {
  type?: string
  file?: {
    type?: string
    originalSize?: number
    dimensions?: {
      originalWidth?: number
      originalHeight?: number
      displayWidth?: number
      displayHeight?: number
    }
  }
}

/**
 * One-line stand-in for an image tool_result, e.g. "Image: 2560×1640 PNG,
 * 244 KB (sent to the model at 2000×1281)". The base64 itself never leaves the
 * parser. Returns '' when the result carries no image.
 */
function describeImageResult(content: unknown, meta: ImageToolUseResult | undefined): string {
  if (!Array.isArray(content)) return ''
  const images = (
    content as Array<{ type?: string; source?: { media_type?: string; data?: string } }>
  ).filter((c) => c.type === 'image')
  if (images.length === 0) return ''
  const kb = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1024))} KB`
  const format = (mediaType: string | undefined): string =>
    (mediaType?.split('/')[1] ?? 'image').toUpperCase()

  // Read of one image file: the CLI reports the real file size and dimensions.
  const file = meta?.type === 'image' ? meta.file : undefined
  if (images.length === 1 && file) {
    const d = file.dimensions
    const parts = [
      d?.originalWidth && d.originalHeight ? `${d.originalWidth}×${d.originalHeight}` : '',
      format(file.type ?? images[0].source?.media_type)
    ].filter(Boolean)
    let line = `Image: ${parts.join(' ')}`
    if (file.originalSize) line += `, ${kb(file.originalSize)}`
    if (
      d?.displayWidth &&
      d.displayHeight &&
      (d.displayWidth !== d.originalWidth || d.displayHeight !== d.originalHeight)
    ) {
      line += ` (sent to the model at ${d.displayWidth}×${d.displayHeight})`
    }
    return line
  }
  // Anything else (MCP screenshots, several images): what the payload says.
  return images
    .map((img) => {
      const b64 = img.source?.data?.length ?? 0
      return `Image: ${format(img.source?.media_type)}${b64 ? `, ${kb((b64 * 3) / 4)}` : ''}`
    })
    .join('\n')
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

export class AgentParser {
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
  /**
   * In-flight background tasks, keyed by CLI `task_id`. Populated from
   * `system/task_started`; entries are removed when they reach a terminal
   * status (`task_updated`/`task_notification`). Deliberately NOT reset on
   * `system/init` — a background task outlives the turn that spawned it, and
   * the CLI auto-resumes the conversation when it completes. A non-empty map at
   * `result` time means the turn is *parked*, not finished (→ `turn:waiting`).
   */
  private backgroundTasks = new Map<string, BackgroundTask>()
  /**
   * Task ids known to be a spawned agent (`task_started` carried a subagent
   * signal), tracked separately from `backgroundTasks` because `task_updated`
   * already deletes the entry on its terminal patch — by the time
   * `task_notification` arrives (always after `task_updated` in the observed
   * ordering) the main map no longer has it. Cleared alongside the task at
   * `task_notification`.
   */
  private subagentTaskIds = new Set<string>()
  /**
   * Tasks whose `task_updated` terminal patch already removed them from
   * `backgroundTasks`, parked here until their `task_notification` arrives so
   * that notification's `agent:task-done` carries the real label/toolUseId/
   * subagent prompt rather than a stub. Insertion-ordered and capped — a task
   * that ends with no notification is evicted once the cap is hit.
   */
  private endedTasks = new Map<string, BackgroundTask>()
  private static readonly MAX_ENDED_TASKS = 100
  /**
   * The `tool_use_id` of the call that first spawned each subagent task, kept
   * after the task ends. A subagent resumed with `SendMessage` reuses its
   * `task_id`, but the second `task_started` carries the SendMessage call's id
   * while the resumed subagent's own messages stay tagged with the original
   * spawning id — so the task keeps routing by the id it was spawned with.
   * Insertion-ordered and capped like `endedTasks`.
   */
  private spawnToolUseIds = new Map<string, string>()
  /**
   * Rows `routeSubagentStep` emitted for a child message whose spawning call is
   * not in `backgroundTasks` (keyed by that call's `tool_use_id`). They are not
   * registered, so no `task_updated` / `task_notification` ever finishes them;
   * `system/background_tasks_changed` clears them once the CLI stops listing
   * them. Insertion-ordered and capped like `endedTasks`.
   */
  private unregisteredRows = new Map<string, BackgroundTask>()
  /** Accumulates Cursor thinking deltas until `thinking/completed`. */
  private cursorThinkingBuffer = ''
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
    return this.backgroundTasks.size > 0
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

  /** Extract plain text from an Anthropic `tool_result` content field — a
   *  bare string, or an array of content blocks (text blocks joined in
   *  order, other block types dropped). Shared by the top-level `tool_result`
   *  case and child tool_results nested in `user` messages. */
  private extractTextContent(raw: unknown): string {
    if (typeof raw === 'string') return raw
    if (Array.isArray(raw)) {
      return (raw as Array<{ type?: string; text?: string }>)
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text)
        .join('\n')
    }
    return ''
  }

  /** Find the in-flight background task whose `tool_use_id` matches a child
   *  message's `parent_tool_use_id`. Linear scan — the map holds at most a
   *  handful of concurrent background tasks per terminal. */
  private findTaskByToolUseId(toolUseId: string): BackgroundTask | undefined {
    for (const task of this.backgroundTasks.values()) {
      if (task.toolUseId === toolUseId) return task
    }
    return undefined
  }

  /**
   * Route one unit of a subagent's own activity (a text / tool_use /
   * tool_result block from a message tagged with `parent_tool_use_id`) onto
   * its spawning task as an `agent:task-updated` event, instead of letting it
   * leak into the parent's round as `agent:reasoning` / `agent:tool-use` /
   * `agent:tool-result`.
   *
   * `task_started` normally registers the task (keyed by the spawning tool's
   * `tool_use_id`) before any child message arrives — confirmed by the
   * captured wire format (`docs/logs/claude-subagent-stream-capture-*.ndjson`):
   * `task_started` is line 8, the first tagged child message is line 13.
   *
   * The miss branch below (defensive; not observed with the real CLI) must
   * NOT register anything in `backgroundTasks`/`subagentTaskIds`: we have no
   * CLI `task_id` yet, and a synthetic entry keyed by the tool_use_id would
   * never be reconciled or cleared by the real `task_updated`/
   * `task_notification` (which key by `task_id`) — that would permanently
   * wedge `hasPendingBackgroundTasks()` true and turn every later `result`
   * into `turn:waiting`, defeating the idle-reaper guard. Instead it emits a
   * one-off, unregistered task snapshot on `agent:task-updated`; the renderer
   * creates-or-merges by `backgroundTask.id`, and the real `task_started` /
   * `task_notification` (if they still arrive) resolve it normally once seen.
   */
  private routeSubagentStep(
    parentToolUseId: string,
    step: SubagentStep,
    taskDescription?: string,
    subagentType?: string,
    model?: string
  ): StreamEvent[] {
    const task = this.findTaskByToolUseId(parentToolUseId)
    if (task) {
      // `subagent` (the full prompt) already went out on task-started; the
      // renderer merges by id, so re-sending it per step is wasted IPC. The one
      // exception is the model the subagent actually replied with (the spawn
      // only carried the alias, or nothing): sent when first seen or changed.
      // Kept on the registry record so the task's later events carry it too.
      const actual = model && model !== SYNTHETIC_MODEL ? model : undefined
      let subagent: BackgroundTask['subagent']
      if (actual && task.subagent?.model !== actual) {
        task.subagent = { source: 'claude-native', ...task.subagent, model: actual }
        subagent = { source: 'claude-native', model: actual }
      }
      return [
        this.makeEvent('agent:task-updated', task.label, {
          backgroundTask: { ...task, subagent },
          subagentStep: step
        })
      ]
    }
    if (STREAM_DEBUG) {
      console.warn(
        `[StreamParser] Child message for unregistered task (tool_use_id=${parentToolUseId}) — emitting an unregistered snapshot`
      )
    }
    const ephemeral: BackgroundTask = {
      id: parentToolUseId,
      toolUseId: parentToolUseId,
      taskType: 'local_agent',
      label: taskDescription || 'Subagent',
      startedAt: Date.now(),
      status: 'running',
      subagent: {
        source: 'claude-native',
        ...(subagentType != null && { role: subagentType }),
        ...(model && model !== SYNTHETIC_MODEL && { model })
      }
    }
    if (!this.unregisteredRows.has(parentToolUseId)) {
      this.unregisteredRows.set(parentToolUseId, ephemeral)
      if (this.unregisteredRows.size > AgentParser.MAX_ENDED_TASKS) {
        const oldest = this.unregisteredRows.keys().next().value
        if (oldest !== undefined) this.unregisteredRows.delete(oldest)
      }
    }
    return [
      this.makeEvent('agent:task-updated', ephemeral.label, {
        backgroundTask: ephemeral,
        subagentStep: step
      })
    ]
  }

  /**
   * Close every unregistered row with the terminal event a real finish
   * produces, and stop tracking them. Called when `system/background_tasks_changed`
   * reports an EMPTY list (the CLI has nothing running, so any row still shown
   * as running is stale) and when the session ends.
   *
   * Only an empty snapshot is a safe signal: rows are keyed by a tool_use_id
   * while snapshots list task_ids, so a non-empty snapshot cannot say whether a
   * given row's subagent is among the running tasks. Trade-off: a stale row can
   * outlive its subagent until all background work has finished. Registered
   * tasks are not touched; they keep their lifecycle from `task_updated` /
   * `task_notification`, whereas unregistered rows have no terminal event.
   */
  private closeUnregisteredRows(): StreamEvent[] {
    const events: StreamEvent[] = []
    for (const [id, row] of this.unregisteredRows) {
      this.unregisteredRows.delete(id)
      events.push(
        this.makeEvent('agent:task-done', row.label, {
          backgroundTask: { ...row, status: 'done', finishedAt: Date.now() }
        })
      )
    }
    return events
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
  finalize(exitCode?: number, diedMidTurn?: string): void {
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
      this.emitEvents(this.closeUnregisteredRows())
      const costPayload = this.buildCostPayload()
      const hasCost = this.cost.inputTokens > 0 || this.cost.outputTokens > 0
      if (hasCost) {
        this.emitEvents([
          this.makeEvent('agent:cost-update', `Cost: $${this.cost.costUsd.toFixed(4)}`, costPayload)
        ])
        this.emitCostFn(this.buildCostData())
      }
      if (isErrorExit && hasStderr) {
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
  completeStaleTurn(): void {
    if (this.transportMode !== 'stream-session') return
    if (this.lineBuffer && !this.discardingLine) this.emitLine(this.lineBuffer)
    this.lineBuffer = ''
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
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(json)
    } catch {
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

    switch (eventType) {
      case 'system': {
        if (obj.subtype === 'init') {
          const model = (obj.model as string) ?? 'unknown'
          const sessionId = obj.session_id as string | undefined
          // Where the CLI's credentials came from: `none` on a subscription login,
          // `ANTHROPIC_API_KEY` on the env key an API-billed Familiar run sets.
          const auth =
            typeof obj.apiKeySource === 'string' ? { apiKeySource: obj.apiKeySource } : {}
          this.model = model
          this.turn = emptyTurn()
          this.apiErrorShown = false
          this.messageUsage.clear()
          this.streamedMessages.clear()
          this.cacheMissReason = undefined
          if (this.contextLimit == null)
            this.contextLimit = fallbackContextLimit(this.configuredModel ?? model)
          this.initCount++
          if (this.initCount === 1) this.sessionStartedAt = Date.now()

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
          return events
        }

        // Background-task lifecycle (a `run_in_background` Bash, or a
        // `Task`/sub-agent). Maintains the in-flight registry that decides
        // parked-vs-done at `result` time (→ `turn:waiting`) and mirrors each
        // transition as an `agent:task-*` event for the live task list.
        if (obj.subtype === 'background_tasks_changed') {
          if (Array.isArray(obj.tasks) && obj.tasks.length === 0) {
            return this.closeUnregisteredRows()
          }
          return []
        }
        if (obj.subtype === 'task_started') {
          const taskId = obj.task_id as string | undefined
          if (!taskId) return []
          const taskType = obj.task_type as string | undefined
          const prompt = obj.prompt as string | undefined
          const subagentType = obj.subagent_type as string | undefined
          // A spawned agent (`Agent`/`Task` tool) vs. a plain `run_in_background`
          // Bash task — `task_type` is the primary signal but `prompt`/
          // `subagent_type` are checked too since the CLI hasn't documented the
          // full set of `task_type` values.
          const isSubagent = taskType === 'local_agent' || prompt != null || subagentType != null
          let toolUseId = obj.tool_use_id as string | undefined
          if (isSubagent && toolUseId) {
            const spawnId = this.spawnToolUseIds.get(taskId)
            if (spawnId) toolUseId = spawnId
            else {
              this.spawnToolUseIds.set(taskId, toolUseId)
              if (this.spawnToolUseIds.size > AgentParser.MAX_ENDED_TASKS) {
                const oldest = this.spawnToolUseIds.keys().next().value
                if (oldest !== undefined) this.spawnToolUseIds.delete(oldest)
              }
            }
          }
          const task: BackgroundTask = {
            id: taskId,
            toolUseId,
            taskType,
            label: (obj.description as string) || 'Background task',
            startedAt: Date.now(),
            status: 'running',
            ...(isSubagent && {
              subagent: {
                source: 'claude-native',
                ...(prompt != null && { prompt }),
                ...(subagentType != null && { role: subagentType })
              }
            })
          }
          if (isSubagent) this.subagentTaskIds.add(taskId)
          this.backgroundTasks.set(taskId, task)
          return [this.makeEvent('agent:task-started', task.label, { backgroundTask: { ...task } })]
        }
        if (obj.subtype === 'task_updated') {
          const taskId = obj.task_id as string | undefined
          if (!taskId) return []
          const status = (obj.patch as { status?: string } | undefined)?.status
          const terminal = status === 'completed' || status === 'failed'
          const existing = this.backgroundTasks.get(taskId)
          const task: BackgroundTask = {
            ...(existing ?? {
              id: taskId,
              label: 'Background task',
              startedAt: Date.now(),
              status: 'running'
            })
          }
          if (status === 'completed') task.status = 'done'
          else if (status === 'failed') task.status = 'failed'
          if (terminal) {
            task.finishedAt = Date.now()
            this.backgroundTasks.delete(taskId)
            // The CLI's task_notification follows this terminal patch. Park
            // the full record so that notification can carry label/toolUseId/
            // subagent prompt instead of rebuilding a stub whose label is the
            // result summary (observed: subagent rows persisted with the whole
            // report as their label). Bounded; drained by the notification.
            if (existing) {
              this.endedTasks.set(taskId, existing)
              if (this.endedTasks.size > AgentParser.MAX_ENDED_TASKS) {
                const oldest = this.endedTasks.keys().next().value
                if (oldest !== undefined) this.endedTasks.delete(oldest)
              }
            }
          } else if (existing) {
            this.backgroundTasks.set(taskId, task)
          }
          return [this.makeEvent('agent:task-updated', task.label, { backgroundTask: task })]
        }
        if (obj.subtype === 'task_notification') {
          const taskId = obj.task_id as string | undefined
          if (!taskId) return []
          const status = obj.status as string | undefined
          const summary = obj.summary as string | undefined
          const existing = this.backgroundTasks.get(taskId) ?? this.endedTasks.get(taskId)
          const wasSubagent = existing?.subagent != null || this.subagentTaskIds.has(taskId)
          const task: BackgroundTask = {
            ...(existing ?? {
              id: taskId,
              // Never the summary: that is the task's RESULT, and consumers
              // merge a defined label over the one task_started carried.
              label: 'Background task',
              startedAt: Date.now(),
              status: 'running'
            })
          }
          task.status = status === 'failed' ? 'failed' : 'done'
          task.finishedAt = Date.now()
          task.outputFile = obj.output_file as string | undefined
          // Consumers merge `subagent` fields across events rather than
          // replacing — this notification learns `result`; prompt/role ride
          // along from the parked record when the terminal patch preceded us.
          if (wasSubagent) {
            task.subagent = {
              ...existing?.subagent,
              source: 'claude-native',
              ...(summary != null && { result: summary })
            }
          }
          this.backgroundTasks.delete(taskId)
          this.endedTasks.delete(taskId)
          this.subagentTaskIds.delete(taskId)
          return [this.makeEvent('agent:task-done', task.label, { backgroundTask: task })]
        }
        return []
      }

      case 'assistant': {
        const msg = obj.message as
          | {
              id?: string
              model?: string
              content?: unknown[]
              usage?: {
                input_tokens?: number
                output_tokens?: number
                cache_creation_input_tokens?: number
                cache_read_input_tokens?: number
                cache_miss_reason?: string
              }
            }
          | undefined
        if (!msg) return []

        // Messages produced INSIDE a subagent carry a non-null
        // `parent_tool_use_id` (the spawning `Agent`/`Task` tool_use id), plus
        // `subagent_type` / `task_description`. They must not contribute to
        // the parent's reasoning/tool-use/usage — instead each content block
        // becomes a `subagentStep` on the spawning background task. See
        // `routeSubagentStep` for the task-lookup/synthesis rule.
        const parentToolUseId = obj.parent_tool_use_id as string | null | undefined
        if (parentToolUseId) {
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
                ...this.routeSubagentStep(
                  parentToolUseId,
                  { kind: 'text', timestamp: Date.now(), text: b.text.trim() },
                  taskDescription,
                  subagentType,
                  msg.model
                )
              )
            } else if (b.type === 'tool_use' && b.name) {
              events.push(
                ...this.routeSubagentStep(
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

        // `<synthetic>` marks CLI-written lines (slash-command output, API errors), not a real model.
        if (msg.model && msg.model !== SYNTHETIC_MODEL) {
          this.model = msg.model
          if (this.contextLimit == null)
            this.contextLimit = fallbackContextLimit(this.configuredModel ?? msg.model)
        }

        const results: StreamEvent[] = []

        if (msg.usage) {
          const messageId = msg.id
          const inTok = msg.usage.input_tokens ?? 0
          const cacheCreate = msg.usage.cache_creation_input_tokens ?? 0
          const cacheRead = msg.usage.cache_read_input_tokens ?? 0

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

          if (msg.usage.cache_miss_reason) {
            this.cacheMissReason = msg.usage.cache_miss_reason
          }

          // Context occupancy is as of the last request input (fresh input plus
          // both cache buckets). assistant.usage.output_tokens is a placeholder
          // (authoritative output arrives on the result event), so output
          // tokens are excluded from totals and context occupancy mid-turn.
          const used = inTok + cacheCreate + cacheRead
          if (used > 0) {
            this.contextUsedTokens = used
            results.push(this.makeUsageEvent())
          }
        }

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
            const full = b.text.trim()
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
            const evType: StreamEventType = FILE_EDIT_TOOLS.has(b.name)
              ? 'agent:file-edit'
              : SHELL_CMD_TOOLS.has(b.name)
                ? 'agent:shell-cmd'
                : 'agent:tool-use'
            results.push(
              this.makeEvent(evType, this.formatToolMessage(b.name, b.input), {
                toolName: b.name,
                toolInput: b.input,
                callId: b.id
              })
            )
          }
        }
        return results
      }

      case 'tool_use': {
        // Top-level tool_use (Cursor format)
        const name = (obj.tool as string) ?? (obj.name as string) ?? 'unknown tool'
        const evType: StreamEventType = FILE_EDIT_TOOLS.has(name)
          ? 'agent:file-edit'
          : SHELL_CMD_TOOLS.has(name)
            ? 'agent:shell-cmd'
            : 'agent:tool-use'
        return [
          this.makeEvent(
            evType,
            this.formatToolMessage(name, obj.input as Record<string, unknown>),
            {
              toolName: name,
              toolInput: obj.input,
              callId: obj.id as string
            }
          )
        ]
      }

      case 'tool_result': {
        const content = this.extractTextContent(obj.content)
        const isError = (obj.is_error as boolean) ?? false
        return [
          this.makeEvent(
            'agent:tool-result',
            `Result: ${content.slice(0, 100)}${content.length > 100 ? '\u2026' : ''}`,
            {
              callId: obj.tool_use_id as string,
              ...clipToolResult(content),
              isError
            }
          )
        ]
      }

      case 'result': {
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
          for (const [modelId, entry] of Object.entries(modelUsage)) {
            if (entry?.contextWindow && entry.contextWindow > 0) {
              learnedContextWindows.set(modelId, entry.contextWindow)
              if (entry.canonicalModel) {
                learnedContextWindows.set(entry.canonicalModel, entry.contextWindow)
              }
            }
          }
          const parentLimit = parentContextWindow(modelUsage, this.model)
          if (parentLimit) {
            this.contextLimit = parentLimit
            if (this.configuredModel) learnedContextWindows.set(this.configuredModel, parentLimit)
          }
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
        this.apiErrorShown = false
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
          const pendingTasks = [...this.backgroundTasks.values()].filter(
            (t) => t.status === 'running'
          )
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

      case 'rate_limit_event': {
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

      case 'usage': {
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

      case 'control_request': {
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
                permissionSuggestions: req.permission_suggestions as
                  | import('../../shared/streamEvents').PermissionSuggestion[]
                  | undefined
              }
            }
          )
        ]
      }

      // Cursor `agent` CLI stream-json tool events — wraps tool name as a key
      // inside the `tool_call` object (e.g. `readToolCall`, `editToolCall`).
      case 'tool_call': {
        const callId = obj.call_id as string | undefined
        const tc = obj.tool_call as Record<string, unknown> | undefined
        if (!tc) return []
        const name = this.extractCursorToolName(tc)

        if (obj.subtype === 'started') {
          // File-edit tools carry no before/after in the `started` frame — only
          // `{ path, streamContent }`, which `buildEditSliceDiff` can't consume.
          // Defer them to the `completed` frame, whose result carries the
          // before/after snapshots, so the edit renders as a real inline diff
          // slice instead of a bare chip.
          if (FILE_EDIT_TOOLS.has(name)) return []
          const args = this.extractCursorToolArgs(tc)
          const evType: StreamEventType = SHELL_CMD_TOOLS.has(name)
            ? 'agent:shell-cmd'
            : 'agent:tool-use'
          return [
            this.makeEvent(evType, this.formatToolMessage(name, args), {
              toolName: name,
              toolInput: args,
              callId
            })
          ]
        }

        if (obj.subtype === 'completed') {
          // Promote a completed file edit into a diff-slice-capable file-edit
          // event using Cursor's before/after snapshots. Emitted here (not on
          // `started`) because only the completed frame carries them.
          if (FILE_EDIT_TOOLS.has(name)) {
            const payload = this.extractCursorEditPayload(tc)
            if (payload) {
              return [
                this.makeEvent('agent:file-edit', this.formatToolMessage(name, payload), {
                  toolName: name,
                  toolInput: payload,
                  callId
                })
              ]
            }
          }
          const result = this.extractCursorToolResult(tc)
          const content = typeof result === 'string' ? result : JSON.stringify(result)
          return [
            this.makeEvent(
              'agent:tool-result',
              `Result: ${content.slice(0, 100)}${content.length > 100 ? '…' : ''}`,
              {
                callId,
                toolName: name,
                ...clipToolResult(content),
                isError: this.cursorToolFailed(tc)
              }
            )
          ]
        }
        return []
      }

      // Cursor `agent` CLI streaming thinking deltas
      case 'thinking': {
        if (obj.subtype === 'delta') {
          const text = obj.text as string | undefined
          if (!text) return []
          this.cursorThinkingBuffer += text
          return []
        }
        if (obj.subtype === 'completed') {
          const full = this.cursorThinkingBuffer
          this.cursorThinkingBuffer = ''
          if (!full) return []
          const preview = full.slice(0, 150)
          return [
            this.makeEvent(
              'agent:thinking',
              `Thinking: ${preview}${full.length > 150 ? '…' : ''}`,
              { content: full }
            )
          ]
        }
        return []
      }

      // Top-level `user` messages: Cursor echoes the user's own prompt back
      // this way (nothing to do with it), and Claude wraps every tool_result
      // — including its own top-level tool calls' — in one of these (mirrors
      // the Anthropic Messages API, where a tool_result is sent back as a
      // `user`-role turn). Claude never emits a top-level `tool_result`, so
      // this is the ONLY path its results arrive on; dropping the whole case
      // meant no Claude tool call ever produced an `agent:tool-result` at all
      // (tool cards showed no output, and GeneratingIndicator's "Editing
      // files… x/N done" — which counts results by callId — was pinned at 0).
      // Split by `parent_tool_use_id`: absent/null is the agent's own tool
      // call, which takes the same route as Cursor's top-level `tool_result`;
      // present means a subagent's tool_result, which nothing else reads, so
      // those route onto the spawning task as steps instead.
      // An echoed user prompt carries no `tool_result` block and so yields
      // nothing either way.
      case 'user': {
        const parentToolUseId = obj.parent_tool_use_id as string | null | undefined
        const msg = obj.message as { content?: unknown[] } | undefined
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
            this.extractTextContent(b.content) ||
            describeImageResult(b.content, obj.tool_use_result as ImageToolUseResult | undefined)
          const isError = b.is_error ?? false
          if (parentToolUseId) {
            events.push(
              ...this.routeSubagentStep(parentToolUseId, {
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

      // Known event types we intentionally ignore (no stream value)
      case 'control_response': // ack of a host→CLI control_request (set_permission_mode, etc.)
      case 'direct': // CLI direct output (non-agent text)
      case 'text': // Raw text content block
      case 'message': // Anthropic API message wrapper
        return []

      default:
        if (eventType && STREAM_DEBUG) {
          console.warn(`[StreamParser] Unhandled event type: ${eventType}`)
        }
        return []
    }
  }

  // -- Cursor tool_call helpers ------------------------------------------

  /** Map from Cursor's camelCase `fooToolCall` key to a canonical tool name. */
  private static readonly CURSOR_TOOL_MAP: Record<string, string> = {
    readToolCall: 'Read',
    editToolCall: 'Edit',
    writeToolCall: 'Write',
    bashToolCall: 'Bash',
    listDirToolCall: 'list_dir',
    grepToolCall: 'Grep',
    globToolCall: 'Glob',
    searchToolCall: 'Search',
    codebaseSearchToolCall: 'codebase_search',
    mcpToolCall: 'mcp_tool'
  }

  /** Extract a canonical tool name from the Cursor `tool_call` wrapper. */
  private extractCursorToolName(tc: Record<string, unknown>): string {
    for (const key of Object.keys(tc)) {
      if (key === 'toolCallId' || key === 'startedAtMs' || key === 'completedAtMs') continue
      if (key === 'hookAdditionalContexts') continue
      const mapped = AgentParser.CURSOR_TOOL_MAP[key]
      if (mapped) return mapped
      // Unknown tool — strip trailing "ToolCall" and capitalise
      return key.replace(/ToolCall$/, '') || key
    }
    return 'unknown'
  }

  /** Extract args from the Cursor `tool_call` wrapper (the inner `args` object). */
  private extractCursorToolArgs(tc: Record<string, unknown>): Record<string, unknown> | undefined {
    for (const key of Object.keys(tc)) {
      const inner = tc[key]
      if (inner && typeof inner === 'object' && 'args' in (inner as object)) {
        return (inner as { args?: Record<string, unknown> }).args
      }
    }
    return undefined
  }

  /**
   * Build a `buildEditSliceDiff`-consumable toolInput from a completed Cursor
   * edit `tool_call`. Cursor's `result.success` carries `afterFullFileContent`
   * and (for updates) `beforeFullFileContent`; mapping those onto
   * `content` + `before_content` reuses the existing snapshot-diff path so the
   * edit renders as a real inline diff slice. Returns a bare `{ file_path }`
   * chip payload when the snapshot is absent, or null when there's no path.
   */
  private extractCursorEditPayload(tc: Record<string, unknown>): Record<string, unknown> | null {
    for (const key of Object.keys(tc)) {
      const inner = tc[key]
      if (!inner || typeof inner !== 'object') continue
      const rec = inner as Record<string, unknown>
      if (!('args' in rec) && !('result' in rec)) continue
      const args = rec.args as Record<string, unknown> | undefined
      const success = (rec.result as Record<string, unknown> | undefined)?.success as
        | Record<string, unknown>
        | undefined
      const filePath =
        (typeof success?.path === 'string' ? success.path : undefined) ??
        (typeof args?.path === 'string' ? args.path : undefined)
      if (!filePath) return null
      const after = success?.afterFullFileContent
      if (typeof after === 'string') {
        const before = success?.beforeFullFileContent
        // Always set the before_content key (null → new file) so
        // buildEditSliceDiff takes the snapshot branch rather than the
        // write-tool heuristic.
        return {
          file_path: filePath,
          content: after,
          before_content: typeof before === 'string' ? before : null
        }
      }
      return { file_path: filePath }
    }
    return null
  }

  /**
   * A completed Cursor tool that never ran or failed: a hook's deny comes back
   * as `rejected` (shell) or `permissionDenied` (MCP), a failure as `error`.
   */
  private cursorToolFailed(tc: Record<string, unknown>): boolean {
    for (const key of Object.keys(tc)) {
      const result = (tc[key] as Record<string, unknown> | undefined)?.result
      if (!result || typeof result !== 'object') continue
      return 'rejected' in result || 'permissionDenied' in result || 'error' in result
    }
    return false
  }

  /** Extract the result content from a completed Cursor `tool_call`. */
  private extractCursorToolResult(tc: Record<string, unknown>): unknown {
    for (const key of Object.keys(tc)) {
      const inner = tc[key] as Record<string, unknown> | undefined
      if (!inner || typeof inner !== 'object') continue
      const result = inner.result as Record<string, unknown> | undefined
      if (!result) continue
      // Success path: { result: { success: { content: "..." } } }
      const success = result.success as Record<string, unknown> | undefined
      if (success) return success.content ?? success
      // Error path
      const error = result.error as Record<string, unknown> | undefined
      if (error) return error.message ?? error
      return result
    }
    return undefined
  }

  private formatToolMessage(name: string, input?: Record<string, unknown>): string {
    if (FILE_EDIT_TOOLS.has(name)) {
      const filePath = (input?.path ?? input?.file_path ?? '') as string
      return `${name}: ${filePath || 'file'}`
    }
    if (SHELL_CMD_TOOLS.has(name)) {
      const cmd = (input?.command ?? '') as string
      return `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '\u2026' : ''}`
    }
    if (name.startsWith('mcp__kleron__kleron_')) {
      return this.formatKleronTool(name, input)
    }
    return name
  }

  private formatKleronTool(name: string, input?: Record<string, unknown>): string {
    const op = name.slice('mcp__kleron__kleron_'.length)
    const str = (v: unknown): string => (typeof v === 'string' ? v : '')
    switch (op) {
      case 'kanban_create_card':
        return `Create card: ${str(input?.title) || 'untitled'}`
      case 'kanban_delete_card':
        return 'Delete card'
      case 'kanban_get_board':
        return 'Get board'
      case 'kanban_get_card':
        return 'Get card'
      case 'kanban_list_cards':
        return input?.status ? `List cards: ${str(input.status)}` : 'List cards'
      case 'kanban_move_card':
        return `Move card \u2192 ${str(input?.status) || '?'}`
      case 'kanban_update_card':
        return 'Update card'
      case 'wiki_create':
        return `Create doc: ${str(input?.title) || 'untitled'}`
      case 'wiki_list':
        return 'List docs'
      case 'wiki_read':
        return `Read doc: ${str(input?.name) || '?'}`
      case 'wiki_search':
        return `Search: ${str(input?.query)?.slice(0, 40) || '?'}`
      case 'wiki_update':
        return `Update doc: ${str(input?.name) || '?'}`
      case 'open_card':
        return 'Open card'
      case 'open_doc':
        return `Open doc: ${str(input?.path) || '?'}`
      case 'task_blocked':
        return `Blocked: ${str(input?.reason)?.slice(0, 60) || '?'}`
      case 'task_in_review':
        return '\u2192 In Review'
      case 'task_status':
        return 'Task status'
      case 'preview_start':
        return 'Start preview'
      case 'preview_status':
        return 'Preview status'
      case 'preview_stop':
        return 'Stop preview'
      case 'workstream_create':
        return `Create workstream: ${str(input?.name) || '?'}`
      case 'workstream_list':
        return 'List workstreams'
      case 'workstream_update':
        return `Update workstream: ${str(input?.tag) || '?'}`
      case 'report_progress':
        return str(input?.message)?.slice(0, 80) || 'Progress'
      case 'delegate': {
        const head = str(input?.prompt)?.slice(0, 60)
        return `Delegate: ${head || 'subtask'}${head && str(input?.prompt).length > 60 ? '…' : ''}`
      }
      case 'delegate_await':
        return 'Delegate await'
      case 'delegate_status':
        return 'Delegate status'
      case 'delegate_cancel':
        return 'Delegate cancel'
      default:
        return op.replace(/_/g, ' ')
    }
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

  private makeEvent(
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

// ---------------------------------------------------------------------------
// StreamParserService — singleton managing per-agent parsers
// ---------------------------------------------------------------------------

import { CodexParser } from './CodexParserService'

interface StreamParserAdapter {
  feed(data: string): void
  feedStderr?(data: string): void
  finalize(exitCode?: number, diedMidTurn?: string): void
  completeStaleTurn?(): void
  hasPendingBackgroundTasks?(): boolean
  hasOpenTurn?(): boolean
  markTurnInterrupted?(): void
  supersedeInterruptedTurn?(): void
}

export class StreamParserService {
  private parsers = new Map<string, StreamParserAdapter>()

  // Coalesce parser events into one IPC message per event-loop turn. During a
  // high-throughput turn the parser emits many events per stdout chunk; sending
  // each one individually floods the IPC channel. Events carry their own
  // agentId, so a single FIFO batch preserves ordering across terminals. The
  // preload unpacks the array and invokes the renderer callback per event.
  private pendingEvents: StreamEvent[] = []
  private flushScheduled = false

  private scheduleEventFlush(): void {
    if (this.flushScheduled) return
    this.flushScheduled = true
    setImmediate(() => this.flushEvents())
  }

  private flushEvents(): void {
    this.flushScheduled = false
    if (this.pendingEvents.length === 0) return
    const batch = this.pendingEvents
    this.pendingEvents = []
    broadcast('parser:event', batch)
  }

  attach(
    tabId: string,
    agentLabel: string,
    agentBrand?: string,
    transportMode?: TransportMode,
    configuredModel?: string,
    /**
     * Takes the tab's permission requests main-side: they reach this instead
     * of the `parser:event` broadcast, so no card and no renderer reply.
     */
    onPermissionRequest?: (permission: PermissionRequest) => void,
    /** Whether to show Claude's reply as deltas (asked per content block). Omitted: yes. */
    streamReplies?: () => boolean
  ): void {
    const emitFn = (event: StreamEvent): void => {
      if (onPermissionRequest && event.type === 'agent:permission-request' && event.permission) {
        onPermissionRequest(event.permission)
        return
      }
      this.pendingEvents.push(event)
      this.scheduleEventFlush()
    }
    const emitCostFn = (cost: AgentCostData): void => {
      broadcast('parser:cost', cost)
    }

    const emitHandoffFn = (handoff: HandoffData): void => {
      broadcast('parser:handoff', handoff)
    }

    if (agentBrand === 'openai') {
      this.parsers.set(
        tabId,
        new CodexParser(tabId, agentLabel, emitFn, emitCostFn, emitHandoffFn, transportMode)
      )
      return
    }

    this.parsers.set(
      tabId,
      new AgentParser(
        tabId,
        agentLabel,
        emitFn,
        emitCostFn,
        emitHandoffFn,
        transportMode,
        configuredModel,
        agentBrand === 'cursor' ? 'cursor' : 'claude',
        streamReplies
      )
    )
  }

  /** `diedMidTurn`: why the turn failed, when the process ended before its `result`. */
  detach(tabId: string, exitCode?: number, diedMidTurn?: string): void {
    const parser = this.parsers.get(tabId)
    if (parser) {
      parser.finalize(exitCode, diedMidTurn)
      this.parsers.delete(tabId)
    }
  }

  feed(tabId: string, data: string): void {
    this.parsers.get(tabId)?.feed(data)
  }

  feedStderr(tabId: string, data: string): void {
    this.parsers.get(tabId)?.feedStderr?.(data)
  }

  completeStaleTurn(tabId: string): void {
    this.parsers.get(tabId)?.completeStaleTurn?.()
  }

  /** True if the terminal's agent has in-flight background tasks (Claude only). */
  hasPendingBackgroundTasks(tabId: string): boolean {
    return this.parsers.get(tabId)?.hasPendingBackgroundTasks?.() ?? false
  }

  /** True if the terminal's agent has an open turn (Claude only). */
  hasOpenTurn(tabId: string): boolean {
    return this.parsers.get(tabId)?.hasOpenTurn?.() ?? false
  }

  /** Drop the rest of the terminal's interrupted turn (Claude only; see `AgentParser`). */
  markTurnInterrupted(tabId: string): void {
    this.parsers.get(tabId)?.markTurnInterrupted?.()
  }

  /** A newer message went out before the interrupted turn ended (see `AgentParser`). */
  supersedeInterruptedTurn(tabId: string): void {
    this.parsers.get(tabId)?.supersedeInterruptedTurn?.()
  }
}

export const streamParserService = new StreamParserService()
