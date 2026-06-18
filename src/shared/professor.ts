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
// SRS (spaced-repetition) fields exist for P2 reviews but are unused in P1.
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

/**
 * A single captured lesson. `projectId` is the hash of the project a lesson is
 * scoped to, or `null` for a global (cross-project) lesson. `srs*` fields are
 * spaced-repetition metadata reserved for P2 and untouched in P1.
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
  /** SRS easiness factor (default 2.5) — unused in P1. */
  srsEasiness: number
  /** SRS interval in days (default 0) — unused in P1. */
  srsInterval: number
  /** Next review time (epoch ms) or null — unused in P1. */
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

/** Context an editor, terminal, or agent can provide when asking for just-in-time lessons. */
export interface ProfessorContextualLessonQuery {
  /** File extension currently in focus. Accepts "vue" or ".vue". */
  fileExt?: string
  /** Shell command being run or discussed. */
  command?: string
  /** Freeform topic, API, component, or concept currently being worked. */
  topic?: string
  /** Maximum matches to return. Defaults to 5; callers may request fewer. */
  limit?: number
  /** Minimum confidence to surface. Defaults to the Professor service threshold. */
  minConfidence?: number
}

/** A confidence-gated contextual lesson result. */
export interface ProfessorContextualLessonMatch {
  lesson: ProfessorLesson
  /** 0..1 confidence score. */
  confidence: number
  /** Human-readable explanations for why the lesson matched. */
  reasons: string[]
  /** Normalized tags/terms that contributed to the match. */
  matchedTerms: string[]
}

/** Renderer-side log entry for a contextual Professor tip. */
export interface ProfessorContextualTip {
  id: string
  lessonId: string
  lesson: ProfessorLesson
  confidence: number
  reasons: string[]
  matchedTerms: string[]
  context: {
    type: 'file' | 'terminal' | 'topic'
    label: string
    filePath?: string
    fileExt?: string
    command?: string
    topic?: string
  }
  dismissed: boolean
  createdAt: number
}

/** Renderer ⇆ main broadcast channel fired when the lesson store changes. */
export const PROFESSOR_CHANGED_CHANNEL = 'professor:changed'
