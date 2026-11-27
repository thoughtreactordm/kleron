/**
 * The Antigravity brand's two chat transports behind one session surface
 * (WS40-5): Google's own `agy acp` and the Antigravity IDE's language server
 * (Cascade). `antigravity.chatTransport` picks the one a new chat starts on; a
 * running chat stays on the one it started on until it is stopped, so a
 * settings flip never strands a turn. Switching back is the same setting, so
 * the Cascade adapter can be deleted later without a gap.
 *
 * A resume id from one transport means nothing to the other: the ACP side
 * answers it with a fresh session and its "couldn't restore" warning, and
 * Cascade starts a new cascade.
 *
 * Electron-free; `chatTransport.ts` wires the real sessions.
 */
import type { AgentImageBlock } from '../../../shared/agentImages'
import type { ClaudePermissionMode, PermissionDecision } from '../../../shared/permissions'

export type AntigravityTransport = 'acp' | 'cascade'

/** What both transports implement (the shape `AgentSessionService` drives). */
export interface AntigravityChatImpl<StartOpts extends { conversationId: string }> {
  start(opts: StartOpts): Promise<string>
  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean
  interrupt(conversationId: string, opts?: { endCommands?: boolean }): void
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean
  stop(conversationId: string): void
  isAlive(conversationId: string): boolean
  getSessionId(conversationId: string): string | undefined
  stopAll(): void
}

export interface AntigravityChatRouterDeps {
  /** `antigravity.chatTransport`, read at each start. */
  transport(): AntigravityTransport
  /** `antigravity.enabled`. Cascade refuses on its own; this covers ACP too. */
  enabled(): boolean
  log?(event: string, conversationId: string, meta?: Record<string, unknown>): void
}

/** Why an ACP chat didn't start: the WS40-2 opt-in is off. */
export const AGY_DISABLED_MESSAGE =
  'Antigravity is turned off. To chat with Gemini through Google’s Antigravity CLI (`agy`), turn on Settings → Agent Runtimes → Use Antigravity (Google).'

export class AntigravityChatRouter<
  StartOpts extends { conversationId: string }
> implements AntigravityChatImpl<StartOpts> {
  /** conversationId → the transport its live (or last) session runs on. */
  private owner = new Map<string, AntigravityTransport>()

  constructor(
    private readonly impls: Record<AntigravityTransport, AntigravityChatImpl<StartOpts>>,
    private readonly deps: AntigravityChatRouterDeps
  ) {}

  /** The transport a conversation runs on, or would start on. */
  transportOf(conversationId: string): AntigravityTransport {
    return this.owner.get(conversationId) ?? this.deps.transport()
  }

  async start(opts: StartOpts): Promise<string> {
    const transport = this.deps.transport()
    if (transport === 'acp' && !this.deps.enabled()) throw new Error(AGY_DISABLED_MESSAGE)
    const { conversationId } = opts
    const previous = this.owner.get(conversationId)
    // A restart on the other transport ends the old session first.
    if (previous && previous !== transport) this.impls[previous].stop(conversationId)
    this.owner.set(conversationId, transport)
    this.deps.log?.('start', conversationId, {
      transport,
      switchedFrom: previous !== transport ? previous : undefined
    })
    return this.impls[transport].start(opts)
  }

  private impl(conversationId: string): AntigravityChatImpl<StartOpts> {
    return this.impls[this.transportOf(conversationId)]
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    return this.impl(conversationId).sendUser(conversationId, text, images)
  }

  interrupt(conversationId: string, opts?: { endCommands?: boolean }): void {
    this.impl(conversationId).interrupt(conversationId, opts)
  }

  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    return this.impl(conversationId).setPermissionMode(conversationId, mode)
  }

  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    return this.impl(conversationId).respondToPermission(conversationId, decision)
  }

  stop(conversationId: string): void {
    this.impl(conversationId).stop(conversationId)
    this.owner.delete(conversationId)
  }

  isAlive(conversationId: string): boolean {
    return this.impl(conversationId).isAlive(conversationId)
  }

  getSessionId(conversationId: string): string | undefined {
    return this.impl(conversationId).getSessionId(conversationId)
  }

  stopAll(): void {
    this.impls.acp.stopAll()
    this.impls.cascade.stopAll()
    this.owner.clear()
  }
}
