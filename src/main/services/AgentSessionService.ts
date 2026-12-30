// Brand-agnostic facade over the chat-session transports, keyed by conversationId and presenting
// the ClaudeStreamSessionService surface. The brand is recorded at start() and used for every
// later call, which carries only a conversationId.

import {
  claudeStreamSessionService,
  type StreamSessionStartOpts,
  type ClaudePermissionMode,
  type PermissionDecision
} from './ClaudeStreamSession'
import { codexTransport } from '@shared/agentImages'
import { CodexAppServerSession } from '../adapters/codex/appServerSession'
import { codexExecSession } from '../adapters/codex/session'
import { cursorExecSession } from '../adapters/cursor/session'
import { httpAgenticSession } from '../adapters/http-agentic/session'
import { agyAcpChat } from '../adapters/antigravity/agySession'
import { kiroAcpSession } from '../adapters/kiro/session'
import { museAcpSession } from '../adapters/muse/session'
import type { AgentBrand } from '../../shared/adapters/types'
import { isHttpAgenticBrand, manualCompactOf } from '../../shared/adapters'
import type { ChatCompactResult } from '@shared/chat'
import type { ChatPlacementReason } from '@shared/chatPlacement'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import type { AgentImageBlock } from '@shared/agentImages'
import { delegateJobService } from './delegate'
import type { AwakeHolder } from '../platform/keepAwake'
import { keepAwakeGate } from './keepAwakeGate'
import { onBroadcast } from './windowBroadcast'
import { turnReplyWriter } from './turnReplyWriter'
import type { ChatEventNotifier } from './chatEventNotifier'
import { TurnJournal } from './TurnJournal'
import { stopDelegatesFor } from './sessionStop'
import { settingsService } from './SettingsService'
import { cachedCapabilities } from './CapabilityService'
import { ollamaService } from './OllamaService'
import { pickFallbackBrand } from './executors/LocalAgentExecutor'
import type { SessionStopReason } from '@shared/sessionStop'
import { TOOL_GATE_BRANDS } from '@shared/permissions'
import { squadToolGateFor } from '../familiar/squad/squadGate'
import { squadThreadGateFor } from '../familiar/squad/squadThreads'
import {
  STREAM_TERMINAL_PREFIX,
  type ActiveTurnSnapshot,
  type StreamEvent
} from '@shared/streamEvents'

export interface AgentSessionStartOpts extends StreamSessionStartOpts {
  /** Selected agent brand — decides the transport. Defaults to the configured/available brand. */
  brand?: AgentBrand
  /** Display label forwarded to the parser (used by non-Claude transports). */
  agentLabel?: string
  /** Whether the session was started in FAFO mode (live branch, bypassing worktree isolation). */
  fafo?: boolean
  /** Why it runs in `cwd`, and the folder it ran in before when that changed. Logged only. */
  placement?: ChatPlacementReason
  movedFrom?: string
}

/**
 * `endCommands` is set on the user's Stop: brands that can should end their turn's background
 * commands, and delegate jobs follow `agents.delegator.onStop`. A queued push omits it, since the
 * next message reuses the session, which may still await those jobs.
 */
export interface InterruptOptions {
  endCommands?: boolean
}

/** The common surface both transports implement (mirrors ClaudeStreamSessionService). */
interface AgentSessionImpl {
  start(opts: StreamSessionStartOpts & { agentLabel?: string; brand?: AgentBrand }): Promise<string>
  /** `messageId`: Kleron's id for the message, for a brand whose session can keep it. */
  sendUser(
    conversationId: string,
    text: string,
    images?: AgentImageBlock[],
    messageId?: string
  ): boolean
  /** `endCommands`: the user's own Stop, which may also end background commands. */
  interrupt(conversationId: string, opts?: InterruptOptions): void
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean
  pendingPermission?(conversationId: string): StreamEvent | undefined
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean
  stop(conversationId: string, reason: SessionStopReason): void
  isAlive(conversationId: string): boolean
  /** Asked to resume a session its CLI no longer has, so it started empty. */
  lostResume?(conversationId: string): boolean
  /** Hand the turn in flight an owner instruction (`steerBetweenTools`); false when it can't. */
  steer?(conversationId: string, text: string, rejected?: () => void): boolean
  /**
   * Start a compaction turn (`manualCompact: 'native'` or `'kleron'`): false
   * while the session is busy, a reason when it refuses for another one.
   */
  compact?(conversationId: string, focus?: string): boolean | string
  /** Stop one background task; rejects when the agent refuses or doesn't answer. */
  stopTask?(conversationId: string, taskId: string): Promise<void>
  stopAll(): void
}

