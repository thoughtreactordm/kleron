// AgentSessionService — brand-agnostic facade over the persistent chat-session
// transports. Keyed by conversationId, it presents exactly the
// ClaudeStreamSessionService surface (the renderer's `claudeStream:*` IPC speaks
// to it unchanged) plus a `brand` in start opts, and routes each call to the
// per-brand implementation:
//
//   - claude  → ClaudeStreamSessionService (persistent NDJSON stream; untouched)
//   - openai  → CodexExecSession           (re-spawn-per-turn `codex exec resume`)
//
// The brand for a conversation is recorded at start() and consulted for every
// later call (sendUser/interrupt/…), which only carry a conversationId.

import {
  claudeStreamSessionService,
  type StreamSessionStartOpts,
  type ClaudePermissionMode,
  type PermissionDecision
} from './ClaudeStreamSession'
import { codexExecSession } from '../adapters/codex/session'
import type { AgentBrand } from '../../shared/adapters/types'

export interface AgentSessionStartOpts extends StreamSessionStartOpts {
  /** Selected agent brand — decides the transport. Defaults to 'claude'. */
  brand?: AgentBrand
  /** Display label forwarded to the parser (used by non-Claude transports). */
  agentLabel?: string
}

/** The common surface both transports implement (mirrors ClaudeStreamSessionService). */
interface AgentSessionImpl {
  start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string>
  sendUser(conversationId: string, text: string): boolean
  interrupt(conversationId: string): void
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean
  stop(conversationId: string): void
  isAlive(conversationId: string): boolean
  getSessionId(conversationId: string): string | undefined
  stopAll(): void
}

export class AgentSessionService {
  /** conversationId → brand, set at start(), retained until the next start(). */
  private brandOf = new Map<string, AgentBrand>()

  private implFor(brand: AgentBrand): AgentSessionImpl {
    return brand === 'openai' ? codexExecSession : claudeStreamSessionService
  }

  private resolve(conversationId: string): AgentSessionImpl {
    return this.implFor(this.brandOf.get(conversationId) ?? 'claude')
  }

  async start(opts: AgentSessionStartOpts): Promise<string> {
    const brand = opts.brand ?? 'claude'
    this.brandOf.set(opts.conversationId, brand)
    return this.implFor(brand).start(opts)
  }

  sendUser(conversationId: string, text: string): boolean {
    return this.resolve(conversationId).sendUser(conversationId, text)
  }

  interrupt(conversationId: string): void {
    this.resolve(conversationId).interrupt(conversationId)
  }

  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    return this.resolve(conversationId).setPermissionMode(conversationId, mode)
  }

  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    return this.resolve(conversationId).respondToPermission(conversationId, decision)
  }

  stop(conversationId: string): void {
    this.resolve(conversationId).stop(conversationId)
  }

  isAlive(conversationId: string): boolean {
    return this.resolve(conversationId).isAlive(conversationId)
  }

  getSessionId(conversationId: string): string | undefined {
    return this.resolve(conversationId).getSessionId(conversationId)
  }

  stopAll(): void {
    claudeStreamSessionService.stopAll()
    codexExecSession.stopAll()
  }
}

export const agentSessionService = new AgentSessionService()
