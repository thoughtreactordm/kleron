// usage.ts — folds one provider call's TurnUsage into the session's running
// totals and builds the `agent:usage` StreamEvent fields. Kept out of
// session.ts (which is electron-bound) so it is unit-testable.

import type { StreamEvent } from '../../../shared/streamEvents'
import type { TurnUsage } from './stream'

/** Running totals across a session's provider calls. */
export interface UsageTotals {
  inputTokens: number
  outputTokens: number
  /** Undefined until a provider reports a real charge (Ollama/Kimi never do). */
  costUsd?: number
}

/**
 * Add `u` to `totals` (mutating) and return the usage fields for `agent:usage`.
 * Cost fields are present only once the provider has reported a charge, so
 * unpriced brands keep showing no cost rather than `$0.00`.
 */
export function accumulateUsage(
  totals: UsageTotals,
  u: TurnUsage
): Pick<
  StreamEvent,
  | 'turnInputTokens'
  | 'turnOutputTokens'
  | 'inputTokens'
  | 'outputTokens'
  | 'costUsd'
  | 'turnCostUsd'
> {
  totals.inputTokens += u.inputTokens ?? 0
  totals.outputTokens += u.outputTokens ?? 0
  if (u.costUsd !== undefined) totals.costUsd = (totals.costUsd ?? 0) + u.costUsd
  return {
    turnInputTokens: u.inputTokens,
    turnOutputTokens: u.outputTokens,
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    ...(u.costUsd !== undefined && { turnCostUsd: u.costUsd }),
    ...(totals.costUsd !== undefined && { costUsd: totals.costUsd })
  }
}
