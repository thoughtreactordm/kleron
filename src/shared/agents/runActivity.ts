// A call's events share a `callId`, so each call counts once; a result with no announcement still
// counts. Codex sets no call id and repeats `agent:tool-use` per phase, so only its results count,
// and its `web_search`, which has none, isn't counted.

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
