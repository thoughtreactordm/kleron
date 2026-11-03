import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import {
  useSettingsNavigationStore,
  type SettingsSectionId
} from '@renderer/stores/settingsNavigation'

// Kept apart from usePanelCommands so stores can import it statically: that
// module pulls in the command registry and .vue modals (useModeSwitch), which
// node-only unit tests that load the stores cannot transform.

/**
 * Open Settings at a section and/or search query, scrolled to `anchor` (an
 * element id in the section) when given. Settings live in the Dockview
 * panel when a project is open, but the panel can't mount on the welcome screen —
 * there, fall back to the right-side slideover. Until an experience mode is
 * picked, both route to the onboarding wizard.
 */
export function openSettingsAt(target: {
  section?: SettingsSectionId
  query?: string
  anchor?: string
}): void {
  if (!useOnboardingStore().requireMode()) return
  const settingsNavigation = useSettingsNavigationStore()
  if (target.section) settingsNavigation.requestSection(target.section)
  if (target.query) settingsNavigation.requestQuery(target.query)
  if (target.anchor) settingsNavigation.requestAnchor(target.anchor)
  if (useAppStore().currentProject) useLayoutStore().ensurePanel('settings')
  else settingsNavigation.open()
}
