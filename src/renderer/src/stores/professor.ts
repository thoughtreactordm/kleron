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
import {
  PROFESSOR_LESSON_TYPES,
  type ProfessorLesson,
  type ProfessorLessonType,
  type ProfessorLessonCreate,
  type ProfessorLessonUpdate,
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

  // ── actions ────────────────────────────────────────────────────────────────────
  /** Initial fetch (replaces state wholesale; surfaces errors). */
  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      lessons.value = await window.api.professorListLessons()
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

  /** Delete a lesson. */
  async function deleteLesson(id: string): Promise<boolean> {
    const ok = await window.api.professorDeleteLesson(id)
    if (selectedId.value === id) selectedId.value = null
    await refresh()
    return ok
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
    // actions
    load,
    refresh,
    createLesson,
    updateLesson,
    approveLesson,
    deleteLesson,
    findContextualLessons,
    recordContextualTip,
    dismissContextualTip,
    select,
    init,
    teardown
  }
})
