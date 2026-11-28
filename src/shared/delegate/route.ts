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
