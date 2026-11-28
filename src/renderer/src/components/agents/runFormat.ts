// ---------------------------------------------------------------------------
// Pure presentation helpers for AgentRunRow. Extracted so the formatting rules
// (cost precision, human duration) are unit-testable without mounting a
// component — there is no Vue component-test harness in this repo.
// ---------------------------------------------------------------------------

import {
  isActiveRunStatus,
  type AgentRun,
  type ConversationRunGroup,
  type RunTokens
} from '@shared/agents/run'
import { describeRates, estimateRunCost, type RunPricing } from '@shared/agents/runCost'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'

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

const TOKEN_UNITS = [
  { size: 1e3, suffix: 'k' },
  { size: 1e6, suffix: 'M' },
  { size: 1e9, suffix: 'B' }
] as const

/** One decimal below 10 (`9.4`), whole numbers above (`182`). */
function roundCompact(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value)
}

/** Format a token count compactly, e.g. `812`, `9.4k`, `182k`, `1.2M`. */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0'
  let unit = -1
  while (unit + 1 < TOKEN_UNITS.length && count >= TOKEN_UNITS[unit + 1].size) unit++
  if (unit < 0) {
    const whole = Math.round(count)
    if (whole < 1000) return String(whole)
    unit = 0
  }
  let value = roundCompact(count / TOKEN_UNITS[unit].size)
  // Rounding can carry into the next unit: 999.6k reads as 1M, not 1000k.
  if (value >= 1000 && unit + 1 < TOKEN_UNITS.length) {
    unit++
    value = roundCompact(count / TOKEN_UNITS[unit].size)
  }
  return `${value}${TOKEN_UNITS[unit].suffix}`
}

/** Input + output tokens, or undefined when neither was reported. */
export function totalTokens(tokens: RunTokens): number | undefined {
  if (tokens.inputTokens == null && tokens.outputTokens == null) return undefined
  return (tokens.inputTokens ?? 0) + (tokens.outputTokens ?? 0)
}

export interface TokenSummary {
  /** Compact `in / out`, e.g. `182k / 9.4k`. */
  label: string
  /** Exact counts, cache read/write and cache hit rate where cache data exists. */
  detail: string
}

/** A run's or group's tokens for display, or undefined when the brand reported none. */
export function tokenSummary(tokens: RunTokens): TokenSummary | undefined {
  if (totalTokens(tokens) === undefined) return undefined
  const input = tokens.inputTokens ?? 0
  const output = tokens.outputTokens ?? 0
  const exact = (n: number): string => n.toLocaleString('en-US')
  const parts = [`${exact(input)} in`, `${exact(output)} out`]
  const { cacheReadTokens: cacheRead, cacheCreateTokens: cacheWrite } = tokens
  if (cacheRead != null) parts.push(`${exact(cacheRead)} cache read`)
  if (cacheWrite != null) parts.push(`${exact(cacheWrite)} cache write`)
  if (cacheRead != null && input + cacheRead > 0) {
    parts.push(`${Math.round((cacheRead / (input + cacheRead)) * 100)}% cache hit rate`)
  }
  return {
    label: `${formatTokens(input)} / ${formatTokens(output)}`,
    detail: parts.join(' · ')
  }
}

// ---------------------------------------------------------------------------
// Cost: reported USD, catalog estimates and credits, never mixed (WS9-26)
// ---------------------------------------------------------------------------

/** A run's catalog price: undefined = not priceable or still loading, null = no match. */
export type RunPriceLookup = (run: AgentRun) => RunPricing | null | undefined

export interface RunCost {
  /** USD the brands reported (Claude). */
  reported: number
  /** API-equivalent USD for runs with tokens but no reported cost; undefined when none priced. */
  estimated?: number
  /** The catalog rates each estimated model was priced at. */
  rates: string[]
  /** Models with tokens but no confident catalog price, so left out of the estimate. */
  unpriced: string[]
  /** Metered credits by unit (Kiro); never converted to dollars. */
  credits: { amount: number; unit: string }[]
}

