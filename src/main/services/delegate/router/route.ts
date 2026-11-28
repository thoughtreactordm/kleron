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
// Pure and electron-free: every environmental input comes through RouteDeps.
// Wiring into `kleron_delegate`, escalation and logging are WS23-8.

import {
  CLASS_FLOOR,
  TIERS,
  type RouteDecision,
  type RouteProfile,
  type Tier
} from '../../../../shared/delegate/route'
import { DecisionError, DecisionUnavailableError } from '../../decision/types'
import { deriveFacts, type DeterministicFacts } from './deterministicFacts'
import { heuristicProfile } from './heuristicProfile'
import { validateLadder } from './ladder'
import { resolveOrchestratorTier } from './orchestratorTier'
import { buildState, profileFromAnswers, profileQuestionsFor } from './profileQuestions'
import {
  clampTier,
  higherTier,
  lowerTier,
  policyTier,
  tierDown,
  tierIndex,
  tierRange,
  tierUp
} from './routingPolicy'
import type { ModelCapabilities, RouteDeps, RouteInput } from './types'

/** No ladder model can take the task within the clamp. `reasons` says why. */
export class RouteError extends Error {
  constructor(
    message: string,
    readonly reasons: string[]
  ) {
    super(message)
    this.name = 'RouteError'
  }
}

interface Candidate {
  id: string
  tier: Tier
}

/** The flags a model must satisfy. */
interface Requirements {
  write: boolean
  vision: boolean
  longCtx: boolean
  tokenEstimate: number
}

/**
 * Whether a model meets the flags. Write needs tool calling, but only an
 * explicit `tools: false` disqualifies, because gateway tool flags are
 * unreliable. Vision must be advertised. Long context needs a KNOWN
 * `contextLength` ≥ the estimate: unknown never qualifies.
 */
export function qualifies(caps: ModelCapabilities | undefined, req: Requirements): boolean {
  if (req.write && caps?.tools === false) return false
  if (req.vision && caps?.vision !== true) return false
  if (
    req.longCtx &&
    !(caps?.contextLength !== undefined && caps.contextLength >= req.tokenEstimate)
  ) {
    return false
  }
  return true
}

function describeFlags(req: Requirements): string {
  const flags = [
    req.write && 'write',
    req.vision && 'vision',
    req.longCtx && `long-context ≥${req.tokenEstimate} tokens`
  ].filter(Boolean)
  return flags.length ? flags.join(', ') : 'no capability flags'
}

/** Runnable, structurally valid ladder entries, in ladder order. */
function roster(input: RouteInput, deps: RouteDeps, reasons: string[]): Candidate[] {
  const invalid = new Map(validateLadder(input.config.ladder).map((i) => [`${i.tier}\0${i.id}`, i]))
  const seen = new Set<string>()
  const out: Candidate[] = []
  const skipped: string[] = []
  for (const tier of TIERS) {
    for (const id of input.config.ladder[tier] ?? []) {
      const issue = invalid.get(`${tier}\0${id}`)
      if (issue || seen.has(id)) {
        skipped.push(`${id} (${issue?.note ?? `invalid in ${tier}`})`)
        continue
      }
      seen.add(id)
      if (!deps.isRunnable(id)) {
        skipped.push(`${id} (not runnable)`)
        continue
      }
      out.push({ id, tier })
    }
  }
  if (skipped.length) reasons.push(`skipped ladder entries: ${skipped.join(', ')}`)
  return out
}

