// ---------------------------------------------------------------------------
// Delegator router shapes (WS23-7). The router picks a delegate model for a
// `kleron_delegate` call that omitted `model`: profile the task (Jev, or the
// heuristic fallback), map class × complexity → tier, clamp, then pick the
// first qualifying model in that tier of the user's ladder. See the
// jev-decision-model-integration wiki doc, § Layer 2.
//
// Shared (not main-only) so the settings UI can render the tier ladder and the
// read-only policy table without an IPC round-trip.
// ---------------------------------------------------------------------------

import type { AgentBrand } from '../adapters/types'
import type { CatalogModelPricing } from '../httpAgentic'

/** Cheapest first. Order matters: tier math indexes into this array. */
export const TIERS = ['local', 'cheap', 'standard', 'strong'] as const
export type Tier = (typeof TIERS)[number]

export const TASK_CLASSES = [
  'read-digest',
  'search',
  'codegen',
  'review',
  'writing',
  'reasoning'
] as const
export type TaskClass = (typeof TASK_CLASSES)[number]

export type Complexity = 1 | 2 | 3 | 4 | 5

export type RouteNeed = 'write' | 'vision' | 'long-context'

/** Optional orchestrator hints on `kleron_delegate` (ignored when `model` is explicit). */
export interface RouteHints {
  minTier?: Tier
  /** May lift the peer cap. */
  maxTier?: Tier
  /** Hard constraints. */
  needs?: RouteNeed[]
  /** Skips the taskClass question. */
  taskClass?: TaskClass
}

export interface RouteProfile {
  taskClass: TaskClass
  complexity: Complexity
  needsWrite: boolean
  needsVision: boolean
  needsLongCtx: boolean
  /** 0–1. Below the threshold the policy tier is bumped +1. */
  confidence: number
}

export interface RouteDecision {
  /** Delegate id (`<brand>:<model>`). */
  model: string
  /** Tier the model was selected from. */
  tier: Tier
  /** Policy tier before bump / clamp / prefer-local / capability walk. */
  baseTier: Tier
  source: 'jev' | 'heuristic' | 'short-circuit'
  profile?: RouteProfile
  /** Human-readable trail, e.g. 'confidence 0.42 < 0.6 → +1 tier'. */
  reasons: string[]
  /** Ordered fallback ids (higher tiers, within the clamp) for escalation. */
  escalationPath: string[]
  decision?: { transport: string; durationMs: number; costUsd?: number }
}

/** One run of a routed delegate job: the first attempt, then any escalation. */
export interface RouteHop {
  model: string
  tier: Tier
  /** Set when this run failed. */
  error?: string
}

/**
 * The route carried on a routed job's `BackgroundTask` (the WS23-10 badge).
 * `model`/`tier` are the model running now: after an escalation they are the
 * hop's, not the original pick. Absent for explicit-id and default-delegate jobs.
 */
export interface DelegateRouteInfo {
  tier: Tier
  model: string
  source: RouteDecision['source']
  confidence?: number
  hops: RouteHop[]
  /** The badge popover's "why" — fixed at the original pick, never rewritten by a hop. */
  profile?: RouteProfile
  reasons?: string[]
  /** Decision transport that produced the profile (absent for heuristic/short-circuit). */
  transport?: string
}

/** A structural problem with one ladder entry (see `validateLadder`). */
export interface LadderIssue {
  tier: Tier
  id: string
  message: string
  /** Short form of `message` for the route trail, when the id names an excluded brand. */
  note?: string
}

/** The ladder editor's view: per-id status plus structural issues. */
export interface LadderStatus {
  entries: LadderEntryStatus[]
  issues: LadderIssue[]
}

/**
 * Whether one ladder id can run right now, and what it can do — the settings
 * ladder editor's row badges. Capability fields undefined = unknown.
 */
