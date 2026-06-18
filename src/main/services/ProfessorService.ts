// ---------------------------------------------------------------------------
// ProfessorService — the Professor learning store (WS5-1 / Professor P1)
// ---------------------------------------------------------------------------
// A single GLOBAL SQLite store (userData/professor/professor.db) holding every
// captured lesson. Unlike the per-project chat DB, this store spans all projects
// so cross-project lessons (corrections/goals) live alongside project-scoped ones
// (concept/skill/project-knowledge). The `projectId` column — a hash of the
// active project path, or NULL for global — is the discriminator.
//
// Mutations broadcast `professor:changed` to every window so the panel refetches;
// there is no file watcher (the store is SQLite, not on-disk markdown).
// ---------------------------------------------------------------------------

import { app } from 'electron'
import { createRequire } from 'module'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import type Database from 'better-sqlite3'
import { applyMigrations } from './migrations/MigrationRunner'
import { broadcast } from './windowBroadcast'
import { getCurrentProjectPath } from './projectState'
import { settingsService } from './SettingsService'
import {
  PROFESSOR_CHANGED_CHANNEL,
  PROFESSOR_REVIEW_QUALITIES,
  formatGuidanceRuleLine,
  formatProfessorGuidancePrompt,
  lessonToGuidanceRule,
  type ProfessorLesson,
  type ProfessorLessonType,
  type ProfessorLessonPriority,
  type ProfessorApprovalStatus,
  type ProfessorLessonCreate,
  type ProfessorLessonUpdate,
  type ProfessorLessonFilter,
  type ProfessorGuidanceTarget,
  type ProfessorGuidanceRule,
  type ProfessorGuidanceRules,
  type ProfessorGuidanceInjectionResult,
  type ProfessorLessonReview,
  type ProfessorReviewQuality,
  type ProfessorSrsSchedule,
  type ProfessorReviewCard,
  type ProfessorReviewSession,
  type ProfessorReviewSessionOptions,
  type ProfessorReviewResult,
  type ProfessorReviewStatus,
  type ProfessorContextualLessonQuery,
  type ProfessorContextualLessonMatch
} from '../../shared/professor'

const nodeRequire = createRequire(__filename)
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const DEFAULT_EASINESS = 2.5
const MIN_EASINESS = 1.3

const professorSqlModules = import.meta.glob('./professor/sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function hashProjectPath(projectPath: string): string {
  return crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
}

/** Hash of the currently-open project, or null when no project is open. */
function currentProjectHash(): string | null {
  const projectPath = getCurrentProjectPath()
  return projectPath ? hashProjectPath(projectPath) : null
}

// ── Database handle (lazy, cached) ───────────────────────────────────────────

let db: Database.Database | null = null

function professorDbPath(): string {
  return path.join(app.getPath('userData'), 'professor', 'professor.db')
}

function getDb(): Database.Database {
  if (db) return db
  const file = professorDbPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })

  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  db = new BetterSqlite3(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  applyMigrations(db, professorSqlModules)

  return db
}

/** Close the professor DB (call on app quit). */
export function closeProfessorDatabase(): void {
  if (db) {
    db.close()
    db = null
  }
}

// ── Row ⇆ object mapping ──────────────────────────────────────────────────────

interface LessonRow {
  id: string
  projectId: string | null
  type: string
  title: string
  content: string
  source: string | null
  priority: string
  tags: string | null
  srsEasiness: number
  srsInterval: number
  srsNextReview: number | null
  approvalStatus: string
  createdAt: number
  updatedAt: number
}