/**
 * Brands whose session answers permission requests through a start-time `permissionHandler`. Any
 * other brand refuses one rather than run ungated. Antigravity's `agy acp` chat hook makes edits
 * ask.
 */
const PERMISSION_HANDLER_BRANDS: ReadonlySet<AgentBrand> = new Set([
  'claude',
  'kiro',
  'antigravity',
  'muse'
])

export class AgentSessionService {
  constructor(
    private readonly codex: AgentSessionImpl = codexExecSession,
    private readonly awake?: AwakeHolder
  ) {}
  /** conversationId → brand, set at start(), retained until the next start(). */
  private brandOf = new Map<string, AgentBrand>()
  /** conversationId → model the session started with (undefined = brand default). */
  private modelOf = new Map<string, string | undefined>()
  /** conversationId → FAFO mode the session started with (undefined = unspecified). */
  private fafoOf = new Map<string, boolean | undefined>()
  private readonly journal = new TurnJournal()
  /**
   * Set by the IPC layer, which can build it: it needs `notify()` and the window
   * count, and reaching those from here would put `electron` in this module's
   * graph (R1-3). Null in a session with no notifier wired, e.g. a unit test.
   */
  private chatEventNotifier: ChatEventNotifier | null = null
  private tapped = false
  /** Keep-awake releases by terminal id, held only while that terminal's turn is working. */
  private readonly turnHolds = new Map<string, () => void>()
  /** Terminals released because a permission/question card is waiting on the user; the next working event re-holds. */
  private readonly turnWaiting = new Set<string>()

  setChatEventNotifier(notifier: ChatEventNotifier): void {
    this.chatEventNotifier = notifier
  }

  ensureTapped(): void {
    if (this.tapped) return
    this.tapped = true
    // Same tap shape as executors/registryHost.ts — every brand's parser:event
    // passes through broadcast(), including StreamParserService batches.
    // Main writes a streamed turn's reply row itself (R1-10), off the journal
    // rather than a second tap: it is already the one thing here that knows
    // where a turn starts and stops, for every brand.
    this.journal.setOnComplete((events) => {
      turnReplyWriter.onTurnComplete(events)
      this.chatEventNotifier?.onTurnComplete(events)
    })
    onBroadcast((channel, args) => {
      if (channel !== 'parser:event') return
      const batch = args[0]
      if (!Array.isArray(batch)) return
      const events = batch as StreamEvent[]
      this.journal.record(events)
      this.chatEventNotifier?.onEvents(events)
      for (const event of events) {
        // A background completion opens no turn, so the journal never carries it.
        if (event.type === 'agent:background-complete') {
          turnReplyWriter.onBackgroundCompletion(event)
        }
        this.observeAwake(event)
      }
    })
  }

  private acquireAwake(terminalId: string): void {
    if (!this.awake || this.turnHolds.has(terminalId)) return
    this.turnHolds.set(terminalId, this.awake.hold(`chat turn ${terminalId}`))
  }

  private releaseAwake(terminalId: string): void {
    const release = this.turnHolds.get(terminalId)
    if (!release) return
    this.turnHolds.delete(terminalId)
    release()
  }

  private releaseAwakeFor(conversationId: string): void {
    const terminalId = `${STREAM_TERMINAL_PREFIX}${conversationId}`
    this.releaseAwake(terminalId)
    this.turnWaiting.delete(terminalId)
  }

