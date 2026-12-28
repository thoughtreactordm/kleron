// Jev caps state at about 30–32k tokens (state plus questions about 64k). The service enforces the
// budget client-side because Vercel masks its size error (`max_tokens_exceeded`) as a 503 outage.

import { CHARS_PER_TOKEN, estimateTokens } from '../../../shared/chatTranscript'

/** Default state budget — leaves headroom under Jev's ~32k state cap. */
export const DECISION_STATE_TOKEN_BUDGET = 24_000

const TRUNCATION_MARKER = '\n\n[… truncated …]\n\n'

export { estimateTokens }

export function serializeState(state: string | Record<string, unknown>): string {
  return typeof state === 'string' ? state : JSON.stringify(state, null, 2)
}

/**
 * Keep the head and tail of `text` so it fits `tokenBudget`; the middle is
 * replaced by a marker. Returns `text` unchanged when it already fits.
 */
export function truncateState(text: string, tokenBudget = DECISION_STATE_TOKEN_BUDGET): string {
  if (estimateTokens(text) <= tokenBudget) return text
  const keep = Math.max(0, tokenBudget * CHARS_PER_TOKEN - TRUNCATION_MARKER.length)
  const head = Math.ceil(keep / 2)
  const tail = keep - head
  return text.slice(0, head) + TRUNCATION_MARKER + (tail > 0 ? text.slice(-tail) : '')
}
