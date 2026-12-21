// AgentSessionService — brand-agnostic facade over the persistent chat-session
// transports. Keyed by conversationId, it presents exactly the
// ClaudeStreamSessionService surface (the renderer's `claudeStream:*` IPC speaks
// to it unchanged) plus a `brand` in start opts, and routes each call to the
// per-brand implementation:
//
//   - claude                     → ClaudeStreamSessionService (persistent NDJSON stream)
//   - openai                     → CodexAppServerSession or CodexExecSession, by `codexTransport()`
//                                  (one `codex app-server` per conversation, or re-spawn-per-turn `codex exec resume`)
//   - cursor                     → CursorExecSession          (re-spawn-per-turn `agent --resume`)
//   - antigravity                → AgyAcpChat                 (Google's `agy acp`)
//   - kiro                       → KiroAcpSession             (one `kiro-cli acp` process per conversation)
//   - muse                       → MuseAcpSession             (one `muse acp` process per conversation)
//   - ollama/openrouter/kimi/vercel-gateway → HttpAgenticSession (in-process HTTP-agentic runtime)
//
// The brand for a conversation is recorded at start() and consulted for every
// later call (sendUser/interrupt/…), which only carry a conversationId.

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
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { AgentImageBlock } from '@shared/agentImages'
import { onBroadcast } from './windowBroadcast'
import { turnReplyWriter } from './turnReplyWriter'
import { TurnJournal } from './TurnJournal'
import { delegateJobService } from './delegate'
import { settingsService } from './SettingsService'
import { cachedCapabilities } from './CapabilityService'
import { ollamaService } from './OllamaService'
import { pickFallbackBrand } from './executors/LocalAgentExecutor'
import { DELEGATE_STOP_POLICIES, type DelegateStopPolicy } from '@shared/settings/types'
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
}

/**
 * `endCommands`: the user pressed Stop, so a brand that can end the background
 * commands its turn started should, and every brand's
 * `kleron_delegate` jobs for the conversation are cancelled as
 * `agents.delegator.onStop` says. Pushing a queued message interrupts without
 * it: the next message goes to the same session, which may still await those jobs.
 */
export interface InterruptOptions {
  endCommands?: boolean
}

/** The common surface both transports implement (mirrors ClaudeStreamSessionService). */
interface AgentSessionImpl {
  start(opts: StreamSessionStartOpts & { agentLabel?: string; brand?: AgentBrand }): Promise<string>
  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean
  /** `endCommands`: the user's own Stop, which may also end background commands. */
  interrupt(conversationId: string, opts?: InterruptOptions): void
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean
  pendingPermission?(conversationId: string): StreamEvent | undefined
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean
  stop(conversationId: string): void
  isAlive(conversationId: string): boolean
  getSessionId(conversationId: string): string | undefined
  /** Asked to resume a session its CLI no longer has, so it started empty. */
  lostResume?(conversationId: string): boolean
  /** Hand the turn in flight an owner instruction (`steerBetweenTools`); false when it can't. */
  steer?(conversationId: string, text: string, rejected?: () => void): boolean
  /**
   * Start a compaction turn (`manualCompact: 'native'` or `'kleron'`): false
   * while the session is busy, a reason when it refuses for another one.
   */
  compact?(conversationId: string, focus?: string): boolean | string
  stopAll(): void
}

/**
 * Brands whose session answers permission requests through a start-time
 * `permissionHandler` (WS31-8). Any other brand refuses one rather than run
 * ungated. Antigravity's `agy acp` chat hook makes edits ask (WS40-11).
 */
const PERMISSION_HANDLER_BRANDS: ReadonlySet<AgentBrand> = new Set([
  'claude',
  'kiro',
  'antigravity',
  'muse'
])

export class AgentSessionService {
  constructor(private readonly codex: AgentSessionImpl = codexExecSession) {}
  /** conversationId → brand, set at start(), retained until the next start(). */
  private brandOf = new Map<string, AgentBrand>()
  /** conversationId → model the session started with (undefined = brand default). */
  private modelOf = new Map<string, string | undefined>()
  /** conversationId → FAFO mode the session started with (undefined = unspecified). */
  private fafoOf = new Map<string, boolean | undefined>()
  private readonly journal = new TurnJournal()
  private tapped = false

  ensureTapped(): void {
    if (this.tapped) return
    this.tapped = true
    // Same tap shape as executors/registryHost.ts — every brand's parser:event
    // passes through broadcast(), including StreamParserService batches.
    // Main writes a streamed turn's reply row itself (R1-10), off the journal
    // rather than a second tap: it is already the one thing here that knows
    // where a turn starts and stops, for every brand.
    this.journal.setOnComplete((events) => turnReplyWriter.onTurnComplete(events))
    onBroadcast((channel, args) => {
      if (channel !== 'parser:event') return
      const batch = args[0]
      if (!Array.isArray(batch)) return
      const events = batch as StreamEvent[]
      this.journal.record(events)
      // A background completion opens no turn, so the journal never carries it.
      for (const event of events) {
        if (event.type === 'agent:background-complete') {
          turnReplyWriter.onBackgroundCompletion(event)
        }
      }
    })
  }