  private observeAwake(event: StreamEvent): void {
    const terminalId = event.agentId
    switch (event.type) {
      case 'turn:start':
        this.turnWaiting.delete(terminalId)
        this.acquireAwake(terminalId)
        return
      case 'agent:permission-request':
        if (this.turnHolds.has(terminalId)) {
          this.releaseAwake(terminalId)
          this.turnWaiting.add(terminalId)
        }
        return
      case 'turn:waiting':
      case 'turn:end':
      case 'agent:complete':
      case 'agent:error':
        this.releaseAwake(terminalId)
        this.turnWaiting.delete(terminalId)
        return
      // A delegate's progress says nothing about whether the user answered.
      case 'agent:task-started':
      case 'agent:task-updated':
      case 'agent:task-done':
        return
      default:
        if (this.turnWaiting.delete(terminalId)) this.acquireAwake(terminalId)
    }
  }

  getActiveTurn(conversationId: string): ActiveTurnSnapshot | null {
    this.ensureTapped()
    if (!this.isAlive(conversationId)) return null
    const terminalId = `${STREAM_TERMINAL_PREFIX}${conversationId}`
    const events = this.journal.activeTurn(terminalId)
    const prompt = this.resolve(conversationId)?.pendingPermission?.(conversationId)
    if (!events) return null
    return {
      terminalId,
      events: prompt ? [...events, prompt] : events,
      ...(this.journal.isTruncated(terminalId) && { truncated: true })
    }
  }

  private implFor(brand: AgentBrand): AgentSessionImpl {
    if (brand === 'claude') return claudeStreamSessionService
    if (brand === 'openai') return this.codex
    if (brand === 'cursor') return cursorExecSession
    if (brand === 'antigravity') return agyAcpChat
    if (isHttpAgenticBrand(brand)) return httpAgenticSession
    if (brand === 'kiro') return kiroAcpSession
    if (brand === 'muse') return museAcpSession
    throw new Error(`Unsupported agent brand: "${String(brand)}"`)
  }

  private resolve(conversationId: string): AgentSessionImpl | undefined {
    const brand = this.brandOf.get(conversationId)
    return brand ? this.implFor(brand) : undefined
  }

  private resolveDefaultBrand(): AgentBrand {
    let defaultModel: string | undefined
    try {
      const configured = settingsService.get('chat.defaultModel')
      if (typeof configured === 'string') defaultModel = configured
    } catch {
      // settings unavailable (e.g. isolated test or early boot): fall through to capability probe
    }
    const brand = pickFallbackBrand({
      defaultModel,
      capabilities: cachedCapabilities(),
      ollamaModels: ollamaService.cachedModelNames()
    })
    if (!brand) {
      throw new Error(
        'No agent brand was specified and no installed CLI or Ollama provider is available.'
      )
    }
    return brand
  }

  async start(opts: AgentSessionStartOpts): Promise<string> {
    this.ensureTapped()
    this.stopAllDone = false
    const brand = opts.brand ?? this.resolveDefaultBrand()
    if (opts.permissionHandler && !PERMISSION_HANDLER_BRANDS.has(brand)) {
      throw new Error(`${brand} sessions can't route permission requests to a handler`)
    }
    if (opts.toolGate && !TOOL_GATE_BRANDS.has(brand)) {
      throw new Error(`${brand} sessions can't route tool calls through a gate`)
    }
    // A session in a squad worktree (a Familiar's job, or you typing into one) runs under the
    // squad's hard lines, and a Familiar's Hub thread under its read-only gate. A session that
    // brings its own gate keeps it.
    const toolGate =
      opts.toolGate ??
      squadToolGateFor(opts.cwd, brand, {
        conversationId: opts.conversationId,
        pmRoot: opts.projectRoot
      }) ??
      squadThreadGateFor(opts.conversationId, brand)
    // Resolve first so a brand with no session impl fails before it is recorded.
    const impl = this.implFor(brand)
    // Stop any live session from a different brand before overwriting brandOf
    // so an orphaned CLI/ACP process cannot keep writing to `stream:<conversationId>`.
    const prevBrand = this.brandOf.get(opts.conversationId)
    if (prevBrand && prevBrand !== brand && this.isAlive(opts.conversationId)) {
      this.stop(opts.conversationId, 'model-switch')
    }
    this.brandOf.set(opts.conversationId, brand)
    this.modelOf.set(opts.conversationId, opts.model?.trim() || undefined)
    this.fafoOf.set(opts.conversationId, opts.fafo)
    recordDiagnostic({
      level: 'info',
      tag: 'session:start',
      msg: 'session starting',
      data: {
        conversationId: opts.conversationId,
        brand,
        cwd: opts.cwd,
        fafo: opts.fafo ?? null,
        placement: opts.placement ?? null,
        ...(opts.movedFrom && { movedFrom: opts.movedFrom }),
        resumed: !!opts.resumeSessionId
      }
    })
    delegateJobService.sessionStarted(opts.conversationId)
    return impl.start(toolGate ? { ...opts, toolGate } : opts)
  }

