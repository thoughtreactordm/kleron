// familiar/filing.ts — the code side of filing a request under a directive
// (spec-familiar-sidekick SK7, §4.4): which directives a request may be
// auto-filed into, and the match rules that file it without asking Jev. The
// engine runs the order (`RunEngine.supervise`); Jev's question is in
// `directiveQuestions.ts`. Pure and Electron-free.

import type {
  ActionClass,
  BoardTrigger,
  Directive,
  DirectiveMatch,
  ProjectAccess,
  RequestSource,
  Run
} from '../../shared/familiar/types'
import { isSupervisorRun } from '../../shared/familiar/types'
import { DEFAULT_TIERS, stricter, tierFor } from '../../shared/familiar/tiers'
import { tighterTiers } from './store'

/** What the match rules read off a request. */
export interface FilingFacts {
  source: RequestSource
  labels?: string[]
  workstream?: string
  /** An event request's kind (`check-failed`). */
  event?: string
  /** A board event's trigger, for `match.board`. */
  board?: BoardTrigger
}

const norm = (s: string): string => s.trim().toLowerCase()

/**
 * Whether a directive's match rules take the request: each rule it sets must
 * hold (a shared label, its workstream, its source, its event kind, its board
 * trigger). One that sets none matches nothing, so the default never wins by rule.
 */
export function matchesRules(match: DirectiveMatch | undefined, facts: FilingFacts): boolean {
  const labels = match?.labels?.filter((l) => l.trim()) ?? []
  const workstreams = match?.workstreams?.filter((w) => w.trim()) ?? []
  const sources = match?.sources ?? []
  const events = match?.events?.filter((e) => e.trim()) ?? []
  const board = hasBoardRule(match)
  if (!labels.length && !workstreams.length && !sources.length && !events.length && !board) {
    return false
  }
  if (board && !boardMatches(match, facts.board)) return false
  if (labels.length) {
    const have = new Set((facts.labels ?? []).map(norm))
    if (!labels.some((l) => have.has(norm(l)))) return false
  }
  if (workstreams.length) {
    const ws = facts.workstream ? norm(facts.workstream) : ''
    if (!ws || !workstreams.some((w) => norm(w) === ws)) return false
  }
  if (sources.length && !sources.includes(facts.source)) return false
  if (events.length) {
    const kind = facts.event ? norm(facts.event) : ''
    if (!kind || !events.some((e) => norm(e) === kind)) return false
  }
  return true
}

/** Whether a directive sets a board trigger (`match.board`). */
export function hasBoardRule(match: DirectiveMatch | undefined): boolean {
  return !!(match?.board?.labels?.length || match?.board?.columns?.length)
}

/** Whether a board trigger is one a directive's `match.board` names: a label it gained, a column it entered. */
export function boardMatches(
  match: DirectiveMatch | undefined,
  trigger: BoardTrigger | undefined
): boolean {
  if (!trigger) return false
  const { label, column } = trigger
  return (
    (!!label && !!match?.board?.labels?.some((l) => norm(l) === norm(label))) ||
    (!!column && !!match?.board?.columns?.includes(column))
  )
}

/** The one candidate whose rules take the request; null on none or several (Jev decides then). */
export function ruleMatch(candidates: Directive[], facts: FilingFacts): Directive | null {
  const hits = candidates.filter((d) => matchesRules(d.match, facts))
  return hits.length === 1 ? hits[0] : null
}

/** Why the rule matched, in a line for the filing badge. */
export function ruleReason(match: DirectiveMatch | undefined, facts: FilingFacts): string {
  const parts: string[] = []
  const have = new Set((facts.labels ?? []).map(norm))
  const label = match?.labels?.find((l) => have.has(norm(l)))
  if (label) parts.push(`label ${label}`)
  if (match?.workstreams?.length && facts.workstream) parts.push(`workstream ${facts.workstream}`)
  if (match?.sources?.length) parts.push(`source ${facts.source}`)
  if (match?.events?.length && facts.event) parts.push(`event ${facts.event}`)
  if (facts.board?.label && boardMatches(match, facts.board)) {
    parts.push(`board label ${facts.board.label}`)
  }
  if (facts.board?.column && boardMatches(match, facts.board)) {
    parts.push(`board column ${facts.board.column}`)
  }
  return `Matched ${parts.join(', ')}`
}

const ACTION_CLASSES = Object.keys(DEFAULT_TIERS) as ActionClass[]

/**
 * Whether `directive`'s tiers are no broader than `base`'s under the same
 * access: no class it allows more freely. An untrusted request may only be
 * auto-filed into such a directive (§4.4).
 */
export function noBroaderThan(
  access: ProjectAccess,
  directive: Directive,
  base: Directive
): boolean {
  const mine = tighterTiers(access.tierOverrides, directive.tierOverrides)
  const theirs = tighterTiers(access.tierOverrides, base.tierOverrides)
  return ACTION_CLASSES.every((c) => !stricter(tierFor(c, theirs), tierFor(c, mine)))
}

/**
 * The live directives a request may be auto-filed into (by the supervisor, a
 * rule or Jev): every live one under the access, or for an untrusted request
 * only those no broader than the default. The default is always among them.
 */
export function filingCandidates(
  access: ProjectAccess,
  directives: Directive[],
  fallback: Directive,
  untrusted: boolean
): Directive[] {
  return directives.filter(
    (d) =>
      d.accessId === access.id &&
      (d.id === fallback.id ||
        (d.status === 'live' && (!untrusted || noBroaderThan(access, d, fallback))))
  )
}

/**
 * A request can be re-filed until a run it started has begun: its own
 * supervisor turns don't count, since a re-file moves the turns still queued
 * and every later one.
 */
export function requestRefilable(runs: Run[]): boolean {
  return !runs.some((r) => !isSupervisorRun(r) && r.startedAt != null)
}
