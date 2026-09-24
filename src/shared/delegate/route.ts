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
  cursor: 'cursor',
  antigravity: 'antigravity'
}
