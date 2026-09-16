/**
 * Decide what to do when a Cascade turn stops producing steps.
 *
 * Antigravity's agent loop can die mid-turn. Live trace 2026-09-14: a turn
 * started 22:05:39, emitted steps continuously through 22:07:44, then went
 * silent until the user re-prompted at 22:21:49 -- and that re-prompt (sent
 * from the Nimbalyst UI, so `SendUserCascadeMessage` is a proven wake-up on an
 * idle cascade) produced the next step in 0s. Every step in the dead window,
 * including the last, had status DONE; the last was an unremarkable 3.6 KB
 * `view_file` result. Nothing about the step list says "dead" rather than
 * "thinking", which is why the poll loop used to wait out its whole budget.
 *
 * The distinction this module draws is between two regimes:
 *
 * - **pending** -- the poll sees a non-terminal step at the cursor. The server
 *   is asserting liveness, so a long wait here is a slow step (a big
 *   generation, a long `run_command`), not a dead loop. Never nudged; only the
 *   long pending budget applies. This is the false-positive guard, and it is
 *   the reason the consumed-step count alone is the wrong progress signal --
 *   the poll loop breaks on a non-terminal step without consuming it, so an
 *   in-flight step and a dead loop both read as zero consumed.
 * - **idle** -- nothing pending and nothing changed. This is the observed
 *   failure. Short budget, then one nudge, then give up.
 *
 * The 90s idle budget comes from measuring ~640 intra-turn step gaps across 14
 * on-disk trajectories: the longest gap inside a live turn was 22s, and the
 * stalled turn's own worst healthy gap was 9s. 90s is ~4x the observed maximum
 * -- the margin `claudeCode/streamStallWatchdog.ts` records its 120s window as
 * having lacked (#802).
 *
 * The obvious objection is that a long model synthesis would sit in the idle
 * regime and get nudged mid-thought. It does not: the server creates the
 * PLANNER_RESPONSE step when generation *starts*, not when it finishes, so a
 * generation is visible as a pending step throughout. Two independent
 * confirmations -- a probe poll taken during generation read
 * `CORTEX_STEP_STATUS_GENERATING` (step3-results.md, probe cancel1), and a
 * step's own metadata carries `createdAt` 2.5s ahead of its
 * `finishedGeneratingAt`. The 22:05 trace agrees from the other direction: no
 * GENERATING step was ever created after the last tool result, which is what
 * makes it a dead loop rather than a slow one.
 *
 * Deliberately a pure decision over observed facts, in the shape of
 * `pgliteInitRecovery.js`: the live path exists only against a closed-source
 * `language_server.exe`, so the decision is extracted where a replay of the
 * 22:05 trace can test it. Budgets arrive as arguments, never from the
 * environment -- this package must run under Capacitor as well as Electron.
 *
 * Assumptions not verifiable without a live stall, in rough order of risk:
 * 1. The server accepts a nudge ~90s in. The evidence is one re-prompt 14
 *    minutes in, without a prior cancel. A rejected nudge therefore routes to
 *    give-up rather than being retried.
 * 2. A nudge cannot interrupt live work. Mitigated structurally: the pending
 *    regime is never nudged.
 * 3. `maxGeneratorInvocations` may or may not reset per send; worst case a
 *    nudged turn gets two budgets' worth of invocations.
 * 4. Whether in-flight steps mutate their payload before DONE. If they do not,
 *    the fingerprint below is inert and the pending budget is the only guard,
 *    which is why it stays long. (Their mere existence during generation is
 *    not an assumption -- see the confirmations above.)
 */

import type { CascadeStep } from './AntigravityCascadeClient'

/** Idle with nothing in flight. See the file header for how 90s was chosen. */
export const DEFAULT_IDLE_STALL_MS = 90_000

/**
 * One nudge, then give up. A re-prompt is the only recovery ever observed to
 * work; a second one on a loop that ignored the first has no evidence behind
 * it and just delays the error.
 */
export const DEFAULT_MAX_STALL_NUDGES = 1

/**
 * Worded for a human, because it is permanent context for the model and shows
 * up in the Antigravity IDE's own view of the conversation. It never reaches
 * Nimbalyst's transcript -- `mapCascadeStepToEvents` drops USER_INPUT -- and
 * it is not persisted, since it bypasses the provider's `prepareTurnInput`.
 *
 * Deliberately offers no way to stop. An earlier draft ended "if it is already
 * complete, give your final answer", which invites a model stalled halfway
 * through a refactor to call it done and emit a partial result. The genuinely
 * finished case does not need the escape hatch anyway -- it produces a terminal
 * step, which ends the turn before the watchdog ever runs.
 */
export const STALL_NUDGE_TEXT =
  'The previous step completed but no further step was produced. Continue the ' +
  'task from where you left off.'

export interface CascadePollObservation {
  now: number
  /** Terminal steps this poll consumed. */
  consumed: number
  /**
   * Unconsumed steps left at the cursor after this poll. The remainder rather
   * than the raw length, so a poll that consumes N steps followed by an empty
   * poll does not read as a change.
   */
  remaining: number
  /** The non-terminal step the batch loop broke on, if any. */
  pendingStep: { status: string; fingerprint: string } | null
}

export interface CascadeStallState {
  lastProgressAt: number
  lastRemaining: number
  lastPendingFingerprint: string | null
  nudgesSent: number
}

export interface CascadeStallBudgets {
  idleStallMs: number
  /** How long one in-flight step may sit unchanged before the turn is abandoned. */
  pendingStepStallMs: number
  maxNudges: number
}

export type CascadeStallPlan =
  | {
      action: 'poll'
      reason: 'progress' | 'idle-within-budget' | 'pending-within-budget'
      state: CascadeStallState
    }
  | {
      action: 'nudge'
      reason: 'idle-no-pending-step'
      idleMs: number
      state: CascadeStallState
    }
  | {
      action: 'give-up'
      reason: 'idle-after-nudge' | 'pending-step-frozen'
      idleMs: number
      state: CascadeStallState
    }

/**
 * Cheap change-detector for an in-flight step: catches a status transition
 * (QUEUED -> RUNNING) and any growth in the streamed payload, without caring
 * which typed field grew.
 */
export function pendingStepFingerprint(step: CascadeStep): string {
  return `${step.status ?? ''}:${JSON.stringify(step).length}`
}

export function initialCascadeStallState(now: number): CascadeStallState {
  return { lastProgressAt: now, lastRemaining: 0, lastPendingFingerprint: null, nudgesSent: 0 }
}

export function planCascadeStallResponse(
  obs: CascadePollObservation,
  state: CascadeStallState,
  budgets: CascadeStallBudgets
): CascadeStallPlan {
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

  // The server is asserting liveness through an in-flight step. Wait it out,
  // never nudge it.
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
      // `nudgesSent` is per turn and progress never clears it: a cascade that
      // wakes, works, then stalls again has already spent its one nudge.
      state: { ...state, lastProgressAt: now, nudgesSent: state.nudgesSent + 1 }
    }
  }

  return { action: 'give-up', reason: 'idle-after-nudge', idleMs, state }
}
