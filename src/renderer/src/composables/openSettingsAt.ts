import { atHub } from '@renderer/composables/hubState'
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
 * element id in the section) when given. With `item`, the section's collection
 * opens that row and scrolls the setting `key` in it into view. Settings live in the Dockview
 * panel while a space is showing; in the Hub the grid is hidden (or there is
 * none), so they open in the right-side slideover. Until an experience mode is
 * picked, both route to the onboarding wizard.
 */
export function openSettingsAt(target: {
  section?: SettingsSectionId
  query?: string
  anchor?: string
  item?: string
  key?: string
}): void {
  if (!useOnboardingStore().requireMode()) return
  const settingsNavigation = useSettingsNavigationStore()
  if (target.section) settingsNavigation.requestSection(target.section)
  if (target.query) settingsNavigation.requestQuery(target.query)
  if (target.anchor) settingsNavigation.requestAnchor(target.anchor)
  if (target.section && target.item) {
    settingsNavigation.requestItem({ section: target.section, item: target.item, key: target.key })
  }
  if (useAppStore().currentProject && !atHub.value) useLayoutStore().ensurePanel('settings')
  else settingsNavigation.open()
}
