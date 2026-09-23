// decision/state.ts — state serialization, size estimate, head+tail truncation.
//
// Jev caps state at ~30–32k tokens (state + questions ≈ 64k). The service
// enforces the budget client-side rather than trusting the server's size error:
// Vercel masks `max_tokens_exceeded` as a 503 outage (WS23-1 findings).

/** Default state budget — leaves headroom under Jev's ~32k state cap. */
export const DECISION_STATE_TOKEN_BUDGET = 24_000

/** Conservative chars-per-token estimate (no tokenizer for Jev). */
const CHARS_PER_TOKEN = 4

const TRUNCATION_MARKER = '\n\n[… truncated …]\n\n'

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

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