  sendUser(
    conversationId: string,
    text: string,
    images?: AgentImageBlock[],
    messageId?: string
  ): boolean {
    return this.resolve(conversationId)?.sendUser(conversationId, text, images, messageId) ?? false
  }

  interrupt(conversationId: string, opts?: InterruptOptions): void {
    this.releaseAwakeFor(conversationId)
    const impl = this.resolve(conversationId)
    impl?.interrupt(conversationId, opts)
    // Claude drops a stopped turn's closing event when a newer message is sent before it ends, so
    // the journal would replay that turn on a reload. Stop already closed it in the chat, so
    // forget it now.
    if (impl === claudeStreamSessionService) {
      this.journal.forget(`${STREAM_TERMINAL_PREFIX}${conversationId}`)
    }
    // The user's Stop also stops the delegates the conversation started, or
    // they run (and queued ones start) with nobody left to read the result.
    // How far that goes is the user's choice (`agents.delegator.onStop`).
    stopDelegatesFor(conversationId, opts?.endCommands ? 'user-stop' : 'push-queued')
  }

  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    return this.resolve(conversationId)?.setPermissionMode(conversationId, mode) ?? false
  }

  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    return this.resolve(conversationId)?.respondToPermission(conversationId, decision) ?? false
  }

  /**
   * End the session. The reason alone decides what happens to the chat's
   * delegates, which can outlive it, so this also runs with no live session.
   */
  stop(conversationId: string, reason: SessionStopReason): void {
    this.ensureTapped()
    this.releaseAwakeFor(conversationId)
    try {
      this.resolve(conversationId)?.stop(conversationId, reason)
    } finally {
      this.journal.forget(`${STREAM_TERMINAL_PREFIX}${conversationId}`)
      stopDelegatesFor(conversationId, reason)
    }
  }

  isAlive(conversationId: string): boolean {
    return this.resolve(conversationId)?.isAlive(conversationId) ?? false
  }

  lostResume(conversationId: string): boolean {
    return this.resolve(conversationId)?.lostResume?.(conversationId) ?? false
  }

  steer(conversationId: string, text: string, rejected?: () => void): boolean {
    return this.resolve(conversationId)?.steer?.(conversationId, text, rejected) ?? false
  }

  async stopTask(conversationId: string, taskId: string): Promise<void> {
    const impl = this.resolve(conversationId)
    if (!impl?.stopTask) throw new Error("This agent can't stop a single background task.")
    await impl.stopTask(conversationId, taskId)
  }

  /**
   * Compacts a live session's context now: a `'slash'` brand takes `/compact [focus]` as its next
   * turn, Codex App Server a `thread/compact/start`, and an HTTP brand folds its older turns into
   * a checkpoint. The compaction streams through the usual session events.
   */
  compact(conversationId: string, focus?: string): ChatCompactResult {
    const brand = this.brandOf.get(conversationId)
    const how = manualCompactOf(brand)
    const topic = focus?.trim()
    let error: string | undefined
    if (!brand || !this.isAlive(conversationId)) {
      error = 'This chat has no live agent session to compact.'
    } else if (!how) {
      error = `${AGENT_BRAND_LABELS[brand] ?? brand} can't compact its context on request.`
    } else {
      const sent =
        how === 'slash'
          ? this.sendUser(conversationId, topic ? `/compact ${topic}` : '/compact')
          : (this.resolve(conversationId)?.compact?.(
              conversationId,
              ...(how === 'kleron' && topic ? [topic] : [])
            ) ?? false)
      if (typeof sent === 'string') error = sent
      else if (!sent) error = 'The agent is still busy with a turn.'
    }
    getDiagnosticsLog().record({
      src: 'main',
      level: error ? 'warn' : 'info',
      tag: 'compaction',
      msg: error ? 'manual context compaction refused' : 'manual context compaction requested',
      data: {
        conversationId,
        brand: brand ?? null,
        stage: 'requested',
        trigger: 'manual',
        focus: !!topic,
        ...(error && { error })
      }
    })
    return error ? { ok: false, error } : { ok: true }
  }

  /** The brand, model and FAFO mode a conversation's session was started with, if any. */
  getAgent(
    conversationId: string
  ): { brand: AgentBrand; model?: string; fafo?: boolean } | undefined {
    const brand = this.brandOf.get(conversationId)
    if (!brand) return undefined
    const fafo = this.fafoOf.get(conversationId)
    return {
      brand,
      model: this.modelOf.get(conversationId),
      ...(fafo !== undefined ? { fafo } : {})
    }
  }

  /**
   * End every live session `pick` chooses, with the delegates its conversation started: a closed
   * space's chats, whose turns would otherwise run on with nothing left to show them. Returns the
   * conversations whose sessions were stopped.
   */
  stopWhere(pick: (conversationId: string) => boolean): string[] {
    const stopped: string[] = []
    for (const conversationId of [...this.brandOf.keys()]) {
      if (!pick(conversationId)) continue
      if (this.isAlive(conversationId)) stopped.push(conversationId)
      this.stop(conversationId, 'space-closed')
    }
    return stopped
  }

  /** Conversations with a turn running now, of every brand, so no VACUUM runs under them. */
  conversationsWithActiveTurn(): string[] {
    return [...this.brandOf.keys()].filter((id) => this.getActiveTurn(id) !== null)
  }

  private stopAllDone = false

  stopAll(): void {
    // Window close and will-quit both call this. A second call must be a no-op: re-stopping
    // re-spawns a taskkill per session and doubles shutdown log noise. start() re-arms it.
    if (this.stopAllDone) return
    this.stopAllDone = true
    const startedAt = Date.now()
    // Every brand gets its stop even when an earlier one throws: a wedged
    // transport must not trap the window close or leak the sessions behind
    // it (muse's shell children included).
    const impls: Array<[string, () => void]> = [
      ['claude', () => claudeStreamSessionService.stopAll()],
      ['codex', () => this.codex.stopAll()],
      ['cursor', () => cursorExecSession.stopAll()],
      ['http-agentic', () => httpAgenticSession.stopAll()],
      ['antigravity', () => agyAcpChat.stopAll()],
      ['kiro', () => kiroAcpSession.stopAll()],
      ['muse', () => museAcpSession.stopAll()]
    ]
    for (const [brand, stop] of impls) {
      try {
        stop()
      } catch (err) {
        console.warn(`[AgentSessionService] ${brand} stopAll failed`, err)
      }
    }
    for (const conversationId of this.brandOf.keys()) stopDelegatesFor(conversationId, 'app-quit')
    for (const terminalId of [...this.turnHolds.keys()]) this.releaseAwake(terminalId)
    this.turnWaiting.clear()
    // Shutdown must feel instant. A slow stop is the one line worth having
    // in the log; a fast one stays silent.
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs > 500) {
      console.warn(`[AgentSessionService] stopAll took ${elapsedMs} ms`)
    }
  }
}

export const agentSessionService = new AgentSessionService(
  codexTransport() === 'app-server' ? new CodexAppServerSession() : codexExecSession,
  keepAwakeGate
)
