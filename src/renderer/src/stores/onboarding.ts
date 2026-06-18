import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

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
    return stepValidity[key] !== false
  }

  return {
    isOpen,
    pendingDefaultModel,
    open,
    close,
    setStepValid,
    isStepValid,
    isTourActive,
    startTour,
    endTour
  }
})
