// ---------------------------------------------------------------------------
// Professor renderer store (WS5-1 / Professor P1)
// ---------------------------------------------------------------------------
// Single source of truth for the Professor lesson store on the renderer side.
// Fetches lessons over IPC, subscribes to the `professor:changed` broadcast
// (debounced refetch), and exposes mutations the panel drives. The ProfessorPanel
// consumes this store rather than touching `window.api.professor*` directly.
//
// Lessons live in a GLOBAL store; `projectId` (resolved in the main process)
// scopes them. The store always lists scope:"all" — the active project's lessons
// plus global ones — which is what the panel surfaces.
// ---------------------------------------------------------------------------

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import {
  PROFESSOR_LESSON_TYPES,
  type ProfessorLesson,
  type ProfessorLessonType,
  type ProfessorLessonCreate,
  type ProfessorLessonUpdate,
  type ProfessorGuidanceTarget,
  type ProfessorGuidanceInjectionResult,
  type ProfessorReviewQuality,
  type ProfessorReviewResult,
  type ProfessorReviewSession,
  type ProfessorReviewStatus,
  type ProfessorContextualLessonQuery,
  type ProfessorContextualLessonMatch,
  type ProfessorContextualTip
} from '@shared/professor'

/** Debounce window for coalescing watcher events into a single refetch. */
const REFRESH_DEBOUNCE_MS = 150

/** A grouped bucket of lessons for one type, for the panel's Active Lessons view. */
export interface ProfessorTypeGroup {
  type: ProfessorLessonType
  lessons: ProfessorLesson[]
}

export interface ProfessorTipRecordResult {
  tip: ProfessorContextualTip
  isNew: boolean
}

const MAX_CONTEXTUAL_TIPS = 30

function contextualTipId(lessonId: string, context: ProfessorContextualTip['context']): string {
  return `professor-tip:${lessonId}:${context.type}:${context.label}`
}

