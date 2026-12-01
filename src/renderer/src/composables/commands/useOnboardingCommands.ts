import { useCommandRegistry } from '../useCommandRegistry'
import { useOnboardingStore } from '@renderer/stores/onboarding'

// ---------------------------------------------------------------------------
// Onboarding commands
// ---------------------------------------------------------------------------
// Wires the palette commands `onboarding:start` (re-open the config wizard) and
// `onboarding:feature-tour` (re-run the spotlight tour). Both work in any app
// state (welcome or project open).
// ---------------------------------------------------------------------------

export function useOnboardingCommands(): void {
  const onboarding = useOnboardingStore()
  const { registerAction } = useCommandRegistry()

  registerAction('onboarding:start', () => {
    onboarding.open()
  })

  registerAction('onboarding:feature-tour', () => {
    onboarding.startTour()
  })
}
