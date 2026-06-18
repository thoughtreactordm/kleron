// ---------------------------------------------------------------------------
// Professor learning store — shared types (WS5-1 / Professor P1)
// ---------------------------------------------------------------------------
// The Professor is a teaching layer that learns from feedback: agents capture
// lessons (concepts, skills, your corrections, project knowledge, learning
// goals) via Kleron MCP tools; a dedicated panel surfaces them and lets you
// approve/edit. Lessons persist in a single global SQLite store
// (userData/professor/professor.db); `projectId` scopes a lesson to a project,
// while NULL marks a cross-project (global) lesson. These types are the contract
// shared by the main process (ProfessorService, IPC, MCP tools) and the renderer
// (ProfessorPanel, professor store).
//
// SRS (spaced-repetition) fields power P2 review sessions.
// ---------------------------------------------------------------------------

/** What kind of thing a lesson captures. */
export type ProfessorLessonType = 'concept' | 'skill' | 'correction' | 'goal'

/** Selectable lesson types, in display order. */
export const PROFESSOR_LESSON_TYPES: ProfessorLessonType[] = [
  'concept',
  'skill',
  'correction',
  'goal'
]

/** Approval state. Agent-captured lessons start `pending`; the user approves them. */
export type ProfessorApprovalStatus = 'pending' | 'approved'

/** Lesson priority. */
export type ProfessorLessonPriority = 'low' | 'medium' | 'high'

/** Selectable priorities, ascending. */
export const PROFESSOR_LESSON_PRIORITIES: ProfessorLessonPriority[] = ['low', 'medium', 'high']

/** SM-2 quality score. 0 = complete miss, 5 = effortless recall. */
export type ProfessorReviewQuality = 0 | 1 | 2 | 3 | 4 | 5

/** Selectable quality scores, in display order. */
export const PROFESSOR_REVIEW_QUALITIES: ProfessorReviewQuality[] = [0, 1, 2, 3, 4, 5]

/**
 * A single captured lesson. `projectId` is the hash of the project a lesson is
 * scoped to, or `null` for a global (cross-project) lesson. `srs*` fields are
 * spaced-repetition metadata used by P2 review sessions.
 */
export interface ProfessorLesson {
  id: string
  /** Project-path hash this lesson is scoped to; null = global. */
  projectId: string | null
  type: ProfessorLessonType
  title: string
  content: string
  /** Where it came from — e.g. an agent brand, a conversationId, or `'user'`. */
  source: string | null
  priority: ProfessorLessonPriority
  tags: string[]
  /** SRS easiness factor (default 2.5). */
  srsEasiness: number
  /** SRS interval in days (default 0). */
  srsInterval: number
  /** Next review time (epoch ms) or null when not scheduled yet. */
  srsNextReview: number | null
  approvalStatus: ProfessorApprovalStatus
  /** Epoch-ms timestamps. */
  createdAt: number
  updatedAt: number
}

/**
 * Fields accepted when creating a lesson. `type` and `title` are required.
 * `scope` selects project (default) vs global storage; the service resolves it to
 * the concrete `projectId`. `approvalStatus` defaults per caller — agent captures
 * are `pending` (see {@link ProfessorService.recordLesson}), manual creates are
 * `approved`.
 */
export interface ProfessorLessonCreate {
  type: ProfessorLessonType
  title: string
  content?: string
  source?: string | null
  priority?: ProfessorLessonPriority
  tags?: string[]
  /** `'project'` (default) stamps the active project; `'global'` stores with projectId null. */
  scope?: 'project' | 'global'
  approvalStatus?: ProfessorApprovalStatus
}

/** Mutable fields on an existing lesson. All optional — only provided keys change. */
export interface ProfessorLessonUpdate {
  type?: ProfessorLessonType
  title?: string
  content?: string
  source?: string | null
  priority?: ProfessorLessonPriority
  tags?: string[]
  approvalStatus?: ProfessorApprovalStatus
}

/** Query filter for listing lessons. All fields narrow the result; omit to widen. */
export interface ProfessorLessonFilter {
  type?: ProfessorLessonType
  approvalStatus?: ProfessorApprovalStatus
  /**
   * Scope of lessons to return:
   * - `'project'` — only the active project's lessons
   * - `'global'` — only cross-project (projectId null) lessons
   * - `'all'` (default) — the active project's lessons plus global ones
   */
  scope?: 'project' | 'global' | 'all'
  /** Match lessons carrying any of these tags. */
  tags?: string[]
}

/** A durable review-history row for one completed lesson review. */
export interface ProfessorLessonReview {
  id: string
  lessonId: string
  quality: ProfessorReviewQuality
  /** Time spent reviewing this lesson, in milliseconds. */
  timeTaken: number
  /** Epoch-ms timestamp. */
  createdAt: number
}

/** Before/after SRS values calculated for one quality score. */
export interface ProfessorSrsSchedule {
  lessonId: string
  quality: ProfessorReviewQuality
  previousEasiness: number
  previousInterval: number
  previousNextReview: number | null
  nextEasiness: number
  nextInterval: number
  nextReview: number
  easeDelta: number
}

/** One lesson card in a scheduled review session. */
export interface ProfessorReviewCard {
  lesson: ProfessorLesson
  previews: Record<ProfessorReviewQuality, ProfessorSrsSchedule>
}

/** Options for creating a review session. */
export interface ProfessorReviewSessionOptions {
  /** Ignore periodic frequency cooldowns; still respects reviews.enabled. */
  force?: boolean
}

/** A transient batch of due lessons for the panel to review. */
export interface ProfessorReviewSession {
  id: string
  scheduledAt: number
  lessons: ProfessorReviewCard[]
  dueCount: number
  nextReviewStart: number | null
  nextReviewEnd: number | null
}

/** Input for recording review feedback for one lesson. */
export interface ProfessorReviewResultInput {
  lessonId: string
  quality: ProfessorReviewQuality
  /** Time spent reviewing this lesson, in milliseconds. */
  timeTaken?: number
}

/** Result returned after review feedback updates the SRS state. */
export interface ProfessorReviewResult {
  review: ProfessorLessonReview
  lesson: ProfessorLesson
  schedule: ProfessorSrsSchedule
}

/** Compact Professor review status exposed to the panel and MCP. */
export interface ProfessorReviewStatus {
  enabled: boolean
  dueCount: number
  nextReviewStart: number | null
  nextReviewEnd: number | null
  nextReviewAt: number | null
  periodicReadyAt: number | null
  frequencyHours: number
  sessionSize: number
}

/** Renderer ⇆ main broadcast channel fired when the lesson store changes. */
export const PROFESSOR_CHANGED_CHANNEL = 'professor:changed'