export const useProfessorStore = defineStore('professor', () => {
  // ── state ────────────────────────────────────────────────────────────────────
  const lessons = ref<ProfessorLesson[]>([])
  const contextualTips = ref<ProfessorContextualTip[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  const reviewStatus = ref<ProfessorReviewStatus | null>(null)
  const reviewSession = ref<ProfessorReviewSession | null>(null)
  const reviewQualityByLessonId = ref<Record<string, ProfessorReviewQuality>>({})
  const reviewStartedAt = ref<number | null>(null)
  const reviewSummary = ref<ProfessorReviewResult[]>([])
  const reviewLoading = ref(false)

  /** The lesson currently open in the inline editor (null = editor closed). */
  const selectedId = ref<string | null>(null)

  let unsubscribe: (() => void) | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  // ── getters ──────────────────────────────────────────────────────────────────
  const pendingLessons = computed(() => lessons.value.filter((l) => l.approvalStatus === 'pending'))
  const approvedLessons = computed(() =>
    lessons.value.filter((l) => l.approvalStatus === 'approved')
  )
  const pendingCount = computed(() => pendingLessons.value.length)

  /** Approved lessons grouped by type, in canonical type order; empty groups dropped. */
  const lessonsByType = computed<ProfessorTypeGroup[]>(() =>
    PROFESSOR_LESSON_TYPES.map((type) => ({
      type,
      lessons: approvedLessons.value.filter((l) => l.type === type)
    })).filter((g) => g.lessons.length > 0)
  )

  const hasData = computed(() => lessons.value.length > 0)
  const hasContextualTips = computed(() => contextualTips.value.length > 0)
  const recentContextualTips = computed(() => contextualTips.value.slice(0, 8))

  const selectedLesson = computed(
    () => lessons.value.find((l) => l.id === selectedId.value) ?? null
  )

  const reviewDueCount = computed(() => reviewStatus.value?.dueCount ?? 0)
  const hasReviewSession = computed(() => (reviewSession.value?.lessons.length ?? 0) > 0)
  const canFinishReview = computed(() => {
    const session = reviewSession.value
    if (!session || session.lessons.length === 0) return false
    return session.lessons.every(
      (card) => reviewQualityByLessonId.value[card.lesson.id] !== undefined
    )
  })

  // ── actions ────────────────────────────────────────────────────────────────────
  /** Initial fetch (replaces state wholesale; surfaces errors). */
  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      lessons.value = await window.api.professorListLessons()
      reviewStatus.value = await window.api.professorReviewStatus()
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    } finally {
      loading.value = false
    }
  }

  /** Watcher-triggered refetch — silent, keeps current state on failure. */
  async function refresh(): Promise<void> {
    try {
      lessons.value = await window.api.professorListLessons()
      reviewStatus.value = await window.api.professorReviewStatus()
    } catch {
      // Silent — the next watcher event will retry.
    }
  }

  /** Create a lesson from the panel editor (approved by default). */
  async function createLesson(input: ProfessorLessonCreate): Promise<ProfessorLesson> {
    const lesson = await window.api.professorCreateLesson(input)
    await refresh()
    return lesson
  }

  /** Patch a lesson. */
  async function updateLesson(id: string, patch: ProfessorLessonUpdate): Promise<ProfessorLesson> {
    const lesson = await window.api.professorUpdateLesson(id, patch)
    await refresh()
    return lesson
  }

  /** Approve a pending lesson. */
  async function approveLesson(id: string): Promise<ProfessorLesson> {
    const lesson = await window.api.professorApproveLesson(id)
    await refresh()
    return lesson
  }

  /** Approve a pending correction and inject its durable agent guidance. */
  async function approveCorrectionGuidance(
    id: string,
    target: ProfessorGuidanceTarget
  ): Promise<ProfessorGuidanceInjectionResult> {
    const result = await window.api.professorApproveCorrectionGuidance(id, target)
    await refresh()
    return result
  }

  /** Withdraw an approved correction from durable guidance and move it pending. */
  async function withdrawCorrectionGuidance(id: string): Promise<ProfessorLesson | null> {
    const lesson = await window.api.professorWithdrawCorrectionGuidance(id)
    await refresh()
    return lesson
  }

  /** Delete a lesson. */
  async function deleteLesson(id: string): Promise<boolean> {
    const ok = await window.api.professorDeleteLesson(id)
    if (selectedId.value === id) selectedId.value = null
    await refresh()
    return ok
  }

  /** Load just the compact review status. */
  async function loadReviewStatus(): Promise<void> {
    reviewStatus.value = await window.api.professorReviewStatus()
  }

  /** Start an on-demand review session from currently due approved lessons. */
  async function startReviewSession(force = true): Promise<ProfessorReviewSession> {
    reviewLoading.value = true
    try {
      const session = await window.api.professorScheduleReviewSession({ force })
      reviewSession.value = session
      reviewStartedAt.value = Date.now()
      reviewSummary.value = []
      reviewQualityByLessonId.value = Object.fromEntries(
        session.lessons.map((card) => [card.lesson.id, 3 as ProfessorReviewQuality])
      ) as Record<string, ProfessorReviewQuality>
      await loadReviewStatus()
      return session
    } finally {
      reviewLoading.value = false
    }
  }

  function setReviewQuality(lessonId: string, quality: ProfessorReviewQuality): void {
    reviewQualityByLessonId.value = { ...reviewQualityByLessonId.value, [lessonId]: quality }
  }

  /** Persist the current session's quality scores and show a short summary. */
  async function finishReviewSession(): Promise<ProfessorReviewResult[]> {
    const session = reviewSession.value
    if (!session || !canFinishReview.value) return []
    reviewLoading.value = true
    try {
      const startedAt = reviewStartedAt.value ?? Date.now()
      const elapsed = Math.max(0, Date.now() - startedAt)
      const timeTaken = Math.round(elapsed / Math.max(1, session.lessons.length))
      const results: ProfessorReviewResult[] = []
      for (const card of session.lessons) {
        const quality = reviewQualityByLessonId.value[card.lesson.id]
        if (quality === undefined) continue
        results.push(
          await window.api.professorRecordReviewResult({
            lessonId: card.lesson.id,
            quality,
            timeTaken
          })
        )
      }
      reviewSummary.value = results
      reviewSession.value = null
      reviewQualityByLessonId.value = {}
      reviewStartedAt.value = null
      await refresh()
      return results
    } finally {
      reviewLoading.value = false
    }
  }

  function cancelReviewSession(): void {
    reviewSession.value = null
    reviewQualityByLessonId.value = {}
    reviewStartedAt.value = null
  }

  /** Read-only contextual lookup used by ambient UI and agent-facing tools. */
  async function findContextualLessons(
    input: ProfessorContextualLessonQuery
  ): Promise<ProfessorContextualLessonMatch[]> {
    return window.api.professorFindContextualLessons(input)
  }

  /** Log a surfaced contextual tip. Existing lesson/context pairs are not duplicated. */
  function recordContextualTip(
    match: ProfessorContextualLessonMatch,
    context: ProfessorContextualTip['context']
  ): ProfessorTipRecordResult {
    const id = contextualTipId(match.lesson.id, context)
    const existing = contextualTips.value.find((tip) => tip.id === id)
    if (existing) {
      existing.lesson = match.lesson
      existing.confidence = match.confidence
      existing.reasons = match.reasons
      existing.matchedTerms = match.matchedTerms
      return { tip: existing, isNew: false }
    }

    const tip: ProfessorContextualTip = {
      id,
      lessonId: match.lesson.id,
      lesson: match.lesson,
      confidence: match.confidence,
      reasons: match.reasons,
      matchedTerms: match.matchedTerms,
      context,
      dismissed: false,
      createdAt: Date.now()
    }
    contextualTips.value.unshift(tip)
    if (contextualTips.value.length > MAX_CONTEXTUAL_TIPS) {
      contextualTips.value.splice(MAX_CONTEXTUAL_TIPS)
    }
    return { tip, isNew: true }
  }

  function dismissContextualTip(id: string): void {
    const tip = contextualTips.value.find((t) => t.id === id)
    if (tip) tip.dismissed = true
  }

  // ── selection / editor ──────────────────────────────────────────────────────
  function select(id: string | null): void {
    selectedId.value = id
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────────
  /** Load lessons and subscribe to the change watcher (idempotent). */
  async function init(): Promise<void> {
    await load()
    if (!unsubscribe) {
      unsubscribe = window.api.onProfessorChanged(() => {
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          void refresh()
        }, REFRESH_DEBOUNCE_MS)
      })
    }
  }

  // ── project lifecycle ───────────────────────────────────────────────────────
  // PROJECT-SCOPED: lessons live in a global store but the main process filters
  // them by the active project's `projectId` (see the header note), and the
  // review/contextual-tip state is per-session. A switch changes the resolved
  // scope, so clear A's data on close and re-fetch B's on open when the store is
  // live. Clearing (not just re-scoping) avoids A's lessons flashing before B's
  // fetch returns.
  /** Reset lesson + review state to the cold-start baseline. */
  function resetForProjectSwitch(): void {
    lessons.value = []
    contextualTips.value = []
    reviewStatus.value = null
    reviewSession.value = null
    reviewQualityByLessonId.value = {}
    reviewStartedAt.value = null
    reviewSummary.value = []
    selectedId.value = null
    error.value = null
  }

  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    resetForProjectSwitch()
  })
  lifecycle.onProjectOpen(() => {
    // Re-fetch for the new project's scope only when the panel is subscribed.
    if (unsubscribe) void refresh()
  })

  /** Drop the watcher subscription and any pending debounce. */
  function teardown(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    // state
    lessons,
    contextualTips,
    loading,
    error,
    reviewStatus,
    reviewSession,
    reviewQualityByLessonId,
    reviewStartedAt,
    reviewSummary,
    reviewLoading,
    selectedId,
    // getters
    pendingLessons,
    approvedLessons,
    pendingCount,
    lessonsByType,
    hasData,
    hasContextualTips,
    recentContextualTips,
    selectedLesson,
    reviewDueCount,
    hasReviewSession,
    canFinishReview,
    // actions
    load,
    refresh,
    createLesson,
    updateLesson,
    approveLesson,
    approveCorrectionGuidance,
    withdrawCorrectionGuidance,
    deleteLesson,
    loadReviewStatus,
    startReviewSession,
    setReviewQuality,
    finishReviewSession,
    cancelReviewSession,
    findContextualLessons,
    recordContextualTip,
    dismissContextualTip,
    select,
    init,
    teardown
  }
})
