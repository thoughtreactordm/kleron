// familiar/runAgent.ts — which agent and effort a Familiar run uses (spec-familiar
// D9, §5.6, WS31-26). Precedence: the upkeep job's override, then the card's
// preferred agent (goal runs only), then the mandate's default, then Claude on
// its CLI default model. A resume run keeps what the run it resumes used. Only
// brands in FAMILIAR_VERIFIED_BRANDS run. Electron-free.

import type { AgentBrand } from '../../shared/adapters/types'
import {
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_VERIFIED_BRANDS,
  type FamiliarEffort,
  type Mandate,
  type MandateAgent,
  type Run
} from '../../shared/familiar/types'
import type { KanbanCard } from '../../shared/kanban'
import { knownLocalAgent } from '../services/executors/LocalAgentExecutor'

/** The agent a run was admitted on. */
export interface RunAgent {
  /** `<brand>:<model>`, or the bare brand for its CLI default. */
  id: string
  brand: AgentBrand
  effort?: FamiliarEffort
  /** Why the card's choice was passed over, for the run's notes. */
  note?: string
}

const EFFORTS: ReadonlySet<string> = new Set<FamiliarEffort>([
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
  return EFFORTS.has(effort) && (brand === 'claude' || !CLAUDE_ONLY_EFFORTS.has(effort))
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
  mandate: Pick<Mandate, 'agent' | 'schedule'>
  /** The run's card, for a goal run; null when it has none or it's gone. */
  card: Pick<KanbanCard, 'agent' | 'effort'> | null
  verified?: readonly AgentBrand[]
}

/**
 * The run's agent, or why it can't start. A job, mandate or recorded agent
 * that fails the check refuses the run; a card's that fails falls back to the
 * mandate's, with a note.
 */
export function resolveRunAgent(
  input: RunAgentInput
): { ok: true; agent: RunAgent } | { ok: false; reason: string } {
  const { run, mandate, card, verified } = input
  const refuse = (what: string, r: Checked): Checked =>
    r.ok ? r : { ok: false, reason: `${what}: ${r.reason}` }

  const recorded = run.trigger === 'resume' ? run.recovery?.agentId : undefined
  if (recorded) {
    return refuse(
      'The run it resumes',
      checkAgent({ id: recorded, effort: run.recovery?.effort }, verified)
    )
  }

  const job = run.job && mandate.schedule?.jobs.find((j) => j.id === run.job!.jobId)
  if (job?.agent) return refuse('This upkeep job’s agent', checkAgent(job.agent, verified))

  const fallback: MandateAgent = mandate.agent ?? { id: FAMILIAR_DEFAULT_AGENT_ID }
  const cardEffort = card?.effort && card.effort !== 'none' ? card.effort : undefined
  // A card's effort rides with its agent; with no agent of its own, it goes on the mandate's.
  const fromCard =
    !run.job && card && (card.agent || cardEffort)
      ? checkAgent({ id: card.agent || fallback.id, effort: cardEffort }, verified)
      : null
  if (fromCard?.ok) return fromCard
  const base = refuse('The mandate’s agent', checkAgent(fallback, verified))
  if (!fromCard || !base.ok) return base
  return {
    ok: true,
    agent: { ...base.agent, note: `Passed over the card's choice (${fromCard.reason})` }
  }
}
