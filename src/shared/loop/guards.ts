// ---------------------------------------------------------------------------
// Ouro — GuardSpec + deterministic predicates (LM-01 / LM-10)
// ---------------------------------------------------------------------------
// Pure data shapes. Evaluation lives in GuardEngine (LM-10); the optional LLM
// judge is dispatched through DelegateExecutor (LM-08). Electron-free so vitest
// can import without stubs.
// ---------------------------------------------------------------------------

/**
 * Action taken when a deterministic predicate trips OR when the judge returns
 * a non-continue verdict (mapped by GuardEngine).
 *
 * - `continue` — keep walking the graph
 * - `pause`    — halt for human checkpoint (LM-11 / LM-15)
 * - `notify`   — non-blocking toast/push, then continue
 * - `alarm`    — blocking modal/sound, then pause
 * - `escalate` — hand the next step to `escalateToExecutorId`
 */
export type GuardAction = 'continue' | 'pause' | 'notify' | 'alarm' | 'escalate'

/**
 * Structured verdict the LLM judge must return (LM-08 / LM-10).
 * Distinct from {@link GuardAction}: the judge decides intent; GuardEngine
 * maps it onto an action via `onTrigger` / escalate routing.
 */
export type JudgeVerdict = 'continue' | 'stop' | 'escalate'

/** Deterministic predicate kinds evaluated in-process by GuardEngine (LM-10). */
export type PredicateKind =
  | 'iterations'
  | 'wallClock'
  | 'tokenBudget'
  | 'costUsd'
  | 'exitCode'
  | 'testsPass'
  | 'lintErrors'
  | 'regex'
  | 'filesChanged'

interface PredicateBase {
  kind: PredicateKind
  /** Optional human label for the live-run overlay / checkpoint UI. */
  label?: string
}

/** Trip when `RunState.iteration` reaches `max` (1-based count of completed loops). */
export interface IterationsPredicate extends PredicateBase {
  kind: 'iterations'
  max: number
}

/** Trip when wall-clock ms since run start exceeds `maxMs`. */
export interface WallClockPredicate extends PredicateBase {
  kind: 'wallClock'
  maxMs: number
}

/** Trip when cumulative tokens spent reach `max`. */
export interface TokenBudgetPredicate extends PredicateBase {
  kind: 'tokenBudget'
  max: number
}

/** Trip when cumulative USD cost reaches `max`. */
export interface CostUsdPredicate extends PredicateBase {
  kind: 'costUsd'
  max: number
}

/** Trip when the last Task node's exit code equals `equals`. */
export interface ExitCodePredicate extends PredicateBase {
  kind: 'exitCode'
  equals: number
}

/** Trip when the last test command reports failure (runtime supplies the check). */
export interface TestsPassPredicate extends PredicateBase {
  kind: 'testsPass'
}

/** Trip when lint error count exceeds `max` (0 = any error trips). */
export interface LintErrorsPredicate extends PredicateBase {
  kind: 'lintErrors'
  max: number
}

/** Trip when `pattern` matches the chosen source text. */
export interface RegexPredicate extends PredicateBase {
  kind: 'regex'
  pattern: string
  flags?: string
  /** Default `output` — last Task node stdout/transcript. */
  source?: 'output' | 'diff'
}

/** Trip when files-changed count / paths fall outside the window. */
export interface FilesChangedPredicate extends PredicateBase {
  kind: 'filesChanged'
  min?: number
  max?: number
  /** Glob / path prefixes; empty = any changed file counts. */
  paths?: string[]
}

export type Predicate =
  | IterationsPredicate
  | WallClockPredicate
  | TokenBudgetPredicate
  | CostUsdPredicate
  | ExitCodePredicate
  | TestsPassPredicate
  | LintErrorsPredicate
  | RegexPredicate
  | FilesChangedPredicate

/** Optional LLM judge attached to a {@link GuardSpec}. */
export interface GuardJudgeSpec {
  /** Delegate / model id (brand-qualified, e.g. `ollama:qwen3:8b`). */
  model: string
  /** Rubric prompt; engine fills run context around it. */
  rubric: string
  /**
   * Verdicts the judge is allowed to return. Defaults to the full
   * `continue | stop | escalate` set when omitted.
   */
  returns?: JudgeVerdict[]
}

/**
 * Hybrid guard: measurable predicates + optional cheap LLM judge.
 * `onTrigger` fires when any deterministic predicate trips; judge `stop` /
 * `escalate` also funnel through GuardEngine onto this action (or escalate).
 */
export interface GuardSpec {
  deterministic: Predicate[]
  judge?: GuardJudgeSpec
  onTrigger: GuardAction
  /** Required when `onTrigger === 'escalate'` — executor registry id. */
  escalateToExecutorId?: string
  /** Message template for `notify` / `alarm` (and checkpoint reason text). */
  message?: string
}
