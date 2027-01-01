// Shared steering shapes across processes; resolution itself lives in
// `src/main/services/delegate/steering/policy.ts`.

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

/** What a plan warns about. A warning never refuses the job. */
export type SteeringWarning =
  | 'semantic-over-file-cap'
  | 'digest-over-preload-budget'
  | 'review-over-preload-budget'
  | 'sweep-over-file-cap'
  | 'large-file-needs-anchors'
  | 'round-cost-high'
  | 'mount-not-preloaded'
  | 'rework-budget-spent'
  | 'shell-not-allowed-globally'

/** One post-write gate outcome in the await payload. */
export interface SteeringGate {
  name: string
  passed: boolean
  /** One-line outcome: failure count, first failure, or why the gate did not run. */
  summary: string
  /** The checkout it ran in. */
  dir?: string
  /** Not a pass, but not this job's fault either as far as Kleron can tell. */
  unclear?: true
}

/** Where a job's post-write checks stand, as its card and the agent see it. */
export interface DelegateChecks {
  state: 'waiting' | 'running' | 'passed' | 'failed' | 'unclear'
  gates?: SteeringGate[]
}

/** One verdict for a job from its gates: a failure outranks an unclear gate. */
export function checksState(gates: readonly SteeringGate[]): 'passed' | 'failed' | 'unclear' {
  if (gates.some((g) => !g.passed && !g.unclear)) return 'failed'
  return gates.length > 0 && gates.every((g) => g.passed) ? 'passed' : 'unclear'
}

/** A file a rework's error output points into, as its preload sends it. */
export interface ReworkFile {
  path: string
  /** The lines the errors name. */
  lines: number[]
  totalLines: number
  /** The parts sent, first and last line included. Absent when the whole file is. */
  ranges?: [number, number][]
  bytes: number
}

/**
 * Resolved steering decision for one call: hard-enforced tool surface, runtime defaults below
 * caller `runtime`, prompt clauses, and advisory warnings. `inferred` is true when `jobKind` was omitted.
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
  /** The test-writing rules to add to the prompt, for a job that writes a new test. */
  microSpec?: 'kleron-tests'
  /** Rework jobs: files the error output names, preloaded without the caller listing them. */
  reworkFiles?: ReworkFile[]
  /** Warn mode only: what enforcing would have added to this job. None of it was applied. */
  recommended?: SteeringDefaults
}

/** The part of a plan that comes from the job's kind and not from what the caller asked for. */
export type SteeringDefaults = Pick<
  SteeringPlan,
  'toolless' | 'runtime' | 'clauses' | 'microSpec' | 'reworkFiles'
>
