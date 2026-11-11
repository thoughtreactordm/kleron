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
  /**
   * The server's reading of the window for the current turn, once the push
   * stream has sent one. Dropped when a turn starts: a turn that falls back to
   * polling gets no readings, and the last turn's figure would stay on the
   * meter for the rest of the session.
   */
  contextWindow?: CascadeContextWindow
  /** The budget from the last reading. It belongs to the model, so it is kept. */
  serverContextLimit?: number
}

/**
 * The server's own account of how full the conversation's window is, from
 * `AgentStateUpdate.contextWindowUsage` ([LIVE 2026-11-11], 2.31.0).
 * `maxTokens` is the budget the server compacts against (256,000 for
 * gemini-3.8-flash-high), not the model catalog's `maxTokens` (1,048,576),
 * so when it is known it replaces the catalog figure as the limit.
 */
export interface CascadeContextWindow {
  usedTokens: number
  maxTokens: number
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
  totals.contextWindow = undefined
}

function count(value: string | number | undefined): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** A frame's `contextWindowUsage`, or null when it names no budget. */
export function readCascadeContextWindow(raw: unknown): CascadeContextWindow | null {
  if (!raw || typeof raw !== 'object') return null
  const usage = raw as { estimatedTokensUsed?: number; maxContextTokens?: number }
  const maxTokens = count(usage.maxContextTokens)
  if (maxTokens === 0) return null
  return { usedTokens: count(usage.estimatedTokensUsed), maxTokens }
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

type CascadeUsageFields = Pick<
  StreamEvent,
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheReadTokens'
  | 'turnInputTokens'
  | 'turnOutputTokens'
  | 'turnCacheReadTokens'
  | 'contextUsedTokens'
  | 'contextLimit'
>

function usageFields(
  totals: CascadeUsageTotals,
  contextUsedTokens: number,
  contextLimit: number | undefined
): CascadeUsageFields {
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

/**
 * Record the server's reading of the window and return the `agent:usage`
 * fields for it. From here on it is the context figure for the session: the
 * per-call sum below would disagree with it between frames.
 */
export function setCascadeContextWindow(
  totals: CascadeUsageTotals,
  contextWindow: CascadeContextWindow
): CascadeUsageFields {
  totals.contextWindow = contextWindow
  totals.serverContextLimit = contextWindow.maxTokens
  return usageFields(totals, contextWindow.usedTokens, contextWindow.maxTokens)
}

/**
 * Add `u` to `totals` (mutating) and return the `agent:usage` fields, or null
 * when this model call was already counted. Without a server reading of the
 * window, `contextUsedTokens` is the latest call's whole prompt plus its
 * reply: each call re-sends the conversation, so that is how full it is now.
 */
export function accumulateCascadeUsage(
  totals: CascadeUsageTotals,
  u: CascadeStepUsage,
  contextLimit: number | undefined
): CascadeUsageFields | null {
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
  const server = totals.contextWindow
  if (server) return usageFields(totals, server.usedTokens, server.maxTokens)
  return usageFields(
    totals,
    u.inputTokens + u.cacheReadTokens + u.outputTokens,
    totals.serverContextLimit ?? contextLimit
  )
}
