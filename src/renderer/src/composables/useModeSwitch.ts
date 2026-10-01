import { EXPERIENCE_MODE_COPY, type ExperienceMode } from '@shared/settings/schema'
import { useSettingsStore } from '@renderer/stores/settings'
import ExperienceModeSwitchModal from '@renderer/components/settings/ExperienceModeSwitchModal.vue'

/**
 * Experience-mode switching after onboarding (WS24-6). Every switch goes
 * through the summary modal, mounted at the UApp root so the palette and the
 * settings slideover can both open it.
 */
export function useModeSwitch(): {
  requestModeSwitch: (to: ExperienceMode) => Promise<boolean>
} {
  const settingsStore = useSettingsStore()
  const overlay = useOverlay()

  /** Show the switch summary for `to`; resolves true once the switch is applied. */
  async function requestModeSwitch(to: ExperienceMode): Promise<boolean> {
    if (settingsStore.mode === to) {
      useToast().add({
        title: `Already in ${EXPERIENCE_MODE_COPY[to].label}`,
        icon: EXPERIENCE_MODE_COPY[to].icon,
        color: 'neutral'
      })
      return false
    }
    const switched = await overlay
      .create(ExperienceModeSwitchModal, { destroyOnClose: true, props: { to } })
      .open()
    return switched === true
  }

  return { requestModeSwitch }
}
