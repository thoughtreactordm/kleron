/**
 * Decide what to do when a turn stops making progress.
 *
 * Two regimes:
 *
 * - **pending**: something in flight is asserting liveness (a running tool, a
 *   generation under way). A long wait there is slow work, not a dead loop, so
 *   it is never nudged; only the pending budget applies.
 * - **idle**: nothing pending and nothing changed. Short budget, then up to
 *   `maxNudges` nudges, then give up.
 *
 * A pure decision over observed facts, so callers can test it without a live
 * stall. Budgets arrive as arguments, never from the environment.
 *
 * Written for Antigravity's Cascade loop (removed in WS40-6), whose turns could
 * go silent mid-task; `AcpChatSession` now uses it for its turn timeout.
 */

export interface StallObservation {
  now: number
  /** Units of progress this observation consumed. */
  consumed: number
  /**
   * Work left at the cursor after this observation. The remainder rather than
   * a raw count, so consuming N items and then seeing nothing new does not
   * read as a change.
   */
  remaining: number
  /** What is in flight, if anything. A changed fingerprint counts as progress. */
  pendingStep: { status: string; fingerprint: string } | null
}

export interface StallState {
  lastProgressAt: number
  lastRemaining: number
  lastPendingFingerprint: string | null
  nudgesSent: number
}

export interface StallBudgets {
  idleStallMs: number
  /** How long one in-flight item may sit unchanged before the turn is abandoned. */
  pendingStepStallMs: number
  maxNudges: number
}

export type StallPlan =
  | {
      action: 'poll'
      reason: 'progress' | 'idle-within-budget' | 'pending-within-budget'
      state: StallState
    }
  | {
      action: 'nudge'
      reason: 'idle-no-pending-step'
      idleMs: number
      state: StallState
    }
  | {
      action: 'give-up'
      reason: 'idle-after-nudge' | 'pending-step-frozen'
      idleMs: number
      state: StallState
    }

export function initialStallState(now: number): StallState {
  return { lastProgressAt: now, lastRemaining: 0, lastPendingFingerprint: null, nudgesSent: 0 }
}

export function planStallResponse(
  obs: StallObservation,
  state: StallState,
  budgets: StallBudgets
): StallPlan {
  const { now, consumed, remaining, pendingStep } = obs
  const pendingFingerprint = pendingStep?.fingerprint ?? null

  const progressed =
    consumed > 0 ||
    remaining !== state.lastRemaining ||
    (pendingFingerprint !== null && pendingFingerprint !== state.lastPendingFingerprint)

  if (progressed) {
    return {
      action: 'poll',
      reason: 'progress',
      state: {
        lastProgressAt: now,
        lastRemaining: remaining,
        lastPendingFingerprint: pendingFingerprint,
        nudgesSent: state.nudgesSent
      }
    }
  }

  const idleMs = now - state.lastProgressAt

  // Something in flight is asserting liveness. Wait it out, never nudge it.
  if (pendingStep !== null) {
    return idleMs >= budgets.pendingStepStallMs
      ? { action: 'give-up', reason: 'pending-step-frozen', idleMs, state }
      : { action: 'poll', reason: 'pending-within-budget', state }
  }

  if (idleMs < budgets.idleStallMs) {
    return { action: 'poll', reason: 'idle-within-budget', state }
  }

  if (state.nudgesSent < budgets.maxNudges) {
    return {
      action: 'nudge',
      reason: 'idle-no-pending-step',
      idleMs,
      // Reset the clock at nudge time so a slow echo still gets a full budget.
      // `nudgesSent` is per turn and progress never clears it.
      state: { ...state, lastProgressAt: now, nudgesSent: state.nudgesSent + 1 }
    }
  }

  return { action: 'give-up', reason: 'idle-after-nudge', idleMs, state }
}
