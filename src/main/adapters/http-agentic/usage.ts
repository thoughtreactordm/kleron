// usage.ts — folds one provider call's TurnUsage into the session's running
// totals and builds the `agent:usage` StreamEvent fields. Kept out of
// session.ts (which is electron-bound) so it is unit-testable.

import type { StreamEvent } from '../../../shared/streamEvents'
import type { TurnUsage } from './stream'

/** Running totals across a session's provider calls. */
export interface UsageTotals {
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  /** Undefined until a provider reports a real charge (Ollama/Kimi never do). */
  costUsd?: number
}

/**
 * Add `u` to `totals` and `turn` (mutating) and return the usage fields for
 * `agent:usage`. The `turn*` fields are `turn`'s running totals: one user turn
 * makes a provider call per tool round, and a consumer that keeps the latest
 * `turn*` values (the executor's run cost) must see the whole turn, not its
 * last call. Without `turn` they are this call alone. Cost fields are present
 * only once the provider has reported a charge, so unpriced brands keep
 * showing no cost rather than `$0.00`.
 */
export function accumulateUsage(
  totals: UsageTotals,
  u: TurnUsage,
  turn: UsageTotals = { inputTokens: 0, outputTokens: 0 }
): Pick<
  StreamEvent,
  | 'turnInputTokens'
  | 'turnOutputTokens'
  | 'inputTokens'
  | 'outputTokens'
  | 'costUsd'
  | 'turnCostUsd'
> {
  for (const t of [totals, turn]) {
    t.inputTokens += u.inputTokens ?? 0
    t.outputTokens += u.outputTokens ?? 0
    if (u.costUsd !== undefined) t.costUsd = (t.costUsd ?? 0) + u.costUsd
    if (u.cachedInputTokens !== undefined)
      t.cachedInputTokens = (t.cachedInputTokens ?? 0) + u.cachedInputTokens
  }
  return {
    turnInputTokens: turn.inputTokens,
    turnOutputTokens: turn.outputTokens,
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    ...(turn.costUsd !== undefined && { turnCostUsd: turn.costUsd }),
    ...(totals.costUsd !== undefined && { costUsd: totals.costUsd })
  }
}
