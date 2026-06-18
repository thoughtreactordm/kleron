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

/** Where an approved correction should be injected for future agent runs. */
export type ProfessorGuidanceTarget = 'system_prompt' | 'claude_md' | 'settings_key'

/** Selectable correction-guidance targets, in display order. */
export const PROFESSOR_GUIDANCE_TARGETS: ProfessorGuidanceTarget[] = [
  'claude_md',
  'system_prompt',
  'settings_key'
]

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

/** Durable agent-guidance rule derived from an approved correction lesson. */
export interface ProfessorGuidanceRule {
  lessonId: string
  title: string
  content: string
  target: ProfessorGuidanceTarget
  projectId: string | null
  createdAt: number
  updatedAt: number
}

/** Settings-backed guidance rules, keyed by Professor lesson id. */
export type ProfessorGuidanceRules = Record<string, ProfessorGuidanceRule>

export interface ProfessorGuidanceInjectionResult {
  lesson: ProfessorLesson
  rule: ProfessorGuidanceRule
  target: ProfessorGuidanceTarget
  changed: boolean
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

/** Renderer ⇆ main broadcast channel fired when the lesson store changes. */
export const PROFESSOR_CHANGED_CHANNEL = 'professor:changed'

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Build the canonical settings rule for a correction lesson. */
export function lessonToGuidanceRule(
  lesson: ProfessorLesson,
  target: ProfessorGuidanceTarget,
  now = Date.now()
): ProfessorGuidanceRule {
  return {
    lessonId: lesson.id,
    title: oneLine(lesson.title),
    content: oneLine(lesson.content),
    target,
    projectId: lesson.projectId,
    createdAt: now,
    updatedAt: now
  }
}

/** Stable one-line rendering used in prompts and managed markdown. */
export function formatGuidanceRuleLine(rule: ProfessorGuidanceRule): string {
  const title = oneLine(rule.title)
  const content = oneLine(rule.content)
  return content ? `${title}: ${content}` : title
}

/** Prompt block loaded into future agent runs from approved correction rules. */
export function formatProfessorGuidancePrompt(rules: ProfessorGuidanceRules): string {
  const active = Object.values(rules)
    .sort((a, b) => a.updatedAt - b.updatedAt || a.lessonId.localeCompare(b.lessonId))
    .filter((rule) => formatGuidanceRuleLine(rule).length > 0)

  if (active.length === 0) return ''

  return [
    '<professor_guidance>',
    'Approved user corrections. Follow these rules unless the current user explicitly overrides them.',
    ...active.map((rule) => `- [${rule.lessonId}] ${formatGuidanceRuleLine(rule)}`),
    '</professor_guidance>'
  ].join('\n')
}
