import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import type { ExperienceMode } from '@shared/settings/schema'
import { useSettingsStore } from './settings'

// ---------------------------------------------------------------------------
// Onboarding store
// ---------------------------------------------------------------------------
// Controls visibility of the first-run onboarding wizard and coordinates the
// shared state steps need. The `onboarding.completed` settings flag is the
// source of truth for *whether* the wizard auto-opens; this store only drives
// the in-session open/close state plus per-step validity and any selections a
// step wants the wizard to persist on completion.
// ---------------------------------------------------------------------------

export const useOnboardingStore = defineStore('onboarding', () => {
  /** Whether the onboarding wizard is currently open. */
  const isOpen = ref(false)

  /**
   * Default model id a step (ModelCliStep) wants persisted to
   * `chat.defaultModel` when the wizard completes. Null leaves the setting as-is.
   */
  const pendingDefaultModel = ref<string | null>(null)

  /**
   * Mode picked in ExperienceModeStep. The wizard writes it to `experience.mode`
   * when that step is advanced, so the gate lifts even if later steps are dismissed.
   */
  const pendingMode = ref<ExperienceMode | null>(null)

  /**
   * Per-step gating. A step registers `false` to block the wizard's Next button.
   * Absent/true means the step does not block proceeding.
   */
  const stepValidity = reactive<Record<string, boolean>>({})

  /**
   * Whether the feature tour (spotlight/coachmark overlay) is running. Separate
   * from the config wizard — the tour overlays real UI and can run on its own.
   */
  const isTourActive = ref(false)

  function startTour(): void {
    isTourActive.value = true
  }

  function endTour(): void {
    isTourActive.value = false
  }

  function open(): void {
    // Reset transient wizard state on each (re)open so a prior run never leaks.
    pendingDefaultModel.value = null
    const mode = useSettingsStore().mode
    pendingMode.value = mode === 'unset' ? null : mode
    for (const key of Object.keys(stepValidity)) delete stepValidity[key]
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  /** Register whether a step currently allows proceeding (gates Next). */
  function setStepValid(key: string, valid: boolean): void {
    stepValidity[key] = valid
  }

  /** Whether a step allows proceeding (defaults to true until a step blocks it). */
  function isStepValid(key: string): boolean {
    if (key === 'mode') return pendingMode.value !== null
    return stepValidity[key] !== false
  }

  /**
   * The WS24 gate: true once an experience mode is picked. Until then it opens the
   * wizard and returns false, so project opens and Settings route there instead.
   */
  function requireMode(): boolean {
    if (useSettingsStore().mode !== 'unset') return true
    if (!isOpen.value) open()
    return false
  }

  return {
    isOpen,
    pendingDefaultModel,
    pendingMode,
    open,
    close,
    setStepValid,
    isStepValid,
    requireMode,
    isTourActive,
    startTour,
    endTour
  }
})
