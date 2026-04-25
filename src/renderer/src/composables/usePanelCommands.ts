import { PANEL_METADATA } from '@shared/panels'
import { useLayoutStore } from '@renderer/stores/layout'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useCommandRegistry } from './useCommandRegistry'

/**
 * Registers all panel toggle, focus, and layout preset commands
 * with the shared command registry. Call once from App.vue on mount.
 */
export function usePanelCommands(): void {
  const layoutStore = useLayoutStore()
  const { registerAction } = useCommandRegistry()

  const panelIds = Object.keys(PANEL_METADATA)

  for (const id of panelIds) {
    registerAction(`view:${id}`, () => layoutStore.togglePanel(id))

    // Focus commands — wire actions for palette-only seeds (panel:focus-*)
    registerAction(`panel:focus-${id}`, () => layoutStore.focusPanel(id))
  }

  // Preset switching commands
  const presets: LayoutPresetName[] = ['Planning', 'Building', 'Debugging', 'Review']
  for (const name of presets) {
    registerAction(`layout:preset-${name.toLowerCase()}`, () => layoutStore.applyPreset(name))
  }
}
