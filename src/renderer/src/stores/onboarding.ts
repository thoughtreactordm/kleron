import { defineStore } from 'pinia'
import { ref } from 'vue'
import { atHub } from '@renderer/composables/hubState'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'

// The `onboarding.completed` settings flag decides whether first-run setup auto-opens in the Hub.
// This store holds the in-session open/close state and any default model picked before finishing.

export const useOnboardingStore = defineStore('onboarding', () => {
  const isOpen = ref(false)

  /**
   * Default model id picked in HubFirstRun, persisted to `chat.defaultModel` on completion.
   * Null leaves the setting as-is.
   */
  const pendingDefaultModel = ref<string | null>(null)

  /**
   * Whether the feature tour (spotlight/coachmark overlay) is running. Separate from first-run
   * setup — the tour overlays real UI and can run on its own.
   */
  const isTourActive = ref(false)

  function startTour(): void {
    isTourActive.value = true
  }

  function endTour(): void {
    isTourActive.value = false
  }

  function open(): void {
    // Reset transient setup state on each (re)open so a prior run never leaks.
    pendingDefaultModel.value = null
    // HubFirstRun renders inline inside the Hub canvas — bring the Hub into view and close any
    // open side chat so setup owns the surface cleanly.
    useHubSideChat().close()
    atHub.value = true
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  return {
    isOpen,
    pendingDefaultModel,
    open,
    close,
    isTourActive,
    startTour,
    endTour
  }
})
