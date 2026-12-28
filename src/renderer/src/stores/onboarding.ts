import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import type { ExperienceMode } from '@shared/settings/schema'
import { useSettingsStore } from './settings'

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

  function setStepValid(key: string, valid: boolean): void {
    stepValidity[key] = valid
  }

  /** Whether a step allows proceeding (defaults to true until a step blocks it). */
  function isStepValid(key: string): boolean {
    if (key === 'mode') return pendingMode.value !== null
    return stepValidity[key] !== false
  }

  /**
   * The gate: true once an experience mode is picked. Until then it opens the wizard and returns
   * false, so project opens and Settings route there instead.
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
