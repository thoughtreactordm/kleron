// =============================================================================
// Shared loop:run-event broadcaster — breaks loopHandlers ↔ ouroRuntimeHost cycle.
// =============================================================================

import { LOOP_RUN_EVENT_CHANNEL, type LoopRunEvent } from '../../../shared/loop'
import { broadcast } from '../windowBroadcast'

/** Push a live-run event to every open window. */
export function emitLoopRunEvent(event: LoopRunEvent): void {
  broadcast(LOOP_RUN_EVENT_CHANNEL, event)
}
