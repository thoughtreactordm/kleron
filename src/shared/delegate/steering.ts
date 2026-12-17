// Steering types shared across processes (design: [[delegator-steering-engine]]).
// The resolution itself is main-only and pure (`services/delegate/steering/policy.ts`);
// these shapes ride the delegate tool surface and the job record.

import type { OllamaRuntimeOverride } from '../ollamaRuntime'

/** The kind of delegate job — the one intent the steering model supplies. */
export const DELEGATE_JOB_KINDS = [
  'digest',
  'patch',
  'sweep',
  'greenfield',
  'rework',
  'review'
] as const
export type DelegateJobKind = (typeof DELEGATE_JOB_KINDS)[number]

/** Advisory cap/consistency warnings a plan carries. Caps never hard-reject (warn-mode). */
export type SteeringWarning =
  | 'semantic-over-file-cap'
  | 'digest-over-preload-budget'
  | 'review-over-preload-budget'
  | 'sweep-over-file-cap'
  | 'large-file-needs-anchors'
  | 'round-cost-high'
  | 'mount-not-preloaded'
  | 'shell-not-allowed-globally'

/** One post-write gate outcome in the await payload (A5: gates define done). */
export interface SteeringGate {
  name: string
  passed: boolean
  /** One-line outcome: failure count, first failure, or why the gate did not run. */
  summary: string
}

/**
 * What `resolveSteering` decided for one call: the tool surface (the only hard
 * enforcement), runtime defaults under the caller's `runtime`, system-prompt
 * clauses, and advisory warnings. `inferred` is true when the caller omitted
 * `jobKind` and the kind came from the deterministic inference table.
 */
export interface SteeringPlan {
  jobKind: DelegateJobKind
  inferred: boolean
  toolless: boolean
  disallowBash: boolean
  writable: boolean
  /** Ollama defaults only (caller `runtime` wins per field); absent off-Ollama. */
  runtime?: OllamaRuntimeOverride
  /** Appended to the delegate's system prompt (≤ ~120 tokens per kind). */
  clauses: string[]
  warnings: SteeringWarning[]
  /** Set for greenfield test targets; the micro-spec text lands with prompt shaping. */
  microSpec?: 'kleron-tests'
}
