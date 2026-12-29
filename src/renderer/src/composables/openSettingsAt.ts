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
 * Opens Settings at a section and/or query, scrolled to `anchor`; with `item`, opens that row and
 * scrolls setting `key` into view. In the Hub, or with no grid, it uses the right-side slideover,
 * not the panel. Before an experience mode is picked, both go to the onboarding wizard.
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

/** The Settings shortcut and button: the panel in a space, the slideover elsewhere. */
export function toggleSettings(): void {
  if (useAppStore().currentProject && !atHub.value) {
    const layout = useLayoutStore()
    if (!layout.isPanelOpen('settings') && !useOnboardingStore().requireMode()) return
    layout.togglePanel('settings')
  } else {
    useSettingsNavigationStore().toggle()
  }
}
