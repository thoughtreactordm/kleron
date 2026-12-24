// Thin wrapper over `shared/chat/liveActivity.ts` pinned to the `'familiar'` voice, so Familiar
// and Chat share one tool-activity engine. Output is deterministic first-person text for a running
// job.

import {
  describeLiveToolActivity as describeSharedLiveToolActivity,
  type LiveToolActivity,
  type LiveToolEventLike
} from '../chat/liveActivity'

export type {
  DescribeLiveToolOptions,
  LiveActivityVoice,
  LiveToolActivity,
  LiveToolEventLike
} from '../chat/liveActivity'

/**
 * Translate a live tool-use / shell / file-edit stream event into a loose,
 * first-person Familiar status line, or null when the event carries no
 * user-facing activity.
 */
export function describeLiveToolActivity(event: LiveToolEventLike): LiveToolActivity | null {
  return describeSharedLiveToolActivity(event, { voice: 'familiar' })
}
