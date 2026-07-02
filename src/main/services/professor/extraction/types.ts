// ---------------------------------------------------------------------------
// Professor automatic lesson extraction — shared shapes & tunables (WS5-6 / AX1)
// ---------------------------------------------------------------------------
// The extraction pass reads a chat transcript, asks a model to distil durable
// lessons, and records the survivors as PENDING lessons (the user still
// approves them). These types are the contract between the pure extraction
// helpers (condense / prompt / parse — all electron-free and unit-tested) and
// the ProfessorExtractionService orchestrator. Keeping them here means the
// helpers never import an electron-bound module. See docs/specs/
// professor-auto-extraction.md §Phase 1.
// ---------------------------------------------------------------------------

import type { ProfessorLessonType, ProfessorLessonPriority } from '../../../../shared/professor'

/** A single lesson the model proposed, after validation but before it is recorded. */
export interface ExtractedLessonCandidate {
  type: ProfessorLessonType
  title: string
  content: string
  priority: ProfessorLessonPriority
  tags: string[]
  /** `'project'` scopes to the active project; `'global'` stores cross-project. */
  scope: 'project' | 'global'
}

/**
 * Tunable limits for one extraction run. Hard-coded for AX1; AX4 promotes the
 * user-facing knobs (`maxLessonsPerRun`, `minNewUserMessages`) to settings.
 */
export const EXTRACTION_DEFAULTS = {
  /** Rough character budget for the condensed transcript (~4 chars/token). */
  transcriptCharBudget: 24_000,
  /** Per-message truncation caps. */
  maxUserMessageChars: 2_000,
  maxAgentMessageChars: 1_500,
  /** Cap any single diff-card patch to this many lines before a `… (truncated)` marker. */
  maxPatchLines: 40,
  /** Never record more than this many lessons from a single run (flood guard). */
  maxLessonsPerRun: 8,
  /** Skip a session that has fewer than this many *new* user turns (too trivial). */
  minNewUserMessages: 2,
  /** How many existing lesson titles to feed the model as dedup context. */
  maxExistingTitles: 60,
  /** One-shot model call timeout. */
  requestTimeoutMs: 90_000
} as const

/** Chat-message shape the model is asked to produce. Reused by the parser. */
export interface ExtractionModelMessage {
  role: 'system' | 'user'
  content: string
}