export interface LadderEntryStatus {
  id: string
  runnable: boolean
  /** Why it can't run (no key, not installed, CLI missing, …). */
  reason?: string
  tools?: boolean
  vision?: boolean
  contextLength?: number
  pricing?: CatalogModelPricing
}

/** Ordered delegate ids per tier. `local` may only hold `ollama:*`. */
export type TierLadder = Record<Tier, string[]>

/**
 * Default class × complexity → tier table (code-owned; the settings UI shows it
 * read-only). Index = complexity − 1.
 */
export const ROUTING_POLICY: Readonly<Record<TaskClass, readonly Tier[]>> = Object.freeze({
  'read-digest': Object.freeze(['local', 'local', 'cheap', 'cheap', 'standard'] as const),
  search: Object.freeze(['local', 'local', 'cheap', 'cheap', 'standard'] as const),
  writing: Object.freeze(['cheap', 'cheap', 'cheap', 'standard', 'standard'] as const),
  review: Object.freeze(['cheap', 'cheap', 'standard', 'standard', 'strong'] as const),
  codegen: Object.freeze(['cheap', 'cheap', 'standard', 'standard', 'strong'] as const),
  reasoning: Object.freeze(['standard', 'standard', 'standard', 'strong', 'strong'] as const)
})

/**
 * The lowest tier a class may route to, whatever the policy, prefer-local or a
 * minTier hint say (only a lower maxTier beats it). `search` explores the repo
 * with tools, and small local models return confident but low-recall results
 * there — a partial answer that never trips failure escalation. `read-digest`
 * stays local-friendly: its content is preloaded, not searched for.
 */
export const CLASS_FLOOR: Readonly<Partial<Record<TaskClass, Tier>>> = Object.freeze({
  search: 'cheap'
})

export const DEFAULT_ROUTER_CONFIDENCE_THRESHOLD = 0.6

// ── Tier arithmetic ──────────────────────────────────────────────────────────

export function policyTier(taskClass: TaskClass, complexity: Complexity): Tier {
  return ROUTING_POLICY[taskClass][complexity - 1]
}

export function tierIndex(tier: Tier): number {
  return TIERS.indexOf(tier)
}

/** One tier up, saturating at `strong`. */
export function tierUp(tier: Tier): Tier {
  return TIERS[Math.min(tierIndex(tier) + 1, TIERS.length - 1)]
}

/** One tier down, saturating at `local`. */
export function tierDown(tier: Tier): Tier {
  return TIERS[Math.max(tierIndex(tier) - 1, 0)]
}

export function lowerTier(a: Tier, b: Tier): Tier {
  return tierIndex(a) <= tierIndex(b) ? a : b
}

export function higherTier(a: Tier, b: Tier): Tier {
  return tierIndex(a) >= tierIndex(b) ? a : b
}

export function clampTier(tier: Tier, floor: Tier, ceiling: Tier): Tier {
  return lowerTier(higherTier(tier, floor), ceiling)
}

/** Tiers from `from` to `to` inclusive, cheapest first (empty when from > to). */
export function tierRange(from: Tier, to: Tier): Tier[] {
  return TIERS.slice(tierIndex(from), tierIndex(to) + 1)
}

// ── The route decision (RS10) ────────────────────────────────────────────────
//
// Steps 2, 4, 6 and 7 of the router (roster, short-circuit, policy, select),
// pure and synchronous. Main's `routeDelegate` runs them around its async
// profiling; Settings → Routing's "Try a route" runs them on a profile it
// builds from its inputs. Both get the environment (ladder problems,
// runnability, capabilities) passed in, so the preview can't drift from the router.

/** Catalog-derived capabilities; any field undefined = unknown. */
export interface ModelCapabilities {
  tools?: boolean
  vision?: boolean
  contextLength?: number
}

/** The flags a model must satisfy. */
export interface RouteRequirements {
  write: boolean
  vision: boolean
  longCtx: boolean
  tokenEstimate: number
}

export interface RouteCandidate {
  id: string
  tier: Tier
}

