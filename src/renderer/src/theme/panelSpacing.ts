import { useSettingsStore } from '@renderer/stores/settings'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'

/**
 * Writes the preset's gap as the `shape.panelGap` theme override. Spaced mode derives from that
 * value, so there is no other state to keep in step and the layout follows live.
 */
export async function setPanelSpacing(id: PanelSpacing): Promise<void> {
  const preset = PANEL_SPACINGS.find((p) => p.id === id)
  if (!preset) return
  const settings = useSettingsStore()
  await settings.set(
    'theme.overrides',
    { ...settings.get('theme.overrides'), 'shape.panelGap': `${preset.px}px` },
    { errorTitle: `Couldn't set panel spacing to ${preset.label}` }
  )
}