/** The tier bounds from hints, peer cap and budget, independent of the profile. */
function tierBounds(input: RouteInput, reasons: string[]): { floor: Tier; ceiling: Tier } {
  const hints = input.hints ?? {}
  // The profile's floor (SK8) holds whatever the hint, the peer cap or the budget say.
  const profileFloor: Tier = input.config.minTier ?? 'local'
  let floor: Tier = higherTier(hints.minTier ?? 'local', profileFloor)
  let ceiling: Tier = 'strong'
  if (hints.maxTier) {
    ceiling = hints.maxTier
    reasons.push(`maxTier hint → ceiling ${ceiling}`)
  } else if (input.config.peerCap) {
    const orch = resolveOrchestratorTier(input.orchestrator, input.config.ladder)
    ceiling = tierDown(orch)
    reasons.push(
      `peer cap: orchestrator ${input.orchestrator ?? '(unknown)'} is ${orch} → ceiling ${ceiling}`
    )
  }
  if (tierIndex(floor) > tierIndex(ceiling)) {
    reasons.push(`minTier ${floor} lifts the ceiling from ${ceiling}`)
    ceiling = floor
  }
  if (input.overBudget) {
    if (tierIndex(ceiling) > tierIndex('cheap')) {
      ceiling = 'cheap'
      floor = higherTier(lowerTier(floor, ceiling), profileFloor)
    }
    reasons.push(`over budget: ${input.overBudget} → ceiling ${ceiling}`)
  }
  if (profileFloor !== 'local') reasons.push(`profile floor ${profileFloor}`)
  if (hints.minTier || profileFloor !== 'local') reasons.push(`floor ${floor}`)
  return { floor, ceiling }
}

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
  const hints = input.hints ?? {}

  // 2. Eligible roster.
  const candidates = roster(input, deps, reasons)

  // 3. Deterministic facts.
  const facts = deriveFacts(input.prompt, input.preload, hints)
  const hard: Requirements = {
    write: facts.forceWrite,
    vision: facts.needsVision,
    longCtx: facts.needsLongCtx,
    tokenEstimate: facts.tokenEstimate
  }
  const bounds = tierBounds(input, reasons)
  const { ceiling } = bounds
  let floor = bounds.floor

  // 4. Short-circuit on the hard constraints alone.
  const inBounds = (c: Candidate): boolean =>
    tierIndex(c.tier) >= tierIndex(floor) && tierIndex(c.tier) <= tierIndex(ceiling)
  const viable = candidates.filter((c) => inBounds(c) && qualifies(deps.capabilities(c.id), hard))
  if (viable.length === 0) {
    reasons.push(`no runnable ladder model in ${floor}–${ceiling} with ${describeFlags(hard)}`)
    throw new RouteError('No delegate model satisfies the routing constraints.', reasons)
  }
  if (viable.length === 1) {
    const only = viable[0]
    reasons.push(`only ${only.id} satisfies the hard constraints → short-circuit`)
    return {
      model: only.id,
      tier: only.tier,
      baseTier: only.tier,
      source: 'short-circuit',
      reasons,
      escalationPath: []
    }
  }

  // 5. Profile, then let measured facts and hints override it.
  const profiled = await profileTask(input, deps, reasons)
  const profile = mergeFacts(profiled.profile, facts, reasons)

  const req: Requirements = {
    write: profile.needsWrite,
    vision: profile.needsVision,
    longCtx: profile.needsLongCtx,
    tokenEstimate: facts.tokenEstimate
  }

  // Class floor: lifts the clamp (and so disables prefer-local), but only when
  // a qualifying model sits at or above it — never strands the task.
  const classFloor = CLASS_FLOOR[profile.taskClass]
  if (
    classFloor &&
    tierIndex(classFloor) > tierIndex(floor) &&
    candidates.some(
      (c) =>
        tierIndex(c.tier) >= tierIndex(classFloor) &&
        tierIndex(c.tier) <= tierIndex(ceiling) &&
        qualifies(deps.capabilities(c.id), req)
    )
  ) {
    floor = classFloor
    reasons.push(`${profile.taskClass} floor → ${floor}`)
  }

  // 6. Policy tier → confidence bump → clamp → prefer-local.
  const baseTier = policyTier(profile.taskClass, profile.complexity)
  reasons.push(`policy ${profile.taskClass} × ${profile.complexity} → ${baseTier}`)
  let tier = baseTier
  const threshold = input.config.confidenceThreshold
  if (profile.confidence < threshold) {
    tier = tierUp(tier)
    reasons.push(`confidence ${profile.confidence.toFixed(2)} < ${threshold} → +1 tier (${tier})`)
  }
  const clamped = clampTier(tier, floor, ceiling)
  if (clamped !== tier) {
    reasons.push(`clamped ${tier} → ${clamped} (${floor}–${ceiling})`)
    tier = clamped
  }

  const qualifyingIn = (t: Tier): Candidate[] =>
    candidates.filter((c) => c.tier === t && qualifies(deps.capabilities(c.id), req))

  if (
    input.config.preferLocal &&
    tier !== 'local' &&
    tierIndex(tier) <= tierIndex('cheap') &&
    floor === 'local' &&
    qualifyingIn('local').length > 0
  ) {
    tier = 'local'
    reasons.push('prefer-local: a local model qualifies → local')
  }

  // 7. Select: first qualifying model, walking up to the ceiling.
  const walk = tierRange(tier, higherTier(tier, ceiling))
  for (const [i, t] of walk.entries()) {
    const found = qualifyingIn(t)
    if (found.length === 0) {
      reasons.push(`no ${t} model with ${describeFlags(req)}`)
      continue
    }
    const escalationPath = walk.slice(i + 1).flatMap((up) => qualifyingIn(up).map((c) => c.id))
    reasons.push(`selected ${found[0].id} (${t})`)
    return {
      model: found[0].id,
      tier: t,
      baseTier,
      source: profiled.source,
      profile,
      reasons,
      escalationPath,
      ...(profiled.decision && { decision: profiled.decision })
    }
  }
  throw new RouteError('No delegate model satisfies the routing constraints.', reasons)
}
