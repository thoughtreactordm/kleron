/**
 * cascadeInteractionGuard.
 *
 * Decides, from a fresh read of the trajectory, whether an answer to a
 * WAITING step should still be sent, sent to a newer step, or dropped as
 * stale, before Kleron calls HandleCascadeUserInteraction (WS21-25).
 */

import type { CascadeStep } from './AntigravityCascadeClient'

/**
 * Step status indicating the Cascade agent is waiting for user interaction.
 * Owned here, and imported by AntigravityCascadeProtocol.ts, so the two modules don't import each other.
 */
export const STATUS_WAITING = 'CORTEX_STEP_STATUS_WAITING'

/** Result of checking a WAITING step against a fresh read of the trajectory. */
export type WaitingStepCheck =
  | { kind: 'current' }
  | { kind: 'moved'; stepIndex: number }
  | { kind: 'stale'; reason: string }

/**
 * Deterministic JSON with sorted object keys, so two interactions compare equal regardless of key order.
 * Treats undefined and null as equal by serializing both as 'null'.
 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const obj = value as Record<string, unknown>
  const entries = Object.keys(obj)
    .sort()
    .map((key) => JSON.stringify(key) + ':' + stableStringify(obj[key]))
  return '{' + entries.join(',') + '}'
}

const generationOf = (step: CascadeStep): unknown =>
  (step.metadata as Record<string, unknown> | undefined)?.stepGenerationVersion

/**
 * Checks a WAITING step before its answer is sent. `steps` is a fresh read
 * starting AT `stepIndex`, so `steps[0]` is the step that was asked about.
 * A step still waiting but asking something else (or regenerated) is stale:
 * the next poll asks the user afresh. Only once the step has stopped waiting
 * is a later WAITING step with the same request treated as its retry.
 */
export function checkWaitingStep(input: {
  steps: CascadeStep[]
  stepIndex: number
  original: CascadeStep
}): WaitingStepCheck {
  const { steps, stepIndex, original } = input
  const target = steps[0]
  if (!target) return { kind: 'stale', reason: 'step not found' }

  const asked = stableStringify(original.requestedInteraction)
  if (target.status === STATUS_WAITING) {
    if (stableStringify(target.requestedInteraction) !== asked) {
      return { kind: 'stale', reason: 'interaction changed' }
    }
    // [LIVE 2026-10-02, WS21-24 E6] not set on WAITING steps today; compared only when both carry it.
    const before = generationOf(original)
    const now = generationOf(target)
    if (before != null && now != null && before !== now) {
      return { kind: 'stale', reason: 'step regenerated' }
    }
    return { kind: 'current' }
  }

  const retry = steps.findIndex(
    (s, i) =>
      i > 0 && s.status === STATUS_WAITING && stableStringify(s.requestedInteraction) === asked
  )
  if (retry > 0) return { kind: 'moved', stepIndex: stepIndex + retry }
  return { kind: 'stale', reason: `step no longer waiting (${target.status ?? 'unknown'})` }
}

/** True when the server rejected an answer because the step is no longer registered. */
export function isInputNotRegisteredError(err: unknown): boolean {
  return /input not registered for step/i.test(err instanceof Error ? err.message : String(err))
}