function rowToLesson(row: LessonRow): ProfessorLesson {
  return {
    id: row.id,
    projectId: row.projectId,
    type: row.type as ProfessorLessonType,
    title: row.title,
    content: row.content,
    source: row.source,
    priority: row.priority as ProfessorLessonPriority,
    tags: row.tags ? (JSON.parse(row.tags) as string[]) : [],
    srsEasiness: row.srsEasiness,
    srsInterval: row.srsInterval,
    srsNextReview: row.srsNextReview,
    approvalStatus: row.approvalStatus as ProfessorApprovalStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

function serializeTags(tags: string[]): string | null {
  return tags.length > 0 ? JSON.stringify(tags) : null
}

// ── Correction guidance helpers ─────────────────────────────────────────────

const DEFAULT_GUIDANCE_TARGET: ProfessorGuidanceTarget = 'claude_md'
const GUIDANCE_HEADING = '## Agent Corrections & Guidance'
const GUIDANCE_START = '<!-- kleron-professor-guidance:start -->'
const GUIDANCE_END = '<!-- kleron-professor-guidance:end -->'

function isGuidanceTarget(value: unknown): value is ProfessorGuidanceTarget {
  return value === 'system_prompt' || value === 'claude_md' || value === 'settings_key'
}

function readGuidanceRules(): ProfessorGuidanceRules {
  const value = settingsService.get('agents.guidanceRules')
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}

  const rules: ProfessorGuidanceRules = {}
  for (const [lessonId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const candidate = raw as Partial<ProfessorGuidanceRule>
    if (
      candidate.lessonId === lessonId &&
      typeof candidate.title === 'string' &&
      typeof candidate.content === 'string' &&
      isGuidanceTarget(candidate.target) &&
      (typeof candidate.projectId === 'string' || candidate.projectId === null) &&
      typeof candidate.createdAt === 'number' &&
      typeof candidate.updatedAt === 'number'
    ) {
      rules[lessonId] = candidate as ProfessorGuidanceRule
    }
  }
  return rules
}

function rulesEqual(a: ProfessorGuidanceRule | undefined, b: ProfessorGuidanceRule): boolean {
  return (
    !!a &&
    a.lessonId === b.lessonId &&
    a.title === b.title &&
    a.content === b.content &&
    a.target === b.target &&
    a.projectId === b.projectId &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt
  )
}

function guidanceFilePath(): string | null {
  const projectPath = getCurrentProjectPath()
  return projectPath ? path.join(projectPath, '.claude', 'CLAUDE.md') : null
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function managedSectionRegex(): RegExp {
  return new RegExp(
    `(?:^|\\n)${escapeRegex(GUIDANCE_HEADING)}\\n\\n${escapeRegex(GUIDANCE_START)}\\n[\\s\\S]*?\\n${escapeRegex(GUIDANCE_END)}\\n?`
  )
}

function renderManagedGuidanceSection(rules: ProfessorGuidanceRules): string {
  const claudeRules = Object.values(rules)
    .filter((rule) => rule.target === 'claude_md')
    .sort((a, b) => a.updatedAt - b.updatedAt || a.lessonId.localeCompare(b.lessonId))

  if (claudeRules.length === 0) return ''

  return [
    GUIDANCE_HEADING,
    '',
    GUIDANCE_START,
    ...claudeRules.map(
      (rule) => `- <!-- professor-guidance:${rule.lessonId} --> ${formatGuidanceRuleLine(rule)}`
    ),
    GUIDANCE_END
  ].join('\n')
}

function upsertManagedGuidanceSection(raw: string, section: string): string {
  const pattern = managedSectionRegex()
  if (!section) {
    return raw
      .replace(pattern, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd()
  }

  if (pattern.test(raw)) {
    return raw.replace(pattern, (match) => {
      const prefix = match.startsWith('\n') ? '\n' : ''
      return `${prefix}${section}\n`
    })
  }

  const trimmed = raw.trimEnd()
  return `${trimmed}${trimmed ? '\n\n' : ''}${section}\n`
}

function roundEase(value: number): number {
  return Math.round(value * 100) / 100
}

function assertQuality(quality: number): asserts quality is ProfessorReviewQuality {
  if (!Number.isInteger(quality) || quality < 0 || quality > 5) {
    throw new Error('Review quality must be an integer from 0 to 5.')
  }
}

// ── Contextual matching ──────────────────────────────────────────────────────

const DEFAULT_CONTEXTUAL_LIMIT = 5
const DEFAULT_CONTEXTUAL_MIN_CONFIDENCE = 0.45
const MAX_CONTEXTUAL_LIMIT = 10

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function roundConfidence(value: number): number {
  return Math.round(clamp01(value) * 100) / 100
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().trim()
}

function normalizeTerm(value: string | null | undefined): string {
  return normalizeText(value).replace(/^#/, '').trim()
}

function normalizeFileExt(value: string | null | undefined): string | null {
  const ext = normalizeTerm(value).replace(/^\./, '')
  return ext || null
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function containsTerm(haystack: string, term: string): boolean {
  if (!haystack || !term) return false
  if (/^[a-z0-9_-]+$/.test(term)) {
    return new RegExp(`(^|[^a-z0-9_-])${escapeRegExp(term)}($|[^a-z0-9_-])`, 'i').test(haystack)
  }
  return haystack.includes(term)
}

function uniqueTerms(values: string[]): string[] {
  return [...new Set(values.map(normalizeTerm).filter(Boolean))]
}

function topicTerms(topic: string | undefined): string[] {
  const normalized = normalizeText(topic)
  if (!normalized) return []
  return uniqueTerms([normalized, ...(normalized.match(/[a-z0-9][a-z0-9._-]{1,}/g) ?? [])])
}

function commandTerms(command: string | undefined): string[] {
  const normalized = normalizeText(command)
  if (!normalized) return []
  const words = normalized.match(/[a-z0-9][a-z0-9._:-]{1,}/g) ?? []
  const terms = [normalized, ...words]
  if (words.length >= 3 && words[1] === 'run') terms.push(`${words[0]} run ${words[2]}`, words[2])
  return uniqueTerms(terms)
}

function priorityRank(priority: ProfessorLessonPriority): number {
  switch (priority) {
    case 'high':
      return 3
    case 'medium':
      return 2
    case 'low':
      return 1
  }
}

function scoreContextualLesson(
  lesson: ProfessorLesson,
  input: ProfessorContextualLessonQuery
): ProfessorContextualLessonMatch | null {
  const rawTags = lesson.tags.map(normalizeTerm).filter(Boolean)
  const tagTerms = new Set<string>([
    ...rawTags,
    ...rawTags.map((tag) => tag.replace(/^\./, '')).filter(Boolean)
  ])
  const title = normalizeText(lesson.title)
  const content = normalizeText(lesson.content)
  const haystack = `${title}\n${content}\n${rawTags.join('\n')}`
  const reasons: string[] = []
  const matchedTerms: string[] = []
  let score = 0

  const add = (amount: number, reason: string, term: string): void => {
    score += amount
    if (!reasons.includes(reason)) reasons.push(reason)
    const normalized = normalizeTerm(term)
    if (normalized && !matchedTerms.includes(normalized)) matchedTerms.push(normalized)
  }

  const fileExt = normalizeFileExt(input.fileExt)
  if (fileExt) {
    const dotted = `.${fileExt}`
    if (tagTerms.has(fileExt) || tagTerms.has(dotted)) {
      add(0.7, `tagged for ${dotted}`, fileExt)
    } else if (containsTerm(haystack, dotted)) {
      add(0.5, `mentions ${dotted}`, dotted)
    } else if (containsTerm(title, fileExt) || containsTerm(content, fileExt)) {
      add(0.35, `mentions ${fileExt}`, fileExt)
    }
  }

  const cmdTerms = commandTerms(input.command)
  if (cmdTerms.length > 0) {
    const full = cmdTerms[0]
    if (containsTerm(title, full) || containsTerm(content, full) || tagTerms.has(full)) {
      add(0.55, `matches command "${full}"`, full)
    }
    for (const term of cmdTerms.slice(1)) {
      if (tagTerms.has(term)) add(0.35, `tagged for command term "${term}"`, term)
      else if (containsTerm(haystack, term)) add(0.12, `mentions command term "${term}"`, term)
    }
  }

  const terms = topicTerms(input.topic)
  if (terms.length > 0) {
    const topic = terms[0]
    if (containsTerm(title, topic)) add(0.5, `title matches "${topic}"`, topic)
    else if (containsTerm(content, topic)) add(0.4, `content matches "${topic}"`, topic)
    else if (tagTerms.has(topic)) add(0.45, `tagged for "${topic}"`, topic)

    for (const term of terms.slice(1)) {
      if (tagTerms.has(term)) add(0.22, `tagged for "${term}"`, term)
      else if (containsTerm(haystack, term)) add(0.08, `mentions "${term}"`, term)
    }
  }

  if (score <= 0) return null
  score += lesson.priority === 'high' ? 0.05 : lesson.priority === 'medium' ? 0.02 : 0

  return {
    lesson,
    confidence: roundConfidence(score),
    reasons,
    matchedTerms
  }
}

function contextualLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit)) return DEFAULT_CONTEXTUAL_LIMIT
  return Math.max(1, Math.min(MAX_CONTEXTUAL_LIMIT, Math.floor(limit as number)))
}

// ── Service ──────────────────────────────────────────────────────────────────

export class ProfessorService {
  /** Agent-captured lesson — always lands `pending` for the user to approve. */
  recordLesson(input: ProfessorLessonCreate): ProfessorLesson {
    return this.insert(input, 'pending')
  }

  /** Manually-created lesson (panel editor) — approved by default (the user authored it). */
  createLesson(input: ProfessorLessonCreate): ProfessorLesson {
    return this.insert(input, input.approvalStatus ?? 'approved')
  }

  private insert(
    input: ProfessorLessonCreate,
    approvalStatus: ProfessorApprovalStatus
  ): ProfessorLesson {
    const d = getDb()
    const now = Date.now()
    const lesson: ProfessorLesson = {
      id: ulid(),
      projectId: input.scope === 'global' ? null : currentProjectHash(),
      type: input.type,
      title: input.title,
      content: input.content ?? '',
      source: input.source ?? null,
      priority: input.priority ?? 'medium',
      tags: input.tags ?? [],
      srsEasiness: DEFAULT_EASINESS,
      srsInterval: 0,
      srsNextReview: approvalStatus === 'approved' ? now : null,
      approvalStatus,
      createdAt: now,
      updatedAt: now
    }

    d.prepare(
      `INSERT INTO lessons
         (id, projectId, type, title, content, source, priority, tags,
          srsEasiness, srsInterval, srsNextReview, approvalStatus, createdAt, updatedAt)
       VALUES
         (@id, @projectId, @type, @title, @content, @source, @priority, @tags,
          @srsEasiness, @srsInterval, @srsNextReview, @approvalStatus, @createdAt, @updatedAt)`
    ).run({ ...lesson, tags: serializeTags(lesson.tags) })

    this.notifyChanged()
    return lesson
  }

  /** List lessons matching a filter, newest-updated first. */
  listLessons(filter: ProfessorLessonFilter = {}): ProfessorLesson[] {
    const d = getDb()
    const scope = filter.scope ?? 'all'
    const projectId = currentProjectHash()
    const where: string[] = []
    const params: Record<string, unknown> = {}

    if (scope === 'global' || (scope === 'project' && projectId === null)) {
      where.push('projectId IS NULL')
    } else if (scope === 'project') {
      where.push('projectId = @projectId')
      params.projectId = projectId
    } else if (projectId === null) {
      // scope 'all' with no project open → only global lessons exist to show.
      where.push('projectId IS NULL')
    } else {
      where.push('(projectId = @projectId OR projectId IS NULL)')
      params.projectId = projectId
    }

    if (filter.type) {
      where.push('type = @type')
      params.type = filter.type
    }
    if (filter.approvalStatus) {
      where.push('approvalStatus = @approvalStatus')
      params.approvalStatus = filter.approvalStatus
    }

    const sql =
      `SELECT * FROM lessons` +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ` ORDER BY updatedAt DESC`
    const stmt = d.prepare(sql)
    const rows = (Object.keys(params).length ? stmt.all(params) : stmt.all()) as LessonRow[]

    let lessons = rows.map(rowToLesson)
    if (filter.tags?.length) {
      const wanted = new Set(filter.tags)
      lessons = lessons.filter((l) => l.tags.some((t) => wanted.has(t)))
    }
    return lessons
  }

  /** Read a single lesson by id, or null when not found. */
  getLesson(id: string): ProfessorLesson | null {
    const row = getDb().prepare('SELECT * FROM lessons WHERE id = ?').get(id) as
      | LessonRow
      | undefined
    return row ? rowToLesson(row) : null
  }

  /** Patch an existing lesson; returns the updated lesson (throws if missing). */
  updateLesson(id: string, patch: ProfessorLessonUpdate): ProfessorLesson {
    const d = getDb()
    const sets: string[] = []
    const params: Record<string, unknown> = { id }
    const now = Date.now()

    if (patch.type !== undefined) {
      sets.push('type = @type')
      params.type = patch.type
    }
    if (patch.title !== undefined) {
      sets.push('title = @title')
      params.title = patch.title
    }
    if (patch.content !== undefined) {
      sets.push('content = @content')
      params.content = patch.content
    }
    if (patch.source !== undefined) {
      sets.push('source = @source')
      params.source = patch.source
    }
    if (patch.priority !== undefined) {
      sets.push('priority = @priority')
      params.priority = patch.priority
    }
    if (patch.tags !== undefined) {
      sets.push('tags = @tags')
      params.tags = serializeTags(patch.tags)
    }
    if (patch.approvalStatus !== undefined) {
      sets.push('approvalStatus = @approvalStatus')
      params.approvalStatus = patch.approvalStatus
      if (patch.approvalStatus === 'approved') {
        sets.push('srsNextReview = COALESCE(srsNextReview, @approvalReviewAt)')
        params.approvalReviewAt = now
      }
    }

    if (sets.length > 0) {
      sets.push('updatedAt = @updatedAt')
      params.updatedAt = now
      d.prepare(`UPDATE lessons SET ${sets.join(', ')} WHERE id = @id`).run(params)
      this.notifyChanged()
    }

    const lesson = this.getLesson(id)
    if (!lesson) throw new Error(`Lesson not found: ${id}`)
    const guidance = readGuidanceRules()[id]
    if (guidance && lesson.type === 'correction' && lesson.approvalStatus === 'approved') {
      this.injectCorrectionGuidance(lesson, guidance.target)
    }
    return lesson
  }

  /** Flip a lesson to `approved`. Returns the updated lesson. */
  approveLesson(id: string): ProfessorLesson {
    return this.updateLesson(id, { approvalStatus: 'approved' })
  }

  /**
   * Store an approved correction as durable guidance and sync any file-backed
   * target. Idempotent for repeated approvals of the same lesson/target.
   */
  injectCorrectionGuidance(
    lesson: ProfessorLesson,
    target: ProfessorGuidanceTarget = DEFAULT_GUIDANCE_TARGET
  ): ProfessorGuidanceInjectionResult {
    if (lesson.type !== 'correction') {
      throw new Error('Only correction lessons can be injected as agent guidance.')
    }
    if (target === 'claude_md' && !guidanceFilePath()) {
      throw new Error('Cannot inject CLAUDE.md guidance without an open project.')
    }

    const rules = readGuidanceRules()
    const existing = rules[lesson.id]
    const now = Date.now()
    const rule = lessonToGuidanceRule(lesson, target, now)
    rule.createdAt = existing?.createdAt ?? now
    if (
      existing &&
      existing.title === rule.title &&
      existing.content === rule.content &&
      existing.target === rule.target &&
      existing.projectId === rule.projectId
    ) {
      rule.updatedAt = existing.updatedAt
    }
    const changed = !rulesEqual(existing, rule)

    if (changed) {
      settingsService.set('agents.guidanceRules', { ...rules, [lesson.id]: rule })
    }
    this.syncClaudeMdGuidance(changed ? { ...rules, [lesson.id]: rule } : rules)

    return { lesson, rule, target, changed }
  }

  /** Approve a pending correction and inject its durable guidance. */
  approveCorrectionGuidance(
    id: string,
    target: ProfessorGuidanceTarget = DEFAULT_GUIDANCE_TARGET
  ): ProfessorGuidanceInjectionResult {
    const lesson = this.getLesson(id)
    if (!lesson) throw new Error(`Lesson not found: ${id}`)
    if (lesson.type !== 'correction') {
      throw new Error('Only correction lessons can be approved as agent guidance.')
    }

    const approved =
      lesson.approvalStatus === 'approved'
        ? lesson
        : this.updateLesson(id, { approvalStatus: 'approved' })
    return this.injectCorrectionGuidance(approved, target)
  }

  /** Remove a correction from durable guidance and move it back to pending. */
  withdrawCorrectionGuidance(id: string): ProfessorLesson | null {
    const rules = readGuidanceRules()
    const next = { ...rules }
    const hadGuidance = id in next
    if (hadGuidance) {
      delete next[id]
      settingsService.set('agents.guidanceRules', next)
      this.syncClaudeMdGuidance(next)
    }

    const lesson = this.getLesson(id)
    if (!lesson) return null
    if (lesson.type === 'correction' && lesson.approvalStatus === 'approved') {
      return this.updateLesson(id, { approvalStatus: 'pending' })
    }
    if (hadGuidance) this.notifyChanged()
    return lesson
  }

  /** Formatted Professor guidance block for new agent runs. */
  getGuidancePrompt(): string {
    return formatProfessorGuidancePrompt(readGuidanceRules())
  }

  /** Calculate the next SRS state for a lesson using the SM-2 quality formula. */
  calculateNextReview(
    lesson: ProfessorLesson,
    quality: ProfessorReviewQuality,
    now = Date.now()
  ): ProfessorSrsSchedule {
    assertQuality(quality)
    const previousEasiness = Number.isFinite(lesson.srsEasiness)
      ? lesson.srsEasiness
      : DEFAULT_EASINESS
    const previousInterval = Number.isFinite(lesson.srsInterval) ? lesson.srsInterval : 0
    const missDistance = 5 - quality
    const nextEasiness = roundEase(
      Math.max(MIN_EASINESS, previousEasiness + (0.1 - missDistance * (0.08 + missDistance * 0.02)))
    )
    let nextInterval: number
    if (quality < 3) {
      nextInterval = 1
    } else if (previousInterval < 1) {
      nextInterval = 1
    } else if (previousInterval === 1) {
      nextInterval = 6
    } else {
      nextInterval = Math.max(1, Math.round(previousInterval * nextEasiness))
    }

    return {
      lessonId: lesson.id,
      quality,
      previousEasiness: roundEase(previousEasiness),
      previousInterval,
      previousNextReview: lesson.srsNextReview,
      nextEasiness,
      nextInterval,
      nextReview: now + nextInterval * DAY_MS,
      easeDelta: roundEase(nextEasiness - previousEasiness)
    }
  }

  /** Schedule a transient review session for due approved lessons. */
  scheduleReviewSession(options: ProfessorReviewSessionOptions = {}): ProfessorReviewSession {
    const now = Date.now()
    const settings = this.reviewSettings()
    const approved = this.approvedLessonsForReview()
    const status = this.reviewStatusFromLessons(approved, settings, now)
    const readyForPeriodic = !status.periodicReadyAt || now >= status.periodicReadyAt
    const due = approved
      .filter((lesson) => this.isLessonDue(lesson, now))
      .sort((a, b) => this.reviewSortValue(a) - this.reviewSortValue(b))

    const lessons =
      settings.enabled && (options.force || readyForPeriodic)
        ? due.slice(0, settings.sessionSize).map((lesson) => this.reviewCard(lesson, now))
        : []

    return {
      id: ulid(),
      scheduledAt: now,
      lessons,
      dueCount: status.dueCount,
      nextReviewStart: status.nextReviewStart,
      nextReviewEnd: status.nextReviewEnd
    }
  }

  /** Record one lesson's review feedback and update its SRS state. */
  recordReviewResult(
    lessonId: string,
    quality: ProfessorReviewQuality,
    timeTaken = 0
  ): ProfessorReviewResult {
    assertQuality(quality)
    const lesson = this.getLesson(lessonId)
    if (!lesson) throw new Error(`Lesson not found: ${lessonId}`)
    if (lesson.approvalStatus !== 'approved') {
      throw new Error('Only approved lessons can be reviewed.')
    }

    const d = getDb()
    const now = Date.now()
    const schedule = this.calculateNextReview(lesson, quality, now)
    const review: ProfessorLessonReview = {
      id: ulid(),
      lessonId,
      quality,
      timeTaken: Math.max(0, Math.round(timeTaken)),
      createdAt: now
    }

    d.transaction(() => {
      d.prepare(
        `INSERT INTO lesson_reviews (id, lessonId, quality, timeTaken, createdAt)
         VALUES (@id, @lessonId, @quality, @timeTaken, @createdAt)`
      ).run(review)
      d.prepare(
        `UPDATE lessons
            SET srsEasiness = @nextEasiness,
                srsInterval = @nextInterval,
                srsNextReview = @nextReview,
                updatedAt = @updatedAt
          WHERE id = @lessonId`
      ).run({
        lessonId,
        nextEasiness: schedule.nextEasiness,
        nextInterval: schedule.nextInterval,
        nextReview: schedule.nextReview,
        updatedAt: now
      })
    })()

    const updated = this.getLesson(lessonId)
    if (!updated) throw new Error(`Lesson not found after review: ${lessonId}`)
    this.notifyChanged()
    return { review, lesson: updated, schedule }
  }

  /** Current review queue status for the active project/global scope. */
  getReviewStatus(): ProfessorReviewStatus {
    return this.reviewStatusFromLessons(this.approvedLessonsForReview(), this.reviewSettings())
  }

  /** Delete a lesson by id. Returns whether a row was removed. */
  deleteLesson(id: string): boolean {
    const info = getDb().prepare('DELETE FROM lessons WHERE id = ?').run(id)
    if (info.changes > 0) {
      const rules = readGuidanceRules()
      if (id in rules) {
        const next = { ...rules }
        delete next[id]
        settingsService.set('agents.guidanceRules', next)
        this.syncClaudeMdGuidance(next)
      }
      this.notifyChanged()
    }
    return info.changes > 0
  }

  private syncClaudeMdGuidance(rules: ProfessorGuidanceRules): void {
    const file = guidanceFilePath()
    const section = renderManagedGuidanceSection(rules)
    if (!file) return
    if (!section && !fs.existsSync(file)) return

    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
    const next = upsertManagedGuidanceSection(raw, section)
    if (next === raw) return

    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, next ? `${next.trimEnd()}\n` : '', 'utf-8')
  }

  private reviewSettings(): { enabled: boolean; frequencyHours: number; sessionSize: number } {
    const enabled = settingsService.get('professor.reviews.enabled')
    const frequencyHours = settingsService.get('professor.reviews.frequencyHours')
    const sessionSize = settingsService.get('professor.reviews.sessionSize')
    return {
      enabled,
      frequencyHours: Math.max(1, Math.round(frequencyHours)),
      sessionSize: Math.max(1, Math.round(sessionSize))
    }
  }

  private approvedLessonsForReview(): ProfessorLesson[] {
    return this.listLessons({ approvalStatus: 'approved' })
  }

  private isLessonDue(lesson: ProfessorLesson, now: number): boolean {
    return lesson.srsNextReview === null || lesson.srsNextReview <= now
  }

  private reviewSortValue(lesson: ProfessorLesson): number {
    const priorityRank = { high: 0, medium: 1, low: 2 } satisfies Record<
      ProfessorLessonPriority,
      number
    >
    const nextReview = lesson.srsNextReview ?? lesson.createdAt
    return nextReview * 10 + priorityRank[lesson.priority]
  }

  private reviewCard(lesson: ProfessorLesson, now: number): ProfessorReviewCard {
    return {
      lesson,
      previews: Object.fromEntries(
        PROFESSOR_REVIEW_QUALITIES.map((quality) => [
          quality,
          this.calculateNextReview(lesson, quality, now)
        ])
      ) as Record<ProfessorReviewQuality, ProfessorSrsSchedule>
    }
  }

  private lastReviewAt(): number | null {
    const row = getDb()
      .prepare('SELECT MAX(createdAt) AS lastReviewAt FROM lesson_reviews')
      .get() as { lastReviewAt: number | null } | undefined
    return row?.lastReviewAt ?? null
  }

  private reviewStatusFromLessons(
    lessons: ProfessorLesson[],
    settings: { enabled: boolean; frequencyHours: number; sessionSize: number },
    now = Date.now()
  ): ProfessorReviewStatus {
    const reviewTimes = lessons.map((lesson) => lesson.srsNextReview ?? lesson.createdAt)
    const dueCount = lessons.filter((lesson) => this.isLessonDue(lesson, now)).length
    const futureReviewTimes = reviewTimes.filter((time) => time > now)
    const lastReviewAt = this.lastReviewAt()
    const periodicReadyAt =
      settings.enabled && dueCount > 0
        ? lastReviewAt === null
          ? now
          : lastReviewAt + settings.frequencyHours * HOUR_MS
        : null

    return {
      enabled: settings.enabled,
      dueCount,
      nextReviewStart: reviewTimes.length ? Math.min(...reviewTimes) : null,
      nextReviewEnd: reviewTimes.length ? Math.max(...reviewTimes) : null,
      nextReviewAt:
        dueCount > 0 ? now : futureReviewTimes.length ? Math.min(...futureReviewTimes) : null,
      periodicReadyAt,
      frequencyHours: settings.frequencyHours,
      sessionSize: settings.sessionSize
    }
  }

  /**
   * Return approved lessons that are likely relevant to the current file,
   * terminal command, or topic. This is intentionally local/deterministic so the
   * Professor can surface tips while the user works without blocking on a model.
   */
  findContextualLessons(
    input: ProfessorContextualLessonQuery = {}
  ): ProfessorContextualLessonMatch[] {
    const hasContext = !!(
      normalizeFileExt(input.fileExt) ||
      normalizeText(input.command) ||
      normalizeText(input.topic)
    )
    if (!hasContext) return []

    const minConfidence = clamp01(input.minConfidence ?? DEFAULT_CONTEXTUAL_MIN_CONFIDENCE)
    const limit = contextualLimit(input.limit)
    return this.listLessons({ approvalStatus: 'approved', scope: 'all' })
      .map((lesson) => scoreContextualLesson(lesson, input))
      .filter(
        (match): match is ProfessorContextualLessonMatch =>
          !!match && match.confidence >= minConfidence
      )
      .sort((a, b) => {
        if (b.confidence !== a.confidence) return b.confidence - a.confidence
        return priorityRank(b.lesson.priority) - priorityRank(a.lesson.priority)
      })
      .slice(0, limit)
  }

  private notifyChanged(): void {
    broadcast(PROFESSOR_CHANGED_CHANNEL)
  }
}

/** Shared singleton. */
export const professorService = new ProfessorService()
