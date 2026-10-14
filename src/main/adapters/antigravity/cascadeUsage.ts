/**
 * Token accounting for Cascade turns (WS9-23). Reads a step's
 * `metadata.modelUsage` (one per model call, see `CascadeModelUsage`) and
 * folds it into the session's running totals for `agent:usage`. Kept out of
 * session.ts, which is electron-bound, so it is unit-testable.
 */
import type { StreamEvent } from '../../../shared/streamEvents'
import type { CascadeModelUsage, CascadeStep } from './AntigravityCascadeClient'

/** One model call's counts, parsed from the wire's int64 strings. */
export interface CascadeStepUsage {
  /** `bot-<uuid>`; the dedupe key when present. */
  messageId?: string
  /** The served model's enum, for the context-window lookup. */
  model?: string
  /** Fresh input only; cached input is `cacheReadTokens`. */
  inputTokens: number
  /** Thinking + response. */
  outputTokens: number
  cacheReadTokens: number
}

/** Running totals for one session, plus the current turn's share. */
export interface CascadeUsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  turnInputTokens: number
  turnOutputTokens: number
  turnCacheReadTokens: number
  /** Model calls already counted, so a step read twice is counted once. */
  seen: Set<string>
}

/**
 * Upper bound on `seen`. One entry per model call, so a long session would
 * otherwise grow it forever; a replay only ever re-reads recent steps, so the
 * oldest entries are the safe ones to drop (Set keeps insertion order).
 */
const MAX_SEEN = 2000

export function newCascadeUsageTotals(): CascadeUsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    turnInputTokens: 0,
    turnOutputTokens: 0,
    turnCacheReadTokens: 0,
    seen: new Set()
  }
}

/** Zero the turn counters; the session totals carry on. */
export function beginCascadeUsageTurn(totals: CascadeUsageTotals): void {
  totals.turnInputTokens = 0
  totals.turnOutputTokens = 0
  totals.turnCacheReadTokens = 0
}

function count(value: string | number | undefined): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * The step's usage, or null when it carries none. `outputTokens` already
 * includes the thinking/response split; summing those as well would double it.
 */
export function readCascadeStepUsage(step: CascadeStep): CascadeStepUsage | null {
  const mu: CascadeModelUsage | undefined = step.metadata?.modelUsage
  if (!mu || typeof mu !== 'object') return null
  const usage: CascadeStepUsage = {
    ...(mu.messageId ? { messageId: mu.messageId } : {}),
    ...(mu.model ? { model: mu.model } : {}),
    inputTokens: count(mu.inputTokens),
    outputTokens: count(mu.outputTokens),
    cacheReadTokens: count(mu.cacheReadTokens)
  }
  if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens === 0) return null
  return usage
}

/**
 * Add `u` to `totals` (mutating) and return the `agent:usage` fields, or null
 * when this model call was already counted. `contextUsedTokens` is the latest
 * call's whole prompt plus its reply: each call re-sends the conversation, so
 * that is how full the window is now.
 */
export function accumulateCascadeUsage(
  totals: CascadeUsageTotals,
  u: CascadeStepUsage,
  contextLimit: number | undefined
): Pick<
  StreamEvent,
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheReadTokens'
  | 'turnInputTokens'
  | 'turnOutputTokens'
  | 'turnCacheReadTokens'
  | 'contextUsedTokens'
  | 'contextLimit'
> | null {
  if (u.messageId) {
    if (totals.seen.has(u.messageId)) return null
    totals.seen.add(u.messageId)
    if (totals.seen.size > MAX_SEEN) {
      totals.seen.delete(totals.seen.values().next().value as string)
    }
  }
  totals.inputTokens += u.inputTokens
  totals.outputTokens += u.outputTokens
  totals.cacheReadTokens += u.cacheReadTokens
  totals.turnInputTokens += u.inputTokens
  totals.turnOutputTokens += u.outputTokens
  totals.turnCacheReadTokens += u.cacheReadTokens
  const contextUsedTokens = u.inputTokens + u.cacheReadTokens + u.outputTokens
  return {
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    cacheReadTokens: totals.cacheReadTokens,
    turnInputTokens: totals.turnInputTokens,
    turnOutputTokens: totals.turnOutputTokens,
    turnCacheReadTokens: totals.turnCacheReadTokens,
    contextUsedTokens,
    ...(contextLimit && contextLimit > 0 ? { contextLimit } : {})
  }
}
