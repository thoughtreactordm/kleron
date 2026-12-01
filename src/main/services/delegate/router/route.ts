// route.ts — `routeDelegate`: pick a delegate model for a task (WS23-7).
// Pipeline steps 2–7 of the jev-decision-model-integration spec, § Layer 2:
//
//   2. roster    ladder ids that are runnable now (eligibility injected)
//   3. facts     measured flags (size → long ctx, images → vision, hints.needs)
//   4. short-circuit  ≤1 candidate satisfies the hard constraints → no Jev call
//   5. profile   DecisionService, else the heuristic; facts + hints override it
//   6. policy    class × complexity → tier, +1 on low confidence, clamp,
//                budget clamp, prefer-local
//   7. select    first qualifying model from the tier up to the ceiling
//
// Steps 2, 4, 6 and 7 are the pure decision in `shared/delegate/route.ts`
// (`routeCandidates`, `planRoute`, `selectRoute`), shared with Settings →
// Routing's Try a route. This module adds what only main has: the facts,
// the profiling call and the orchestrator's tier.
// Electron-free: every environmental input comes through RouteDeps.

import {
  RouteError,
  planRoute,
  qualifies,
  routeCandidates,
  selectRoute,
  type RouteDecision,
  type RouteProfile,
  type RouteState
} from '../../../../shared/delegate/route'
import { DecisionError, DecisionUnavailableError } from '../../decision/types'
import { deriveFacts, type DeterministicFacts } from './deterministicFacts'
import { heuristicProfile } from './heuristicProfile'
import { validateLadder } from './ladder'
import { resolveOrchestratorTier } from './orchestratorTier'
import { buildState, profileFromAnswers, profileQuestionsFor } from './profileQuestions'
import type { RouteDeps, RouteInput } from './types'

export { RouteError, qualifies }

async function profileTask(
  input: RouteInput,
  deps: RouteDeps,
  reasons: string[]
): Promise<{
  profile: RouteProfile
  source: 'jev' | 'heuristic'
  decision?: RouteDecision['decision']
}> {
  const hints = input.hints ?? {}
  const fallback = (why: string): { profile: RouteProfile; source: 'heuristic' } => {
    reasons.push(`${why} → heuristic profile`)
    return {
      profile: heuristicProfile(
        input.prompt,
        input.preload,
        hints,
        input.config.confidenceThreshold
      ),
      source: 'heuristic'
    }
  }
  try {
    const result = await deps.decisions.decide({
      state: buildState(input.prompt, input.preload, hints),
      questions: profileQuestionsFor(hints),
      signal: input.signal
    })
    const profile = profileFromAnswers(result.answers, hints)
    if (!profile) return fallback('decision answers incomplete')
    return {
      profile,
      source: 'jev',
      decision: {
        transport: result.transport,
        durationMs: result.durationMs,
        ...(result.costUsd !== undefined && { costUsd: result.costUsd })
      }
    }
  } catch (err) {
    if (input.signal?.aborted) throw err
    if (err instanceof DecisionUnavailableError) return fallback('decision unavailable')
    if (err instanceof DecisionError) return fallback(`decision error (${err.code})`)
    throw err
  }
}

/** Facts and hints override the profile's flags; contradictions are logged. */
function mergeFacts(
  profile: RouteProfile,
  facts: DeterministicFacts,
  reasons: string[]
): RouteProfile {
  const merged = { ...profile }
  if (facts.forceWrite && !merged.needsWrite) {
    merged.needsWrite = true
    reasons.push('needs write (hint)')
  }
  if (merged.needsVision !== facts.needsVision) {
    reasons.push(
      facts.needsVision
        ? `vision forced on (${facts.imageCount} image(s) / hint)`
        : 'vision answer overridden: no images attached'
    )
    merged.needsVision = facts.needsVision
  }
  if (merged.needsLongCtx !== facts.needsLongCtx) {
    reasons.push(
      `long-context answer overridden: ~${facts.tokenEstimate} tokens → ${facts.needsLongCtx ? 'needed' : 'not needed'}`
    )
    merged.needsLongCtx = facts.needsLongCtx
  }
  return merged
}

export async function routeDelegate(input: RouteInput, deps: RouteDeps): Promise<RouteDecision> {
  const reasons: string[] = input.config.profile ? [`profile ${input.config.profile}`] : []
  const { config } = input
  const hints = input.hints ?? {}

  // 2. Eligible roster.
  const trail = { reasons }
  const candidates = routeCandidates(
    config.ladder,
    validateLadder(config.ladder),
    deps.isRunnable,
    trail
  )

  // 3. Deterministic facts.
  const facts = deriveFacts(input.prompt, input.preload, hints)
  const state: RouteState = {
    candidates,
    capabilities: deps.capabilities,
    hints,
    minTier: config.minTier,
    ...(config.peerCap && {
      peer: {
        orchestrator: input.orchestrator,
        tier: resolveOrchestratorTier(input.orchestrator, config.ladder)
      }
    }),
    overBudget: input.overBudget,
    confidenceThreshold: config.confidenceThreshold,
    preferLocal: config.preferLocal,
    hard: {
      write: facts.forceWrite,
      vision: facts.needsVision,
      longCtx: facts.needsLongCtx,
      tokenEstimate: facts.tokenEstimate
    }
  }

  // 4. Short-circuit on the hard constraints alone.
  const plan = planRoute(state, trail)
  if ('decision' in plan) return plan.decision

  // 5. Profile, then let measured facts and hints override it.
  const profiled = await profileTask(input, deps, reasons)
  const profile = mergeFacts(profiled.profile, facts, reasons)

  // 6–7. Policy, clamp, prefer-local, select.
  return {
    ...selectRoute(state, plan.bounds, profile, trail),
    source: profiled.source,
    ...(profiled.decision && { decision: profiled.decision })
  }
}
