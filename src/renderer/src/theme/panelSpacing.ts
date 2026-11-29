import { useSettingsStore } from '@renderer/stores/settings'
import { PANEL_SPACINGS, type PanelSpacing } from '@shared/theme/spacing'

/**
 * Apply a Panel spacing preset by writing its gap as the `shape.panelGap`
 * theme override. Spaced mode is derived from that value (spec S2), so there
 * is no other state to keep in step, and the layout follows live.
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
