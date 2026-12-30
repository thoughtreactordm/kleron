import { useCommandRegistry } from '../useCommandRegistry'
import { useSpacesStrip } from '../useSpacesStrip'
import { useOnboardingStore } from '@renderer/stores/onboarding'

// Wires the palette commands `onboarding:start` (re-open inline first-run setup in the Hub) and
// `onboarding:feature-tour` (re-run the spotlight tour).

export function useOnboardingCommands(): void {
  const onboarding = useOnboardingStore()
  const spacesStrip = useSpacesStrip()
  const { registerAction } = useCommandRegistry()

  registerAction('onboarding:start', () => {
    spacesStrip.goHub()
    onboarding.open()
  })

  registerAction('onboarding:feature-tour', () => {
    onboarding.startTour()
  })
}
