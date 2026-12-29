// One parser per terminal: `ClaudeStreamParser`, `CursorStreamParser` or `CodexParser` by brand.
// Events go out through the shared IPC batcher (`queueBroadcast`), one `parser:event` array per
// frame.

import { broadcast, queueBroadcast } from './windowBroadcast'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import {
  STREAM_TERMINAL_PREFIX,
  type StreamEvent,
  type AgentCostData,
  type HandoffData,
  type TransportMode,
  type PermissionRequest
} from '../../shared/streamEvents'
import { ClaudeStreamParser, type MidTurnDeath } from './ClaudeStreamParser'
import { CodexParser } from './CodexParserService'
import { CursorStreamParser } from './CursorStreamParser'

export interface StreamErrorOverride {
  message: string
  errorCode?: StreamEvent['errorCode']
  oom?: StreamEvent['oom']
}

interface StreamParserAdapter {
  feed(data: string): void
  feedStderr?(data: string): void
  finalize(exitCode?: number, diedMidTurn?: MidTurnDeath, errorOverride?: StreamErrorOverride): void
  beginTurn?(): void
  completeStaleTurn?(reason?: string, errorOverride?: StreamErrorOverride): void
  hasPendingBackgroundTasks?(): boolean
  hasOpenTurn?(): boolean
  markTurnInterrupted?(): void
  supersedeInterruptedTurn?(): void
  messageSent?(text: string): void
  isAwaitingReply?(): boolean
  closeTasks?(): void
}

/** One `compaction` diagnostics record per compaction phase. */
export function recordCompaction(
  tabId: string,
  brand: string | undefined,
  event: StreamEvent
): void {
  const failed = event.compactionPhase === 'failed'
  getDiagnosticsLog().record({
    src: 'main',
    level: failed ? 'warn' : 'info',
    tag: 'compaction',
    msg: `context compaction ${event.compactionPhase ?? 'event'}`,
    data: {
      tabId,
      ...(tabId.startsWith(STREAM_TERMINAL_PREFIX) && {
        conversationId: tabId.slice(STREAM_TERMINAL_PREFIX.length)
      }),
      brand: brand ?? 'claude',
      stage: 'native',
      phase: event.compactionPhase,
      trigger: event.compactionTrigger,
      preTokens: event.compactionPreTokens,
      postTokens: event.compactionPostTokens,
      ...(failed && { error: event.compactionError })
    }
  })
}

export class StreamParserService {
  private parsers = new Map<string, StreamParserAdapter>()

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
      if (event.type === 'agent:compaction') recordCompaction(tabId, agentBrand, event)
      queueBroadcast('parser:event', event)
    }
    const emitCostFn = (cost: AgentCostData): void => {
      broadcast('parser:cost', cost)
    }

    const emitHandoffFn = (handoff: HandoffData): void => {
      broadcast('parser:handoff', handoff)
    }

    // A replaced session's process ends unheard, so its parser never gets finalized.
    this.parsers.get(tabId)?.closeTasks?.()

    if (agentBrand === 'openai') {
      this.parsers.set(
        tabId,
        new CodexParser(tabId, agentLabel, emitFn, emitCostFn, emitHandoffFn, transportMode)
      )
      return
    }

    const Parser = agentBrand === 'cursor' ? CursorStreamParser : ClaudeStreamParser
    this.parsers.set(
      tabId,
      new Parser(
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
  detach(
    tabId: string,
    exitCode?: number,
    diedMidTurn?: MidTurnDeath,
    errorOverride?: StreamErrorOverride
  ): void {
    const parser = this.parsers.get(tabId)
    if (parser) {
      parser.finalize(exitCode, diedMidTurn, errorOverride)
      this.parsers.delete(tabId)
    }
  }

  feed(tabId: string, data: string): void {
    this.parsers.get(tabId)?.feed(data)
  }

  feedStderr(tabId: string, data: string): void {
    this.parsers.get(tabId)?.feedStderr?.(data)
  }

  beginTurn(tabId: string): void {
    this.parsers.get(tabId)?.beginTurn?.()
  }

  completeStaleTurn(tabId: string, reason?: string, errorOverride?: StreamErrorOverride): void {
    this.parsers.get(tabId)?.completeStaleTurn?.(reason, errorOverride)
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

  messageSent(tabId: string, text: string): void {
    this.parsers.get(tabId)?.messageSent?.(text)
  }

  isAwaitingReply(tabId: string): boolean {
    return this.parsers.get(tabId)?.isAwaitingReply?.() ?? false
  }
}

export const streamParserService = new StreamParserService()