/** A conversation's cost, split by kind. Each run counts in exactly one part. */
export function runCost(
  group: Pick<ConversationRunGroup, 'runs'>,
  priceOf: RunPriceLookup
): RunCost {
  const cost: RunCost = { reported: 0, rates: [], unpriced: [], credits: [] }
  const addOnce = (list: string[], item: string): void => {
    if (!list.includes(item)) list.push(item)
  }
  for (const run of group.runs) {
    if (run.costUsd > 0) {
      cost.reported += run.costUsd
      continue
    }
    if (run.creditsUsed != null && run.creditsUsed > 0) {
      const unit = run.creditUnit || 'credits'
      const entry = cost.credits.find((c) => c.unit === unit)
      if (entry) entry.amount += run.creditsUsed
      else cost.credits.push({ amount: run.creditsUsed, unit })
      continue
    }
    const price = priceOf(run)
    if (price === undefined) continue
    const usd = price ? estimateRunCost(run, run.usageSource, price.pricing) : undefined
    if (price && usd !== undefined) {
      cost.estimated = (cost.estimated ?? 0) + usd
      addOnce(cost.rates, describeRates(price))
    } else {
      addOnce(cost.unpriced, run.model)
    }
  }
  return cost
}

/** An estimate, marked as one: `~$0.8500 est.` */
export function formatEstimate(usd: number): string {
  return `~${formatCost(usd)} est.`
}

/** Credits in their own unit, e.g. `12.5 credits`. */
export function formatCredits(credits: { amount: number; unit: string }): string {
  return `${Math.round(credits.amount * 100) / 100} ${credits.unit}`
}

/** The cost cell's tooltip: how an estimate was made, and what it leaves out. */
export function runCostDetail(cost: RunCost): string | undefined {
  const lines: string[] = []
  if (cost.estimated !== undefined) {
    lines.push('Estimated from API catalog prices:', ...cost.rates)
  }
  if (cost.unpriced.length) {
    lines.push(`No catalog price for ${cost.unpriced.join(', ')}, so not estimated`)
  }
  return lines.length ? lines.join('\n') : undefined
}

/**
 * Human duration between two ISO timestamps, e.g. `2m 13s`, `45s`, `1h 4m`.
 * Pass `endIso = now` for a live (still-running) run. Returns `—` when the
 * span can't be computed (missing/invalid timestamps).
 */
export function formatDuration(startIso?: string, endIso?: string): string {
  const ms = durationMs(startIso, endIso)
  return ms === undefined ? '—' : formatMs(ms)
}