/** What one step of the decision did, for Try a route's step list. */
export type RouteStepKind =
  | 'skip'
  | 'ceiling'
  | 'floor'
  | 'policy'
  | 'bump'
  | 'clamp'
  | 'local'
  | 'climb'
  | 'pick'
  | 'none'

/** A step as the settings page shows it: a sentence, then the tier (badge) or model it lands on. */
export interface RouteStep {
  kind: RouteStepKind
  label: string
  tier?: Tier
  model?: string
}

/**
 * Where the decision records itself. `reasons` is the terse trail agents, logs
 * and the route badge read; `steps`, when given, gets the same steps phrased
 * for the settings page.
 */
export interface RouteTrail {
  reasons: string[]
  steps?: RouteStep[]
}

function note(trail: RouteTrail, reason: string, step?: RouteStep): void {
  trail.reasons.push(reason)
  if (step) trail.steps?.push(step)
}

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

/**
 * Whether a model meets the flags. Write needs tool calling, but only an
 * explicit `tools: false` disqualifies, because gateway tool flags are
 * unreliable. Vision must be advertised. Long context needs a KNOWN
 * `contextLength` ≥ the estimate: unknown never qualifies.
 */
export function qualifies(caps: ModelCapabilities | undefined, req: RouteRequirements): boolean {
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

function describeFlags(req: RouteRequirements): string {
  const flags = [
    req.write && 'write',
    req.vision && 'vision',
    req.longCtx && `long-context ≥${req.tokenEstimate} tokens`
  ].filter(Boolean)
  return flags.length ? flags.join(', ') : 'no capability flags'
}

/** The same flags, as the settings page says them; empty when there are none. */
function flagsPhrase(req: RouteRequirements): string {
  const flags = [
    req.write && 'tools',
    req.vision && 'vision',
    req.longCtx && `a ${req.tokenEstimate}-token context`
  ].filter(Boolean)
  return flags.length ? ` with ${flags.join(' and ')}` : ''
}

/**
 * Runnable, structurally valid ladder entries, in ladder order. `issues` is
 * `validateLadder`'s output (main computes it; the settings page has it from
 * the ladder status).
 */
export function routeCandidates(
  ladder: TierLadder,
  issues: readonly LadderIssue[],
  isRunnable: (id: string) => boolean,
  trail: RouteTrail
): RouteCandidate[] {
  const invalid = new Map(issues.map((i) => [`${i.tier}\0${i.id}`, i]))
  const seen = new Set<string>()
  const out: RouteCandidate[] = []
  const skipped: string[] = []
  const skip = (id: string, tier: Tier, why: string): void => {
    skipped.push(`${id} (${why})`)
    trail.steps?.push({ kind: 'skip', label: `Skipped ${id}: ${why}`, tier })
  }
  for (const tier of TIERS) {
    for (const id of ladder[tier] ?? []) {
      const issue = invalid.get(`${tier}\0${id}`)
      if (issue || seen.has(id)) {
        skip(id, tier, issue?.note ?? `invalid in ${tier}`)
        continue
      }
      seen.add(id)
      if (!isRunnable(id)) {
        skip(id, tier, 'not runnable')
        continue
      }
      out.push({ id, tier })
    }
  }
  if (skipped.length) trail.reasons.push(`skipped ladder entries: ${skipped.join(', ')}`)
  return out
}

/** Everything the decision reads besides the task profile. */
export interface RouteState {
  /** `routeCandidates` output. */
  candidates: RouteCandidate[]
  capabilities: (id: string) => ModelCapabilities | undefined
  hints?: RouteHints
  /** The profile's delegate floor (`RoutingProfile.minTier`); absent is `local`. */
  minTier?: Tier
  /** Set when the profile's peer cap applies: the calling agent and its resolved tier. */
  peer?: { orchestrator?: string; tier: Tier }
  /** Session/daily delegate budget spent → clamp to ≤ cheap. The value is the reason. */
  overBudget?: string
  confidenceThreshold: number
  preferLocal: boolean
  /** Measured flags (size → long context, images → vision, `needs` hints). */
  hard: RouteRequirements
}

export interface RouteBounds {
  floor: Tier
  ceiling: Tier
}

/** The tier bounds from hints, peer cap and budget, independent of the profile. */
function routeBounds(state: RouteState, trail: RouteTrail): RouteBounds {
  const hints = state.hints ?? {}
  // The profile's floor (SK8) holds whatever the hint, the peer cap or the budget say.
  const profileFloor: Tier = state.minTier ?? 'local'
  let floor: Tier = higherTier(hints.minTier ?? 'local', profileFloor)
  let ceiling: Tier = 'strong'
  if (hints.maxTier) {
    ceiling = hints.maxTier
    note(trail, `maxTier hint → ceiling ${ceiling}`, {
      kind: 'ceiling',
      label: 'A maxTier hint caps it at',
      tier: ceiling
    })
  } else if (state.peer) {
    ceiling = tierDown(state.peer.tier)
    const orch = state.peer.orchestrator ?? '(unknown)'
    note(trail, `peer cap: orchestrator ${orch} is ${state.peer.tier} → ceiling ${ceiling}`, {
      kind: 'ceiling',
      label: `Peer cap: ${orch} is ${state.peer.tier}, so it caps at`,
      tier: ceiling
    })
  }
  if (tierIndex(floor) > tierIndex(ceiling)) {
    note(trail, `minTier ${floor} lifts the ceiling from ${ceiling}`, {
      kind: 'ceiling',
      label: 'The floor lifts the cap to',
      tier: floor
    })
    ceiling = floor
  }
  if (state.overBudget) {
    if (tierIndex(ceiling) > tierIndex('cheap')) {
      ceiling = 'cheap'
      floor = higherTier(lowerTier(floor, ceiling), profileFloor)
    }
    note(trail, `over budget: ${state.overBudget} → ceiling ${ceiling}`, {
      kind: 'ceiling',
      label: 'Over the delegate budget, so it caps at',
      tier: ceiling
    })
  }
  if (profileFloor !== 'local') note(trail, `profile floor ${profileFloor}`)
  if (hints.minTier || profileFloor !== 'local') {
    note(trail, `floor ${floor}`, {
      kind: 'floor',
      label: hints.minTier ? 'A minTier hint keeps it at or above' : 'Profile floor: never below',
      tier: floor
    })
  }
  return { floor, ceiling }
}

/**
 * Bounds, then the short-circuit on the hard constraints alone: when exactly
 * one candidate satisfies them it is the pick and no profile is needed. Throws
 * `RouteError` when none does.
 */
export function planRoute(
  state: RouteState,
  trail: RouteTrail
): { bounds: RouteBounds } | { decision: RouteDecision } {
  const bounds = routeBounds(state, trail)
  const { floor, ceiling } = bounds
  const viable = state.candidates.filter(
    (c) =>
      tierIndex(c.tier) >= tierIndex(floor) &&
      tierIndex(c.tier) <= tierIndex(ceiling) &&
      qualifies(state.capabilities(c.id), state.hard)
  )
  if (viable.length === 0) {
    note(
      trail,
      `no runnable ladder model in ${floor}–${ceiling} with ${describeFlags(state.hard)}`,
      {
        kind: 'none',
        label: `No runnable model from ${floor} to ${ceiling}${flagsPhrase(state.hard)}`
      }
    )
    throw new RouteError('No delegate model satisfies the routing constraints.', trail.reasons)
  }
  if (viable.length > 1) return { bounds }
  const only = viable[0]
  note(trail, `only ${only.id} satisfies the hard constraints → short-circuit`, {
    kind: 'pick',
    label: 'The only model that can run here, so no profiling',
    model: only.id,
    tier: only.tier
  })
  return {
    decision: {
      model: only.id,
      tier: only.tier,
      baseTier: only.tier,
      source: 'short-circuit',
      reasons: trail.reasons,
      escalationPath: []
    }
  }
}

/** A selected route, before main stamps where its profile came from. */
export type RouteSelection = Omit<RouteDecision, 'source' | 'decision'> & { profile: RouteProfile }

/**
 * Class floor, policy tier, confidence bump, clamp, prefer-local, then the
 * first qualifying model walking up to the ceiling. `profile` already carries
 * the measured facts. Throws `RouteError` when the walk finds nothing.
 */
export function selectRoute(
  state: RouteState,
  bounds: RouteBounds,
  profile: RouteProfile,
  trail: RouteTrail
): RouteSelection {
  const { ceiling } = bounds
  let floor = bounds.floor
  const req: RouteRequirements = {
    write: profile.needsWrite,
    vision: profile.needsVision,
    longCtx: profile.needsLongCtx,
    tokenEstimate: state.hard.tokenEstimate
  }
  const fits = (c: RouteCandidate): boolean => qualifies(state.capabilities(c.id), req)

  // Class floor: lifts the clamp (and so disables prefer-local), but only when
  // a qualifying model sits at or above it — never strands the task.
  const classFloor = CLASS_FLOOR[profile.taskClass]
  if (
    classFloor &&
    tierIndex(classFloor) > tierIndex(floor) &&
    state.candidates.some(
      (c) =>
        tierIndex(c.tier) >= tierIndex(classFloor) &&
        tierIndex(c.tier) <= tierIndex(ceiling) &&
        fits(c)
    )
  ) {
    floor = classFloor
    note(trail, `${profile.taskClass} floor → ${floor}`, {
      kind: 'floor',
      label: `${profile.taskClass} never routes below`,
      tier: floor
    })
  }

  const baseTier = policyTier(profile.taskClass, profile.complexity)
  note(trail, `policy ${profile.taskClass} × ${profile.complexity} → ${baseTier}`, {
    kind: 'policy',
    label: `Policy: ${profile.taskClass} at complexity ${profile.complexity} starts at`,
    tier: baseTier
  })
  let tier = baseTier
  const threshold = state.confidenceThreshold
  if (profile.confidence < threshold) {
    tier = tierUp(tier)
    note(trail, `confidence ${profile.confidence.toFixed(2)} < ${threshold} → +1 tier (${tier})`, {
      kind: 'bump',
      label: `Profiler below the ${threshold.toFixed(2)} confidence threshold, up one tier to`,
      tier
    })
  }
  const clamped = clampTier(tier, floor, ceiling)
  if (clamped !== tier) {
    note(trail, `clamped ${tier} → ${clamped} (${floor}–${ceiling})`, {
      kind: 'clamp',
      label: `Held within ${floor}–${ceiling}, so it moves to`,
      tier: clamped
    })
    tier = clamped
  }

  const qualifyingIn = (t: Tier): RouteCandidate[] =>
    state.candidates.filter((c) => c.tier === t && fits(c))

  if (
    state.preferLocal &&
    tier !== 'local' &&
    tierIndex(tier) <= tierIndex('cheap') &&
    floor === 'local' &&
    qualifyingIn('local').length > 0
  ) {
    tier = 'local'
    note(trail, 'prefer-local: a local model qualifies → local', {
      kind: 'local',
      label: 'Prefer local: a local model can take it',
      tier
    })
  }

  const walk = tierRange(tier, higherTier(tier, ceiling))
  for (const [i, t] of walk.entries()) {
    const found = qualifyingIn(t)
    if (found.length === 0) {
      note(trail, `no ${t} model with ${describeFlags(req)}`, {
        kind: 'climb',
        label: `Nothing runnable${flagsPhrase(req)} in`,
        tier: t
      })
      continue
    }
    const escalationPath = walk.slice(i + 1).flatMap((up) => qualifyingIn(up).map((c) => c.id))
    note(trail, `selected ${found[0].id} (${t})`, {
      kind: 'pick',
      label: 'Picked the first usable model in',
      model: found[0].id,
      tier: t
    })
    return {
      model: found[0].id,
      tier: t,
      baseTier,
      profile,
      reasons: trail.reasons,
      escalationPath
    }
  }
  throw new RouteError('No delegate model satisfies the routing constraints.', trail.reasons)
}

/**
 * The whole decision for a known profile (Try a route): `planRoute`, then
 * `selectRoute` unless the hard constraints short-circuit. Throws `RouteError`.
 */
export function decideRoute(
  state: RouteState,
  profile: RouteProfile,
  trail: RouteTrail = { reasons: [] }
): Omit<RouteDecision, 'source' | 'decision' | 'profile'> & { shortCircuit: boolean } {
  const plan = planRoute(state, trail)
  if ('decision' in plan) {
    const { model, tier, baseTier, escalationPath } = plan.decision
    return { model, tier, baseTier, reasons: trail.reasons, escalationPath, shortCircuit: true }
  }
  const { model, tier, baseTier, escalationPath } = selectRoute(state, plan.bounds, profile, trail)
  return { model, tier, baseTier, reasons: trail.reasons, escalationPath, shortCircuit: false }
}

// ── Routing profiles ─────────────────────────────────────────────────────────

/**
 * A named tier ladder plus the router knobs that tune it. One profile is the
 * default (`agents.delegator.router.activeProfile`); a `kleron_delegate` call
 * may name another with `profile`.
 */
export interface RoutingProfile {
  name: string
  /** When an agent should pick this profile. Shown to agents when there is more than one. */
  description: string
  ladder: TierLadder
  /** Profile confidence below this bumps the policy tier +1. */
  confidenceThreshold: number
  /** Route a local/cheap task to a qualifying local model first. */
  preferLocal: boolean
  /** Keep auto-routing at least one tier below the calling agent. */
  peerCap: boolean
  /** Rerun a failed or timed-out routed job once on the next model up the ladder. */
  escalateOnFailure: boolean
  /** Let a Familiar run route to the local tier (WS31-27); off, its runs skip local models. */
  familiarLocal: boolean
  /**
   * The delegate floor (spec-familiar-sidekick SK8): calls routed through this
   * profile never go below this tier, and never fall back to a default
   * delegate below it. `local` is no floor.
   */
  minTier: Tier
}

/** Stored profiles keyed by a stable id (renames keep the id). */
export type RoutingProfiles = Record<string, RoutingProfile>

export const DEFAULT_ROUTING_PROFILE_ID = 'default'

export function emptyLadder(): TierLadder {
  return { local: [], cheap: [], standard: [], strong: [] }
}

export function newRoutingProfile(name: string): RoutingProfile {
  return {
    name,
    description: '',
    ladder: emptyLadder(),
    confidenceThreshold: DEFAULT_ROUTER_CONFIDENCE_THRESHOLD,
    preferLocal: true,
    peerCap: true,
    escalateOnFailure: true,
    familiarLocal: false,
    minTier: 'local'
  }
}

export function defaultRoutingProfiles(): RoutingProfiles {
  return { [DEFAULT_ROUTING_PROFILE_ID]: newRoutingProfile('Default') }
}

/** A stored (possibly hand-edited) profile with every field present and typed. */
export function normalizeRoutingProfile(raw: unknown, fallbackName: string): RoutingProfile {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<
    Record<keyof RoutingProfile, unknown>
  >
  const ladder = (p.ladder && typeof p.ladder === 'object' ? p.ladder : {}) as Partial<
    Record<Tier, unknown>
  >
  const base = newRoutingProfile(fallbackName)
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  return {
    name: typeof p.name === 'string' && p.name.trim() ? p.name : fallbackName,
    description: typeof p.description === 'string' ? p.description : '',
    ladder: Object.fromEntries(
      TIERS.map((t) => {
        const ids = ladder[t]
        return [t, Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []]
      })
    ) as TierLadder,
    confidenceThreshold:
      typeof p.confidenceThreshold === 'number'
        ? Math.min(1, Math.max(0, p.confidenceThreshold))
        : base.confidenceThreshold,
    preferLocal: bool(p.preferLocal, base.preferLocal),
    peerCap: bool(p.peerCap, base.peerCap),
    escalateOnFailure: bool(p.escalateOnFailure, base.escalateOnFailure),
    familiarLocal: bool(p.familiarLocal, base.familiarLocal),
    minTier: TIERS.includes(p.minTier as Tier) ? (p.minTier as Tier) : base.minTier
  }
}

/** Whether `tier` is below `floor` (a profile's `minTier`). */
export function belowFloor(tier: Tier, floor: Tier): boolean {
  return TIERS.indexOf(tier) < TIERS.indexOf(floor)
}

/** The ladder tier `id` sits on, the lowest when it is on several; undefined when it is on none. */
export function ladderTierOf(ladder: TierLadder, id: string): Tier | undefined {
  return TIERS.find((t) => ladder[t]?.includes(id))
}

/** Every stored profile, normalized, in stored order. Never empty. */
export function listRoutingProfiles(raw: unknown): Array<{ id: string; profile: RoutingProfile }> {
  const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : []
  const list = entries.map(([id, p]) => ({ id, profile: normalizeRoutingProfile(p, id) }))
  return list.length
    ? list
    : [{ id: DEFAULT_ROUTING_PROFILE_ID, profile: newRoutingProfile('Default') }]
}

/** Thrown when a call names a routing profile that doesn't exist. */
export class RoutingProfileError extends Error {}

/**
 * The profile a call routes through: `requested` (an id or a name, any case)
 * when given, else the active profile, else the first stored one. Throws
 * `RoutingProfileError` for a requested profile that doesn't exist.
 */
export function selectRoutingProfile(
  raw: unknown,
  activeId: string,
  requested?: string
): { id: string; profile: RoutingProfile } {
  const list = listRoutingProfiles(raw)
  const want = requested?.trim()
  if (want) {
    const lower = want.toLowerCase()
    const hit =
      list.find((e) => e.id === want) ??
      list.find((e) => e.id.toLowerCase() === lower || e.profile.name.toLowerCase() === lower)
    if (!hit) {
      throw new RoutingProfileError(
        `Unknown routing profile "${want}". Available: ${list.map((e) => e.profile.name).join(', ')}.`
      )
    }
    return hit
  }
  return list.find((e) => e.id === activeId) ?? list[0]
}

/**
 * Chat agent brand → delegate id prefix, for the brands that can also run as
 * a delegate (Codex chats are brand `openai`, its delegates `codex:`).
 */
export const DELEGATE_BRAND_OF_AGENT: Partial<Record<AgentBrand, string>> = {
  ollama: 'ollama',
  openrouter: 'openrouter',
  'vercel-gateway': 'vercel-gateway',
  claude: 'claude',
  openai: 'codex',
  cursor: 'cursor'
  // No `antigravity`: a Gemini delegate runs on an API key session
  // (`runAgyDelegate`), never as the Antigravity chat agent, whose sign-in may
  // be a Google subscription. Mapping it would let Familiar run a Gemini route
  // as that agent, and fill the ladder picker with the chat's model list.
}

/** What an agent's routing steer says about one profile. */
export interface RoutingProfileSummary {
  name: string
  description: string
  isDefault: boolean
}

export function routingProfileSummaries(raw: unknown, activeId: string): RoutingProfileSummary[] {
  const list = listRoutingProfiles(raw)
  const defaultId = (list.find((e) => e.id === activeId) ?? list[0]).id
  return list.map(({ id, profile }) => ({
    name: profile.name,
    description: profile.description,
    isDefault: id === defaultId
  }))
}
