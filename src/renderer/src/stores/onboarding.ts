import { defineStore } from 'pinia'
import { ref } from 'vue'

// ---------------------------------------------------------------------------
// Onboarding store
// ---------------------------------------------------------------------------
// Controls visibility of the first-run onboarding wizard. The `onboarding.
// completed` settings flag is the source of truth for *whether* the wizard
// auto-opens; this store only drives the in-session open/close state so the
// wizard can be triggered from app init, the command palette, and settings.
// ---------------------------------------------------------------------------

export const useOnboardingStore = defineStore('onboarding', () => {
  /** Whether the onboarding wizard is currently open. */
  const isOpen = ref(false)

  function open(): void {
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  return { isOpen, open, close }
})
