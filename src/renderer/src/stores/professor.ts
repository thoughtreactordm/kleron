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
  type ProfessorGuidanceTarget,
  type ProfessorGuidanceInjectionResult
} from '@shared/professor'

/** Debounce window for coalescing watcher events into a single refetch. */
const REFRESH_DEBOUNCE_MS = 150

/** A grouped bucket of lessons for one type, for the panel's Active Lessons view. */
export interface ProfessorTypeGroup {
  type: ProfessorLessonType
  lessons: ProfessorLesson[]
}

export const useProfessorStore = defineStore('professor', () => {
  // ── state ────────────────────────────────────────────────────────────────────
  const lessons = ref<ProfessorLesson[]>([])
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
    loading,
    error,
    selectedId,
    // getters
    pendingLessons,
    approvedLessons,
    pendingCount,
    lessonsByType,
    hasData,
    selectedLesson,
    // actions
    load,
    refresh,
    createLesson,
    updateLesson,
    approveLesson,
    approveCorrectionGuidance,
    withdrawCorrectionGuidance,
    deleteLesson,
    select,
    init,
    teardown
  }
})
