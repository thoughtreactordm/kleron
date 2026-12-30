import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

// The `onboarding.completed` settings flag decides whether the wizard auto-opens. This store only
// holds the in-session open/close state, per-step validity and the selections a step wants
// persisted on completion.

export const useOnboardingStore = defineStore('onboarding', () => {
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
