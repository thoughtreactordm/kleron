// Per-terminal in-memory record of the in-flight turn's events for renderer reload replay.
import { createRepeatCollapser } from '@shared/diagnostics'
import type { StreamEvent } from '@shared/streamEvents'
import { recordDiagnostic } from '../diagnostics/record'

const journalDrops = createRepeatCollapser(60_000)

const TURN_START = 'turn:start'
const TURN_TERMINAL = new Set(['turn:end', 'turn:waiting', 'agent:complete', 'agent:error'])

export const TURN_JOURNAL_SKIP: ReadonlySet<string> = new Set([
  'agent:raw',
  'agent:usage',
  'agent:permission-request',
  'agent:cost-update',
  'agent:title',
  'agent:config'
])
const MAX_EVENTS = 1000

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
  truncated?: true
}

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
      // A long queue moves up often, and a reloaded window asks for the places anyway.
      if (event.type === 'agent:task-updated' && event.backgroundTask?.status === 'queued') continue
      if (event.type === TURN_START) {
        this.entries.set(event.agentId, { active: true, events: [event] })
        continue
      }
      const entry = this.entries.get(event.agentId)
      if (!entry) {
        const { report, repeats } = journalDrops(
          `pre-turn\u0000${event.agentId}\u0000${event.type}`,
          Date.now()
        )
        if (report) {
          recordDiagnostic({
            level: 'debug',
            tag: 'turn:journal',
            msg: 'dropped events before the first turn:start',
            data: { agentId: event.agentId, type: event.type, ...(repeats ? { repeats } : {}) }
          })
        }
        continue
      }

      // Streamed text arrives as many tiny deltas (`message: ''`); keep one event per run of them so a
      // long reply cannot push its own head out of the cap.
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
        entry.truncated = true
        if (entry.events.length > 1) {
          entry.events.splice(1, 1)
        } else {
          entry.events.shift()
        }
        const { report, repeats } = journalDrops(`overflow\u0000${event.agentId}`, Date.now())
        if (report) {
          recordDiagnostic({
            level: 'debug',
            tag: 'turn:journal',
            msg: 'turn journal overflow dropped the oldest event',
            data: {
              agentId: event.agentId,
              type: event.type,
              maxEvents: MAX_EVENTS,
              ...(repeats ? { repeats } : {})
            }
          })
        }
      }
      if (TURN_TERMINAL.has(event.type)) {
        const finished = entry.events
        this.entries.delete(event.agentId)
        this.onComplete?.(finished)
      }
    }
  }

  activeTurn(terminalId: string): StreamEvent[] | null {
    const entry = this.entries.get(terminalId)
    return entry?.active ? entry.events : null
  }

  /** Whether the running turn has lost events to the cap. */
  isTruncated(terminalId: string): boolean {
    return this.entries.get(terminalId)?.truncated === true
  }

  has(terminalId: string): boolean {
    return this.entries.has(terminalId)
  }

  forget(terminalId: string): void {
    this.entries.delete(terminalId)
  }
}
