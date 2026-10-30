// familiar/runAgent.ts — which agent and effort a Familiar run uses (spec-familiar
// D9, §5.6, WS31-26). Precedence: the upkeep job's override, then the card's
// preferred agent (goal runs only), then the directive's (or its access's), then Claude on
// its CLI default model. A resume run keeps what the run it resumes used. Only
// brands in FAMILIAR_VERIFIED_BRANDS run. "Route through the profile" hands the
// pick to the router at admission (WS31-27, `runRoute.ts`). Electron-free.

import type { AgentBrand } from '../../shared/adapters/types'
import {
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_ROUTED_AGENT_ID,
  FAMILIAR_VERIFIED_BRANDS,
  type FamiliarEffort,
  type RunScope,
  type AgentChoice,
  type Run
} from '../../shared/familiar/types'
import type { KanbanCard } from '../../shared/kanban'
import { knownLocalAgent } from '../services/executors/LocalAgentExecutor'
import { scopeAgent } from './store'

/** The agent a run was admitted on. */
export interface RunAgent {
  /** `<brand>:<model>`, or the bare brand for its CLI default. */
  id: string
  brand: AgentBrand
  effort?: FamiliarEffort
  /** Why the card's choice was passed over, for the run's notes. */
  note?: string
}

/** Every effort a Familiar run may ask for; which a brand takes is `effortFits`. */
export const FAMILIAR_EFFORTS: ReadonlySet<string> = new Set<FamiliarEffort>([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
])

/** `max` and `ultracode` are Claude-only, as in the chat's effort picker. */
const CLAUDE_ONLY_EFFORTS: ReadonlySet<string> = new Set(['max', 'ultracode'])

function effortFits(effort: string, brand: AgentBrand): boolean {
  return FAMILIAR_EFFORTS.has(effort) && (brand === 'claude' || !CLAUDE_ONLY_EFFORTS.has(effort))
}

type Checked = { ok: true; agent: RunAgent } | { ok: false; reason: string }

/**
 * Check one agent choice: an id Kleron knows, a verified brand, and an effort
 * that brand takes. The agent comes back with its id normalised to
 * `<brand>:<model>`, so a card's catalog id (`claude-opus-5.5`) records as the
 * CLI model it ran.
 */
export function checkAgent(
  choice: { id: string; effort?: string },
  verified: readonly AgentBrand[] = FAMILIAR_VERIFIED_BRANDS
): Checked {
  const resolved = knownLocalAgent(choice.id)
  if (!resolved) return { ok: false, reason: `"${choice.id}" isn't an agent Kleron knows` }
  if (!verified.includes(resolved.brand)) {
    return {
      ok: false,
      reason: `${resolved.brand} hasn't passed a live Familiar run yet, so Familiar can't run on it`
    }
  }
  const effort = choice.effort
  if (effort && !effortFits(effort, resolved.brand)) {
    return { ok: false, reason: `${resolved.brand} doesn't take "${effort}" effort` }
  }
  return {
    ok: true,
    agent: {
      id: resolved.model ? `${resolved.brand}:${resolved.model}` : resolved.brand,
      brand: resolved.brand,
      ...(effort && { effort: effort as FamiliarEffort })
    }
  }
}

export interface RunAgentInput {
  run: Pick<Run, 'trigger' | 'goalRef' | 'job' | 'recovery'>
  work: RunScope
  /** The run's card, for a goal run; null when it has none or it's gone. */
  card: Pick<KanbanCard, 'agent' | 'effort'> | null
  verified?: readonly AgentBrand[]
}

/**
 * A run whose agent is "Route through the profile" (WS31-27): admission asks
 * the router, and runs `fallback` when it finds nothing the run can use.
 */
export interface RouteChoice {
  effort?: FamiliarEffort
  /** The directive's (or its access's) fixed agent, or the Claude default. */
  fallback: AgentChoice
  /** Why the card's choice was passed over, for the run's notes. */
  note?: string
}

export type PickedAgent =
  | { ok: true; agent: RunAgent }
  | { ok: true; route: RouteChoice }
  | { ok: false; reason: string }

const isRouted = (agent: AgentChoice | null | undefined): boolean =>
  agent?.id === FAMILIAR_ROUTED_AGENT_ID

/**
 * The run's agent, a route to ask for, or why it can't start. A job, directive
 * or recorded agent that fails the check refuses the run; a card's that fails
 * falls back to the directive's, with a note. A card that names its own agent
 * beats a routed directive; one that only sets effort puts it on the routed model.
 */
export function resolveRunAgent(input: RunAgentInput): PickedAgent {
  const { run, work, card, verified } = input
  const agent = scopeAgent(work)
  const refuse = (what: string, r: Checked): Checked =>
    r.ok ? r : { ok: false, reason: `${what}: ${r.reason}` }

  const recorded = run.trigger === 'resume' ? run.recovery?.agentId : undefined
  if (recorded) {
    return refuse(
      'The run it resumes',
      checkAgent({ id: recorded, effort: run.recovery?.effort }, verified)
    )
  }

  const routed = isRouted(agent)
  const fixed: AgentChoice = routed || !agent ? { id: FAMILIAR_DEFAULT_AGENT_ID } : agent

  const job = run.job && work.directive.schedule?.jobs.find((j) => j.id === run.job!.jobId)
  if (job?.kind === 'upkeep' && job.agent) {
    if (isRouted(job.agent)) {
      return {
        ok: true,
        route: { ...(job.agent.effort && { effort: job.agent.effort }), fallback: fixed }
      }
    }
    return refuse('This upkeep job’s agent', checkAgent(job.agent, verified))
  }

  const cardAgent = !run.job ? card?.agent || undefined : undefined
  const cardEffort =
    !run.job && card?.effort && card.effort !== 'none' ? (card.effort as FamiliarEffort) : undefined
  const scopeEffort = agent?.effort
  if (routed && !cardAgent) {
    const effort = cardEffort ?? scopeEffort
    return { ok: true, route: { ...(effort && { effort }), fallback: fixed } }
  }
  // A card's effort rides with its agent; with no agent of its own, it goes on the directive's.
  const fromCard =
    cardAgent || cardEffort
      ? checkAgent({ id: cardAgent || fixed.id, effort: cardEffort }, verified)
      : null
  if (fromCard?.ok) return fromCard
  const note = fromCard ? `Passed over the card's choice (${fromCard.reason})` : undefined
  if (routed) {
    return {
      ok: true,
      route: {
        ...(scopeEffort && { effort: scopeEffort }),
        fallback: fixed,
        ...(note && { note })
      }
    }
  }
  const base = refuse('The directive’s agent', checkAgent(fixed, verified))
  if (!note || !base.ok) return base
  return { ok: true, agent: { ...base.agent, note } }
}
