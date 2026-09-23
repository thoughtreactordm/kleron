// ---------------------------------------------------------------------------
// DecisionService contract (WS23-2) — a generic, non-streaming decision seam:
// `decide(state, questions) → validated typed answers` from a System One
// decision model (TypeSafe Jev). Not an HttpProvider: no stream, no tools.
//
// Shapes follow the WS23-1 verified wire contracts, normalized so every
// transport produces the same answers (see the jev-decision-model-integration
// wiki doc, "WS23-1 findings"):
//   - `score` questions take an ordered `levels` array; the level is its
//     0-based index (each transport serializes it as `criteria: [...]`).
//   - `noul` is the yes/no type (Vercel serializes it as `boolean`).
// ---------------------------------------------------------------------------

export const DECISION_TRANSPORT_IDS = ['typesafe', 'vercel-gateway', 'openrouter'] as const

export type DecisionTransportId = (typeof DECISION_TRANSPORT_IDS)[number]

/** Upper bound on `choice` options the decision model accepts. */
export const DECISION_MAX_CHOICE_OPTIONS = 255
/** Allowed `score` level count. */
export const DECISION_MIN_SCORE_LEVELS = 2
export const DECISION_MAX_SCORE_LEVELS = 10

export type DecisionQuestion =
  | {
      type: 'choice'
      instructions: string
      /** option key → description (≤ 255 options) */
      criteria: Record<string, string>
    }
  | {
      type: 'score'
      instructions: string
      /** Ordered level descriptions, lowest first (2–10). Level = 0-based index. */
      levels: string[]
    }
  | {
      type: 'noul'
      instructions: string
      criteria?: { true: string; false: string }
    }

export type DecisionAnswer =
  | {
      type: 'choice'
      /** One of the question's criteria keys. */
      choice: string
      probabilities?: Record<string, number>
      /** 0–1. Falls back to max(probabilities) when the transport omits it. */
      confidence: number
    }
  | {
      type: 'score'
      /** Probability-weighted level, fractional, 0 ≤ score ≤ levels.length − 1. */
      score: number
      /** Math.round(score) — index into the question's `levels`. */
      level: number
      /** level index ("0", "1", …) → probability */
      probabilities?: Record<string, number>
      confidence?: number
    }
  | {
      type: 'noul'
      /** Probability the statement is true, 0–1. */
      probability: number
    }

export interface DecisionRequest {
  /** Text (or JSON-serializable object) every question is evaluated against. */
  state: string | Record<string, unknown>
  questions: Record<string, DecisionQuestion>
  /** Per-attempt timeout override; defaults to `decision.timeoutMs`. */
  timeoutMs?: number
  signal?: AbortSignal
}

export interface DecisionResult {
  answers: Record<string, DecisionAnswer>
  transport: DecisionTransportId
  /** Model id echoed by the transport (e.g. `jev-1.13.0`). */
  model: string
  usage?: { inputTokens: number; outputTokens: number }
  costUsd?: number
  durationMs: number
  /** Transports tried and failed before this one answered (omitted when none). */
  failed?: DecisionTransportFailure[]
}

export interface DecisionTransportFailure {
  transport: DecisionTransportId
  /** A main-side DecisionErrorCode (`auth`, `timeout`, `circuit-open`, …). */
  code: string
  message: string
}

/** Outcome of the Settings → Decisions test (`decision:test` IPC). */
export interface DecisionTestOutcome {
  /** Present when some transport answered. */
  result?: DecisionResult
  /** Why each transport before the winner (or all of them) failed, in order tried. */
  failures: DecisionTransportFailure[]
  /** Set when the test failed before any transport ran (e.g. none has a key). */
  error?: string
  /** Wall-clock for the whole walk, failures included. */
  durationMs: number
}
