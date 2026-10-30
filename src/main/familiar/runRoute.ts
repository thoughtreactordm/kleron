// familiar/runRoute.ts — a routed run's model (spec-familiar D9, WS31-27). With
// the agent set to "Route through the profile", admission asks the directive's
// routing profile for the run's model, as a `kleron_delegate` job does: the
// same router, with hints that say what kind of run it is. Only a model on a
// verified brand that can run agentically is taken; with none, the run falls
// back to the directive's fixed agent, or the Claude default, and says why.
// Electron-free: the router itself is a RunEngine dep.

import type { AgentBrand } from '../../shared/adapters/types'
import {
  DELEGATE_BRAND_OF_AGENT,
  TIERS,
  type RouteDecision,
  type RouteHints,
  type Tier
} from '../../shared/delegate/route'
import {
  FAMILIAR_VERIFIED_BRANDS,
  type FamiliarEffort,
  type Run,
  type RunRoute
} from '../../shared/familiar/types'
import type { KanbanCard } from '../../shared/kanban'
import type { ModelCapabilities } from '../services/delegate/router/types'
import { checkAgent, type RouteChoice, type RunAgent } from './runAgent'

/** A run reads a repo and holds a long turn: a model with a known smaller window can't. */
export const FAMILIAR_MIN_CONTEXT_TOKENS = 64_000

/** Goal runs write code (WS31-27). */
export const GOAL_ROUTE_HINTS: Readonly<RouteHints> = Object.freeze({
  taskClass: 'codegen',
  minTier: 'standard'
})

/** An upkeep template that declares no hints of its own: report-only review. */
export const UPKEEP_ROUTE_HINTS: Readonly<RouteHints> = Object.freeze({ taskClass: 'review' })

/**
 * A chain's land run is mechanical: two requests and two commands with a
 * prepared body (spec-familiar-chains CH9). No floor, so the cheapest tier
 * that writes and calls tools takes it.
 */
export const LAND_ROUTE_HINTS: Readonly<RouteHints> = Object.freeze({ taskClass: 'writing' })

/** Card priorities that lift a goal run to the strong tier. */
const STRONG_PRIORITIES: ReadonlySet<string> = new Set(['high', 'urgent'])

/** A card label `tier:<tier>` asks for at least that tier. */
const TIER_LABEL = /^tier:(local|cheap|standard|strong)$/i

/** A chain step's floor from its card's effort (spec-familiar-chains §4.5, CH9). */
export const CHAIN_EFFORT_TIERS: Readonly<Record<FamiliarEffort, Tier>> = Object.freeze({
  low: 'standard',
  medium: 'standard',
  high: 'strong',
  xhigh: 'strong',
  max: 'strong',
  ultracode: 'strong'
})

const tierIndex = (t: Tier): number => TIERS.indexOf(t)
const higher = (a: Tier | undefined, b: Tier): Tier => (a && tierIndex(a) >= tierIndex(b) ? a : b)

/**
 * The router hints for a run: the template's (upkeep) or the goal default,
 * then the card's priority and `tier:` labels, and for a chain step its
 * effort, which may raise the floor but never lower it below the run kind's.
 */
export function runRouteHints(input: {
  run: Pick<Run, 'job'> & { recovery?: Run['recovery'] }
  card: Pick<KanbanCard, 'priority' | 'labels' | 'effort'> | null
  /** The upkeep template's own hints. */
  template?: RouteHints
}): RouteHints {
  const { run, card } = input
  if (run.job) return { ...(input.template ?? UPKEEP_ROUTE_HINTS) }
  if (run.recovery?.land) return { ...LAND_ROUTE_HINTS }
  const hints: RouteHints = { ...GOAL_ROUTE_HINTS }
  if (!card) return hints
  let floor = hints.minTier!
  if (STRONG_PRIORITIES.has(card.priority)) floor = higher(floor, 'strong')
  if (run.recovery?.chain && card.effort && card.effort !== 'none') {
    floor = higher(floor, CHAIN_EFFORT_TIERS[card.effort])
  }
  for (const label of card.labels ?? []) {
    const m = TIER_LABEL.exec(label.trim())
    if (m) floor = higher(floor, m[1].toLowerCase() as Tier)
  }
  return { ...hints, minTier: floor }
}

/** The Familiar agent id for a delegate id: `codex:gpt-5.6` runs as `openai:gpt-5.6`. */
export function agentIdOfDelegate(id: string): string | null {
  const colon = id.indexOf(':')
  if (colon <= 0) return null
  const prefix = id.slice(0, colon)
  const brand = (Object.keys(DELEGATE_BRAND_OF_AGENT) as AgentBrand[]).find(
    (b) => DELEGATE_BRAND_OF_AGENT[b] === prefix
  )
  return brand ? `${brand}${id.slice(colon)}` : null
}

/**
 * Why a ladder model can't run a Familiar run, or null when it can: its brand
 * is verified, it calls tools, and its context, when known, is big enough.
 * Unknown tool support passes, since gateway flags are unreliable.
 */