  getActiveTurn(conversationId: string): ActiveTurnSnapshot | null {
    this.ensureTapped()
    if (!this.isAlive(conversationId)) return null
    const terminalId = `${STREAM_TERMINAL_PREFIX}${conversationId}`
    const events = this.journal.activeTurn(terminalId)
    const prompt = this.resolve(conversationId)?.pendingPermission?.(conversationId)
    return events ? { terminalId, events: prompt ? [...events, prompt] : events } : null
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
    // A session in a squad worktree (a Familiar's job, or you typing into one)
    // runs under the squad's hard lines (spec-familiar-squad §6.1), and a
    // Familiar's Hub thread under its read-only gate (R25). A session that
    // brings its own gate keeps it.
    const toolGate =
      opts.toolGate ??
      squadToolGateFor(opts.cwd, brand) ??
      squadThreadGateFor(opts.conversationId, brand)
    // Resolve first so a brand with no session impl fails before it is recorded.
    const impl = this.implFor(brand)
    this.brandOf.set(opts.conversationId, brand)
    this.modelOf.set(opts.conversationId, opts.model?.trim() || undefined)
    this.fafoOf.set(opts.conversationId, opts.fafo)
    return impl.start(toolGate ? { ...opts, toolGate } : opts)
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    return this.resolve(conversationId)?.sendUser(conversationId, text, images) ?? false
  }

  interrupt(conversationId: string, opts?: InterruptOptions): void {
    const impl = this.resolve(conversationId)
    impl?.interrupt(conversationId, opts)
    // Claude drops a stopped turn's closing event when a newer message is sent
    // before it ends, so its journal entry would stay open until the new turn's
    // turn:start, and a reload in between would replay the stopped turn. Stop
    // already closed it in the chat, so forget it now.
    if (impl === claudeStreamSessionService) {
      this.journal.forget(`${STREAM_TERMINAL_PREFIX}${conversationId}`)
    }
    // The user's Stop also stops the delegates the conversation started, or
    // they run (and queued ones start) with nobody left to read the result.
    // How far that goes is the user's choice (`agents.delegator.onStop`).
    if (!opts?.endCommands) return
    const policy = this.delegateStopPolicy()
    if (policy === 'keep') return
    delegateJobService.cancelAll(conversationId, policy === 'cancel-queued' ? 'queued' : 'all')
  }

  /** The stored Stop policy; an unreadable or unknown value falls back to cancelling all. */
  private delegateStopPolicy(): DelegateStopPolicy {
    try {
      const v = settingsService.get('agents.delegator.onStop')
      return DELEGATE_STOP_POLICIES.includes(v) ? v : 'cancel-all'
    } catch {
      // settings key unreadable: use the documented default policy
      return 'cancel-all'
    }
  }

  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    return this.resolve(conversationId)?.setPermissionMode(conversationId, mode) ?? false
  }

  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    return this.resolve(conversationId)?.respondToPermission(conversationId, decision) ?? false
  }

  stop(conversationId: string): void {
    this.ensureTapped()
    this.resolve(conversationId)?.stop(conversationId)
    this.journal.forget(`${STREAM_TERMINAL_PREFIX}${conversationId}`)
  }

  isAlive(conversationId: string): boolean {
    return this.resolve(conversationId)?.isAlive(conversationId) ?? false
  }

  getSessionId(conversationId: string): string | undefined {
    return this.resolve(conversationId)?.getSessionId(conversationId)
  }

  lostResume(conversationId: string): boolean {
    return this.resolve(conversationId)?.lostResume?.(conversationId) ?? false
  }

  steer(conversationId: string, text: string, rejected?: () => void): boolean {
    return this.resolve(conversationId)?.steer?.(conversationId, text, rejected) ?? false
  }

  /**
   * Compact a live session's context now (spec-chat-compaction CC4): a
   * `'slash'` brand takes `/compact [focus]` as its next turn, Codex App
   * Server a `thread/compact/start`, and an HTTP brand folds its older turns
   * into a checkpoint (Kleron's own compactor). The compaction then streams through the
   * session's usual events, so the chat shows it like any other turn.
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
   * End every live session `pick` chooses, with the delegates its conversation
   * started: a closed space's chats (WS35-15, H24), whose turns would
   * otherwise run on with nothing left to show them. Returns the conversations
   * whose sessions were stopped.
   */
  stopWhere(pick: (conversationId: string) => boolean): string[] {
    const stopped: string[] = []
    for (const conversationId of [...this.brandOf.keys()]) {
      if (!pick(conversationId)) continue
      if (this.isAlive(conversationId)) {
        this.stop(conversationId)
        stopped.push(conversationId)
      }
      delegateJobService.cancelAll(conversationId, 'all')
    }
    return stopped
  }

  /** Conversations with a turn running now, of every brand (WS20-13: no VACUUM under them). */
  conversationsWithActiveTurn(): string[] {
    return [...this.brandOf.keys()].filter((id) => this.getActiveTurn(id) !== null)
  }

  private stopAllDone = false

  stopAll(): void {
    // Window close and will-quit both call this. The second call must be a
    // no-op: re-stopping re-spawns a taskkill per session and doubles the
    // shutdown log noise for no benefit. start() re-arms it.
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
    // Shutdown must feel instant. A slow stop is the one line worth having
    // in the log; a fast one stays silent.
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs > 500) {
      console.warn(`[AgentSessionService] stopAll took ${elapsedMs} ms`)
    }
  }
}

export const agentSessionService = new AgentSessionService(
  codexTransport() === 'app-server' ? new CodexAppServerSession() : codexExecSession
)
