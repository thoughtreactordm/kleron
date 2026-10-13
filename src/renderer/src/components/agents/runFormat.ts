// ---------------------------------------------------------------------------
// Pure presentation helpers for AgentRunRow. Extracted so the formatting rules
// (cost precision, human duration) are unit-testable without mounting a
// component — there is no Vue component-test harness in this repo.
// ---------------------------------------------------------------------------

import { isActiveRunStatus, type ConversationRunGroup } from '@shared/agents/run'

/** Format an accumulated session cost as an exact USD string, e.g. `$0.0123`. */
export function formatCost(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return '$0.00'
  // Sub-cent costs are common per-turn; show 4 dp so they don't read as $0.00.
  const dp = costUsd < 1 ? 4 : 2
  return `$${costUsd.toFixed(dp)}`
}

/**
 * Format a cost for a narrow row (D4): `<$0.01` below a cent, otherwise 2 dp.
 * Pair it with `formatCost` in a tooltip for the exact value.
 */
export function formatCostCompact(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return '$0.00'
  if (costUsd < 0.01) return '<$0.01'
  return `$${costUsd.toFixed(2)}`
}

/**
 * Human duration between two ISO timestamps, e.g. `2m 13s`, `45s`, `1h 4m`.
 * Pass `endIso = now` for a live (still-running) run. Returns `—` when the
 * span can't be computed (missing/invalid timestamps).
 */
export function formatDuration(startIso?: string, endIso?: string): string {
  const ms = durationMs(startIso, endIso)
  if (ms === undefined) return '—'
  let secs = Math.round(ms / 1000)

  const hours = Math.floor(secs / 3600)
  secs -= hours * 3600
  const mins = Math.floor(secs / 60)
  secs -= mins * 60

  if (hours > 0) return `${hours}h ${mins}m`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

/** Milliseconds between two ISO timestamps (never negative), or undefined if either is missing or invalid. */
export function durationMs(startIso?: string, endIso?: string): number | undefined {
  if (!startIso || !endIso) return undefined
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end)) return undefined
  return Math.max(0, end - start)
}

/** Where a conversation's duration ends: `now` while its run is live, else its last activity. */
export function runGroupEnd(
  group: Pick<ConversationRunGroup, 'status' | 'updatedAt'>,
  now: number
): string | undefined {
  return isActiveRunStatus(group.status) ? new Date(now).toISOString() : group.updatedAt
}
// ---------------------------------------------------------------------------
// History day grouping and paging (D9)
// ---------------------------------------------------------------------------

export type HistoryDayKey = 'today' | 'yesterday' | 'week' | 'older'

const HISTORY_DAY_LABELS: Record<HistoryDayKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  older: 'Older'
}

/** How many history conversations show at first, and how many each "Show more" adds. */
export const HISTORY_PAGE_SIZE = 10

/**
 * The local-calendar day bucket for an ISO timestamp. "This week" is the five
 * days before yesterday (a rolling week), so it never empties out on a Monday.
 * A missing or unparseable timestamp falls in Older; a future one in Today.
 */
export function historyDayOf(iso: string | undefined, now: number): HistoryDayKey {
  const time = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(time)) return 'older'
  const today = new Date(now)
  // Built from calendar parts, not by subtracting 24h, so DST days stay whole.
  const dayStart = (daysBack: number): number =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysBack).getTime()
  if (time >= dayStart(0)) return 'today'
  if (time >= dayStart(1)) return 'yesterday'
  if (time >= dayStart(6)) return 'week'
  return 'older'
}

export interface HistoryDayGroup<T> {
  key: HistoryDayKey
  label: string
  items: T[]
}

/**
 * The first `limit` items bucketed by day, with empty buckets dropped, plus
 * how many items stay hidden. `items` must already be newest first.
 */
export function pageHistoryByDay<T extends { updatedAt?: string }>(
  items: readonly T[],
  limit: number,
  now: number
): { days: HistoryDayGroup<T>[]; hidden: number } {
  const days: HistoryDayGroup<T>[] = []
  for (const item of items.slice(0, Math.max(0, limit))) {
    const key = historyDayOf(item.updatedAt, now)
    const last = days.at(-1)
    if (last?.key === key) last.items.push(item)
    else days.push({ key, label: HISTORY_DAY_LABELS[key], items: [item] })
  }
  return { days, hidden: Math.max(0, items.length - Math.max(0, limit)) }
}

// ---------------------------------------------------------------------------
// Wide-layout summary strip
// ---------------------------------------------------------------------------

export interface RunTotals {
  conversationsToday: number
  costToday: number
  costThisWeek: number
}

/**
 * Conversations and spend bucketed by the local day of their last activity.
 * A conversation's whole cost counts on that day. "This week" is the same
 * rolling seven days History's subheads cover (today, yesterday, this week).
 */
export function runTotals(
  groups: readonly Pick<ConversationRunGroup, 'updatedAt' | 'costUsd'>[],
  now: number
): RunTotals {
  const totals: RunTotals = { conversationsToday: 0, costToday: 0, costThisWeek: 0 }
  for (const group of groups) {
    const day = historyDayOf(group.updatedAt, now)
    if (day === 'older') continue
    totals.costThisWeek += group.costUsd
    if (day !== 'today') continue
    totals.conversationsToday++
    totals.costToday += group.costUsd
  }
  return totals
}

// ---------------------------------------------------------------------------
// Subagent summary
// ---------------------------------------------------------------------------

export interface WorkSummaryPart {
  text: string
  /** Colours the part; untoned parts take the surrounding text colour. */
  tone?: 'running' | 'failed' | 'muted'
}

/**
 * A conversation's subagents in plain words, only the parts that apply:
 * `3 subagents · 1 running · 1 failed`. Running also counts in-flight
 * background tasks. Empty when there is nothing to describe yet.
 */
export function workSummary(counts: {
  subagents: number
  running: number
  failed: number
  abandoned: number
}): WorkSummaryPart[] {
  const { subagents, running, failed, abandoned } = counts
  const parts: WorkSummaryPart[] = []
  if (subagents) parts.push({ text: `${subagents} ${subagents === 1 ? 'subagent' : 'subagents'}` })
  if (running) parts.push({ text: `${running} running`, tone: 'running' })
  if (failed) parts.push({ text: `${failed} failed`, tone: 'failed' })
  if (abandoned) parts.push({ text: `${abandoned} interrupted`, tone: 'muted' })
  return parts
}
