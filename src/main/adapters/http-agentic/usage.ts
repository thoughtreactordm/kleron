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
 * Adds `u` to `totals` and `turn` (mutating) and returns the `agent:usage` fields. The
 * turnInputTokens and turnOutputTokens fields are the turn's running totals, so the latest values
 * cover every tool round; without `turn` they cover this call alone. Cost appears only once a
 * charge is reported, so unpriced brands show no cost, not $0.00.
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
