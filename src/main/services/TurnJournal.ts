import type { StreamEvent } from '@shared/streamEvents'

const TURN_START = 'turn:start'
const TURN_TERMINAL = new Set(['turn:end', 'turn:waiting', 'agent:complete', 'agent:error'])
/** Not replayable: transient or handled by their own stores. Familiar's run_events reuse it. */
export const TURN_JOURNAL_SKIP: ReadonlySet<string> = new Set([
  'agent:raw',
  'agent:usage',
  'agent:permission-request',
  'agent:cost-update',
  'agent:title',
  'agent:config'
])
const MAX_EVENTS = 1000 // matches StreamParserService MAX_RING_BUFFER

/** A reply or thinking chunk streamed as a delta: no message, only `content`. */
function isTextDelta(event: StreamEvent): boolean {
  return (
    (event.type === 'agent:reasoning' || event.type === 'agent:thinking') &&
    event.message === '' &&
    typeof event.content === 'string'
  )
}

interface JournalEntry {
  active: boolean
  events: StreamEvent[]
}

/**
 * Per-terminal record of the current turn's stream events, kept so a renderer
 * that reloads mid-turn (Vite page reload, window recreate) can rebuild the
 * streaming bubble from main, which is the only process that saw the events.
 * Brand-agnostic by construction: it observes `parser:event` after batching.
 */
export class TurnJournal {
  private entries = new Map<string, JournalEntry>()
  private onComplete?: (events: StreamEvent[]) => void

  /**
   * Called with a turn's whole event list the moment it ends, before the entry
   * is dropped. The reply writer (R1-10) hangs off this rather than tapping
   * `parser:event` a second time: the journal is already the one thing in main
   * that knows where a turn starts and stops, for every brand.
   */
  setOnComplete(fn: (events: StreamEvent[]) => void): void {
    this.onComplete = fn
  }

  record(events: StreamEvent[]): void {
    for (const event of events) {
      if (TURN_JOURNAL_SKIP.has(event.type)) continue
      if (event.type === TURN_START) {
        this.entries.set(event.agentId, { active: true, events: [event] })
        continue
      }
      const entry = this.entries.get(event.agentId)
      if (!entry) continue // events before the first turn:start are not a turn
      // Streamed text arrives as many tiny deltas (`message: ''`); keep one event per run
      // of them so a long reply cannot push its own head out of the cap.
      const last = entry.events[entry.events.length - 1]
      if (isTextDelta(event) && last && last.type === event.type && isTextDelta(last)) {
        entry.events[entry.events.length - 1] = { ...last, content: last.content! + event.content }
        continue
      }
      if (event.type === 'agent:tool-progress') {
        const index = entry.events.findIndex(
          (e) => e.type === event.type && e.callId === event.callId
        )
        if (index >= 0) {
          entry.events[index] = event
          continue
        }
      }
      entry.events.push(event)
      if (entry.events.length > MAX_EVENTS) {
        // Retain index 0 (turn:start) so replay always has the bubble-creating event.
        if (entry.events.length > 1) {
          entry.events.splice(1, 1)
        } else {
          entry.events.shift()
        }
      }
      if (TURN_TERMINAL.has(event.type)) {
        const finished = entry.events
        this.entries.delete(event.agentId)
        this.onComplete?.(finished)
      }
    }
  }

  /** Events of the in-flight turn on `terminalId`, or null when no turn is open. */
  activeTurn(terminalId: string): StreamEvent[] | null {
    const entry = this.entries.get(terminalId)
    return entry?.active ? entry.events : null
  }

  has(terminalId: string): boolean {
    return this.entries.has(terminalId)
  }

  forget(terminalId: string): void {
    this.entries.delete(terminalId)
  }
}
