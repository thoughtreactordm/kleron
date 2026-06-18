import { useCommandRegistry } from './useCommandRegistry'
import { useOnboardingStore } from '@renderer/stores/onboarding'

// ---------------------------------------------------------------------------
// Onboarding commands
// ---------------------------------------------------------------------------
// Wires the palette command `onboarding:start` to (re)open the onboarding
// wizard. The wizard works in any app state (welcome or project open).
// ---------------------------------------------------------------------------

export function useOnboardingCommands(): void {
  const onboarding = useOnboardingStore()
  const { registerAction } = useCommandRegistry()

  registerAction('onboarding:start', () => {
    onboarding.open()
  })
}
