// ---------------------------------------------------------------------------
// StreamParserService — singleton managing per-agent stream parsers
// ---------------------------------------------------------------------------
// One parser per terminal: `ClaudeStreamParser`, `CursorStreamParser` or
// `CodexParser` by brand. Their events are batched into one `parser:event`
// broadcast per event-loop turn.

import { broadcast } from './windowBroadcast'
import type {
  StreamEvent,
  AgentCostData,
  HandoffData,
  TransportMode,
  PermissionRequest
} from '../../shared/streamEvents'
import { ClaudeStreamParser } from './ClaudeStreamParser'
import { CodexParser } from './CodexParserService'
import { CursorStreamParser } from './CursorStreamParser'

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
