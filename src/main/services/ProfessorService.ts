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
  type ProfessorLesson,
  type ProfessorLessonType,
  type ProfessorLessonPriority,
  type ProfessorApprovalStatus,
  type ProfessorLessonCreate,
  type ProfessorLessonUpdate,
  type ProfessorLessonFilter,
  type ProfessorLessonReview,
  type ProfessorReviewQuality,
  type ProfessorSrsSchedule,
  type ProfessorReviewCard,
  type ProfessorReviewSession,
  type ProfessorReviewSessionOptions,
  type ProfessorReviewResult,
  type ProfessorReviewStatus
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

function roundEase(value: number): number {
  return Math.round(value * 100) / 100
}

function assertQuality(quality: number): asserts quality is ProfessorReviewQuality {
  if (!Number.isInteger(quality) || quality < 0 || quality > 5) {
    throw new Error('Review quality must be an integer from 0 to 5.')
  }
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
    return lesson
  }

  /** Flip a lesson to `approved`. Returns the updated lesson. */
  approveLesson(id: string): ProfessorLesson {
    return this.updateLesson(id, { approvalStatus: 'approved' })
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
    if (info.changes > 0) this.notifyChanged()
    return info.changes > 0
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

  private notifyChanged(): void {
    broadcast(PROFESSOR_CHANGED_CHANNEL)
  }
}

/** Shared singleton. */
export const professorService = new ProfessorService()
