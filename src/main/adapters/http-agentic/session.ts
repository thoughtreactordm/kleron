// HttpAgenticSession — the in-process agentic runtime for HTTP chat providers
// (Ollama, OpenRouter, Kimi). Unlike Claude/Codex/Cursor, these providers have
// no CLI process to inject Kleron's MCP server into, so the loop lives HERE in
// main: we own request shaping, streaming, the (future) tool loop, abort, and
// StreamEvent emission. See [[kra-runtime-design]] Q1/Q4/Q6.
//
// The session is a sibling of CodexExecSession: it presents the SAME
// AgentSessionImpl surface so AgentSessionService routes to it transparently.
// Multi-turn is `prompt-replay` — the full message history is replayed on each
// turn (these endpoints are stateless), so there is no server-side resume id.
//
// KEY CALL — no text parser. We synthesize StreamEvents directly at the source
// (exactly like KleronMcpService.emit), broadcasting `parser:event` with
// `agentId = stream:<convId>`, so every existing rich-UI card lights up
// unchanged and StreamParserService.attach()'s parser dispatch is bypassed.

import { settingsService } from '../../services/SettingsService'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { AdapterCapabilities, AgentBrand } from '../../../shared/adapters/types'
import { resolveCapabilities } from './capabilities'
import { resolveProvider } from './providers/resolve'
import { buildToolCatalog } from './tools/catalog'
import { runTurn, type TurnEmitter } from './loop'
import type { HttpProvider } from './providers/types'
import type { ChatMessage } from './request'

interface HttpSessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  brand: AgentBrand
  model: string
  agentLabel: string
  provider: HttpProvider
  capabilities: AdapterCapabilities
  /** Replayed in full on each turn (prompt-replay multi-turn strategy). */
  history: ChatMessage[]
  /** The in-flight turn's controller, or null between turns. */
  abort: AbortController | null
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Running token totals across the session's turns. */
  totalInputTokens: number
  totalOutputTokens: number
}

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[HttpAgenticSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

function makeTerminalId(conversationId: string): string {
  return `stream:${conversationId}`
}

export class HttpAgenticSession {
  private sessions = new Map<string, HttpSessionEntry>()

  /**
   * Register a session and resolve its provider. No request is made — the first
   * turn runs on sendUser. Returns the stable `stream:<convId>` terminal id.
   */
  async start(
    opts: StreamSessionStartOpts & { agentLabel?: string; brand?: AgentBrand }
  ): Promise<string> {
    const { conversationId } = opts
    const brand = opts.brand ?? 'ollama'
    const cwd = resolveAgentCwd(opts.cwd)
    const terminalId = makeTerminalId(conversationId)

    if (this.sessions.has(conversationId)) this.stop(conversationId)

    // Ollama is the only HTTP brand wired end-to-end in the skeleton; the model
    // falls back to the configured Ollama default when the renderer omits one.
    const model = opts.model || settingsService.get('ollama.model')
    const provider = resolveProvider(brand) // throws for unconfigured brands

    const entry: HttpSessionEntry = {
      conversationId,
      terminalId,
      cwd,
      brand,
      model,
      agentLabel: opts.agentLabel ?? brand,
      provider,
      capabilities: resolveCapabilities(brand),
      history: [],
      abort: null,
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      totalInputTokens: 0,
      totalOutputTokens: 0
    }
    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    slog('start', conversationId, { terminalId, brand, model })
    return terminalId
  }

  /** Append the user message to history and run one turn. */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.abort) {
      // A turn is already streaming — reject rather than race a second request
      // onto the same history.
      slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }

    entry.history.push({ role: 'user', content: text })

    const controller = new AbortController()
    entry.abort = controller
    this.emit(entry, { type: 'turn:start', message: '', model: entry.model })

    let assistantText = ''
    const emitter: TurnEmitter = {
      text: (delta) => {
        assistantText += delta
        this.emit(entry, { type: 'agent:reasoning', message: '', content: delta })
      },
      usage: (u) => {
        entry.totalInputTokens += u.inputTokens ?? 0
        entry.totalOutputTokens += u.outputTokens ?? 0
        this.emit(entry, {
          type: 'agent:usage',
          message: '',
          model: entry.model,
          turnInputTokens: u.inputTokens,
          turnOutputTokens: u.outputTokens,
          inputTokens: entry.totalInputTokens,
          outputTokens: entry.totalOutputTokens
        })
      }
    }

    slog('turn-start', conversationId, { historyLength: entry.history.length, model: entry.model })

    runTurn({
      provider: entry.provider,
      request: { model: entry.model, messages: entry.history, tools: buildToolCatalog() },
      signal: controller.signal,
      emit: emitter
    })
      .then(() => {
        // Persist the assistant turn so the next turn replays it (prompt-replay).
        entry.history.push({ role: 'assistant', content: assistantText })
        this.emit(entry, { type: 'turn:end', message: '' })
        slog('turn-end', conversationId, { chars: assistantText.length })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          // Clean interrupt — close the turn bubble without an error card.
          this.emit(entry, { type: 'turn:end', message: 'interrupted' })
          slog('turn-aborted', conversationId)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          this.emit(entry, { type: 'agent:error', message })
          slog('turn-error', conversationId, { error: message })
        }
      })
      .finally(() => {
        if (entry.abort === controller) entry.abort = null
        this.resetIdleTimer(conversationId)
      })

    this.resetIdleTimer(conversationId)
    return true
  }

  /** Abort the in-flight turn; the run's catch emits a clean turn:end. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId)
    entry.abort?.abort()
  }

  /**
   * HTTP-agentic brands expose no permission modes (the descriptor's
   * `permissionModes` is empty), so the selector is hidden and this is a no-op
   * success to satisfy the facade surface.
   */
  setPermissionMode(): boolean {
    return true
  }

  /**
   * No native `can_use_tool` channel exists yet — core-tool permission prompts
   * will route through the Kleron MCP broker (card 3). Returning false flags an
   * unexpected direct call.
   */
  respondToPermission(): boolean {
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    this.clearIdleTimer(entry)
    entry.abort?.abort()
    this.sessions.delete(conversationId)

    // Mirror the stream-session finalize: a session-end agent:complete closes
    // the chat message, plus a terminal:exit for any terminal-view listeners.
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  /** Stateless endpoints — no server-side resume id (multi-turn is replay). */
  getSessionId(): string | undefined {
    return undefined
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  // ── Synthetic StreamEvent emission (mirrors KleronMcpService.emit) ──────────

  private emit(entry: HttpSessionEntry, partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void {
    const event: StreamEvent = {
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    }
    broadcast('parser:event', [event])
  }

  // ── Idle timer — sole expiry mechanism; mirrors Codex (same setting) ────────

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // Don't expire while a blocking MCP interaction awaits the user (the loop
      // is legitimately idle then) — re-arm and wait for the answer instead.
      if (kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
        this.resetIdleTimer(conversationId)
        return
      }
      slog('idle-timeout', conversationId, { timeoutMinutes })
      broadcast('stream:idle-end', { conversationId, terminalId: entry.terminalId })
      this.stop(conversationId)
    }, timeoutMs)
    entry.idleTimer.unref?.()
  }

  private clearIdleTimer(entry: HttpSessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const httpAgenticSession = new HttpAgenticSession()