/** Human duration for a span in milliseconds, e.g. `2m 13s`, `45s`, `1h 4m`. */
export function formatMs(ms: number): string {
  let secs = Math.round(Math.max(0, ms) / 1000)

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

/** Closed time plus the open stretch up to `now`; undefined when the time isn't tracked. */
export function liveMs(
  closed: number | undefined,
  sinceIso: string | undefined,
  now: number
): number | undefined {
  const since = sinceIso ? Date.parse(sinceIso) : NaN
  const open = Number.isNaN(since) ? 0 : Math.max(0, now - since)
  if (closed == null && Number.isNaN(since)) return undefined
  return (closed ?? 0) + open
}

export interface RunTime {
  /** Turn time, waits excluded; undefined for runs that predate it. */
  busy?: number
  /** Time waiting on the user; undefined when the brand never asks. */
  waiting?: number
  /** First event to last activity (or now, while live). */
  wall?: number
}

/** A conversation's busy, waiting and wall time at `now`. */
export function runTime(
  group: Pick<
    ConversationRunGroup,
    'status' | 'startedAt' | 'updatedAt' | 'busyMs' | 'busySince' | 'waitingMs' | 'waitingSince'
  >,
  now: number
): RunTime {
  // A turn left open by a session that died mid-turn stops counting.
  const live = isActiveRunStatus(group.status)
  return {
    busy: liveMs(group.busyMs, live ? group.busySince : undefined, now),
    waiting: liveMs(group.waitingMs, group.waitingSince, now),
    wall: durationMs(group.startedAt, runGroupEnd(group, now))
  }
}

export interface ToolSummary {
  calls: number
  errors: number
  /** Exact counts and the error rate. */
  detail: string
}

/** A conversation's tool calls for display, or undefined for runs that predate the count. */
export function toolSummary(
  group: Pick<ConversationRunGroup, 'toolCalls' | 'toolErrors'>
): ToolSummary | undefined {
  if (group.toolCalls == null) return undefined
  const calls = group.toolCalls
  const errors = group.toolErrors ?? 0
  const parts = [`${calls.toLocaleString('en-US')} ${calls === 1 ? 'tool call' : 'tool calls'}`]
  if (errors > 0) {
    const rate = calls > 0 ? ` (${Math.round((errors / calls) * 100)}% error rate)` : ''
    parts.push(`${errors.toLocaleString('en-US')} ${errors === 1 ? 'error' : 'errors'}${rate}`)
  }
  return { calls, errors, detail: parts.join(' · ') }
}

export interface ChurnSummary {
  /** Lines added and removed; undefined when only the handoff's file count is known. */
  added?: number
  removed?: number
  files: number
  /** Added plus removed lines, the sort key; 0 for a handoff-only count. */
  total: number
  /** Exact counts and where they came from. */
  detail: string
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}

/**
 * What a conversation changed (WS9-28): its worktree's diff, else the files the
 * agent's completion handoff listed. Undefined when neither is known, e.g. a
 * main-checkout run without a handoff.
 */
export function churnSummary(
  group: Pick<ConversationRunGroup, 'diffFiles' | 'linesAdded' | 'linesRemoved' | 'runs'>
): ChurnSummary | undefined {
  if (group.linesAdded != null) {
    const added = group.linesAdded
    const removed = group.linesRemoved ?? 0
    const files = group.diffFiles ?? 0
    return {
      added,
      removed,
      files,
      total: added + removed,
      detail: `${plural(added, 'line', 'lines')} added, ${removed.toLocaleString('en-US')} removed across ${plural(files, 'file', 'files')} since the worktree branched, uncommitted edits included`
    }
  }
  const files = Math.max(0, ...group.runs.map((r) => r.filesChanged))
  if (files === 0) return undefined
  return {
    files,
    total: 0,
    detail: `${plural(files, 'file', 'files')} changed, per the agent's handoff`
  }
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

/**
 * Whether a conversation matches the Agents panel search: a fuzzy hit on its
 * title, agent, a model or its branch. Fields are scored apart, so a query
 * can't match by stringing letters across two of them.
 */
export function runGroupMatches(query: string, group: ConversationRunGroup): boolean {
  const q = query.trim()
  if (!q) return true
  return [group.title, group.agentLabel, group.branch ?? '', ...group.models].some(
    (field) => fuzzyScore(q, field) > 0
  )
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
  /** Reported USD only; estimates are kept apart below. */
  costToday: number
  costThisWeek: number
  /** Estimated USD; undefined when nothing in the window was estimated. */
  estimatedToday?: number
  estimatedThisWeek?: number
  /** Input + output tokens today; undefined when no conversation today reported any. */
  tokensToday?: number
}

/**
 * Conversations and spend bucketed by the local day of their last activity.
 * A conversation's whole cost counts on that day. "This week" is the same
 * rolling seven days History's subheads cover (today, yesterday, this week).
 */
export function runTotals<
  G extends Pick<ConversationRunGroup, 'updatedAt' | 'costUsd'> & RunTokens
>(
  groups: readonly G[],
  now: number,
  costOf?: (group: G) => Pick<RunCost, 'reported' | 'estimated'>
): RunTotals {
  const totals: RunTotals = { conversationsToday: 0, costToday: 0, costThisWeek: 0 }
  const add = (sum: number | undefined, value: number | undefined): number | undefined =>
    value === undefined ? sum : (sum ?? 0) + value
  for (const group of groups) {
    const day = historyDayOf(group.updatedAt, now)
    if (day === 'older') continue
    // Without a cost split, the group's whole reported cost counts.
    const cost = costOf?.(group) ?? { reported: group.costUsd }
    totals.costThisWeek += cost.reported
    totals.estimatedThisWeek = add(totals.estimatedThisWeek, cost.estimated)
    if (day !== 'today') continue
    totals.conversationsToday++
    totals.costToday += cost.reported
    totals.estimatedToday = add(totals.estimatedToday, cost.estimated)
    const tokens = totalTokens(group)
    if (tokens !== undefined) totals.tokensToday = (totals.tokensToday ?? 0) + tokens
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
