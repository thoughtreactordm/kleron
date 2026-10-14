// ---------------------------------------------------------------------------
// Tool-call counting for the Agents panel (WS9-27), shared so the parser
// fixture tests in main count exactly the way the renderer store does.
// ---------------------------------------------------------------------------
//
// Every brand announces a call as `agent:tool-use`, `agent:file-edit` or
// `agent:shell-cmd`, and finishes it with `agent:tool-result` carrying
// `isError`. Both share a `callId`, so a call counts once however many events
// it produces. A result can arrive with no announcement (HTTP's rejected
// arguments, Kiro's turn-end settle), so a result alone also counts as a call.
//
// Codex sets no call id, and repeats `agent:tool-use` across an item's phases,
// so without an id only results count. Codex `web_search` has no result and is
// therefore not counted.

import type { StreamEvent, StreamEventType } from '../streamEvents'

const CALL_EVENTS: ReadonlySet<StreamEventType> = new Set([
  'agent:tool-use',
  'agent:file-edit',
  'agent:shell-cmd'
])

export interface ToolTally {
  calls: number
  errors: number
  /** Call ids already counted as calls. */
  seen: Set<string>
  /** Call ids already counted as errors. */
  failed: Set<string>
}

export function createToolTally(): ToolTally {
  return { calls: 0, errors: 0, seen: new Set(), failed: new Set() }
}

/** Fold one stream event into the tally; returns whether a count changed. */
export function tallyToolEvent(
  tally: ToolTally,
  event: Pick<StreamEvent, 'type' | 'callId' | 'isError'>
): boolean {
  const isResult = event.type === 'agent:tool-result'
  if (!isResult && !CALL_EVENTS.has(event.type)) return false
  const { callId } = event
  if (!callId) {
    if (!isResult) return false
    tally.calls++
    if (event.isError) tally.errors++
    return true
  }
  let changed = false
  if (!tally.seen.has(callId)) {
    tally.seen.add(callId)
    tally.calls++
    changed = true
  }
  if (isResult && event.isError && !tally.failed.has(callId)) {
    tally.failed.add(callId)
    tally.errors++
    changed = true
  }
  return changed
}