export function refuseRouteCandidate(
  id: string,
  caps: ModelCapabilities | undefined,
  verified: readonly AgentBrand[] = FAMILIAR_VERIFIED_BRANDS
): string | null {
  const agentId = agentIdOfDelegate(id)
  if (!agentId) return `${id} has no Familiar agent`
  const checked = checkAgent({ id: agentId }, verified)
  if (!checked.ok) return checked.reason
  if (caps?.tools === false) return `${id} can't call tools`
  if (caps?.contextLength !== undefined && caps.contextLength < FAMILIAR_MIN_CONTEXT_TOKENS) {
    return `${id}'s ${caps.contextLength}-token context is too small for a run`
  }
  return null
}

/** What admission asks the router (`RunEngineDeps.route`). */
export interface FamiliarRouteRequest {
  /** The directive's routing profile id; null is the default profile. */
  profile: string | null
  /** What the run is about, for the router's task profile. */
  prompt: string
  hints: RouteHints
  /** Why a ladder model can't run this run (`refuseRouteCandidate`), or null. */
  refuse(id: string, caps: ModelCapabilities | undefined): string | null
}

export type FamiliarRouteResult =
  | {
      ok: true
      /** The profile's name. */
      profile: string
      decision: RouteDecision
      /** Next models up for one escalation; empty when the profile doesn't escalate. */
      escalation: { model: string; tier: Tier }[]
    }
  | { ok: false; profile: string | null; reasons: string[] }

/** A routed run's agent and the route record it keeps, or why it can't start. */
export type RoutedAgent =
  | { ok: true; agent: RunAgent; route: RunRoute; notes: string[] }
  | { ok: false; reason: string }

/** Check one routed id, dropping an effort its brand doesn't take (with a note). */
function routedCheck(
  id: string,
  effort: FamiliarEffort | undefined,
  verified: readonly AgentBrand[]
): { ok: true; agent: RunAgent; note?: string } | { ok: false; reason: string } {
  const agentId = agentIdOfDelegate(id)
  if (!agentId) return { ok: false, reason: `${id} has no Familiar agent` }
  const bare = checkAgent({ id: agentId }, verified)
  if (!bare.ok || !effort) return bare
  const withEffort = checkAgent({ id: agentId, effort }, verified)
  if (withEffort.ok) return withEffort
  return { ...bare, note: `Ran ${id} at its default effort (${withEffort.reason})` }
}

/**
 * Turn the router's answer into the run's agent. The pick is checked again
 * here, so a router that ignored the filter still can't run an unverified
 * brand; anything unusable falls back to `choice.fallback`.
 */
export function routedRunAgent(
  result: FamiliarRouteResult | null,
  choice: RouteChoice,
  verified: readonly AgentBrand[] = FAMILIAR_VERIFIED_BRANDS
): RoutedAgent {
  const notes = choice.note ? [choice.note] : []
  let why: string
  if (result?.ok) {
    const { decision } = result
    const picked = routedCheck(decision.model, choice.effort, verified)
    if (picked.ok) {
      return {
        ok: true,
        agent: picked.agent,
        notes: picked.note ? [...notes, picked.note] : notes,
        route: {
          profile: result.profile,
          model: decision.model,
          tier: decision.tier,
          ...(decision.profile && { confidence: decision.profile.confidence }),
          source: decision.source,
          reasons: decision.reasons,
          escalationPath: result.escalation
        }
      }
    }
    why = `the router picked ${decision.model}, which ${picked.reason}`
  } else {
    why = result ? result.reasons.at(-1) || 'no ladder model fits' : 'routing is unavailable'
  }
  const fallback = checkAgent(
    { ...choice.fallback, ...(choice.effort && { effort: choice.effort }) },
    verified
  )
  const base = fallback.ok ? fallback : checkAgent(choice.fallback, verified)
  if (!base.ok) return { ok: false, reason: `The fallback agent: ${base.reason}` }
  const fellBack = why.replace(/\.$/, '')
  return {
    ok: true,
    agent: base.agent,
    notes: [...notes, `Routing fell back to ${base.agent.id}: ${fellBack}`],
    route: {
      profile: (result && result.profile) || 'default',
      reasons: result && !result.ok ? result.reasons : [],
      fellBack
    }
  }
}

/** The next model up a routed run may rerun on once, or null. */
export function nextRouteModel(
  route: RunRoute | undefined,
  effort: FamiliarEffort | undefined,
  verified: readonly AgentBrand[] = FAMILIAR_VERIFIED_BRANDS
): { agent: RunAgent; model: string; tier: Tier; rest: { model: string; tier: Tier }[] } | null {
  if (!route?.model || route.escalatedFrom || route.fellBack) return null
  const path = route.escalationPath ?? []
  for (const [i, hop] of path.entries()) {
    const checked = routedCheck(hop.model, effort, verified)
    if (checked.ok)
      return { agent: checked.agent, model: hop.model, tier: hop.tier, rest: path.slice(i + 1) }
  }
  return null
}
