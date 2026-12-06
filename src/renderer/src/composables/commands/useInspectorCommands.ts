import { useCommandRegistry } from '../useCommandRegistry'
import { openInspector } from '../useInspectorPanel'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useLayoutStore } from '@renderer/stores/layout'

/**
 * The inspector's palette entries (WS3-16, spec-widget-sdk-inspectors §4.2).
 * "Open Inspector…" opens a new inspector on its type picker; "Inspect Type…"
 * opens the palette on the model's types. `commandPanelId` maps both to the
 * `inspector` panel, so they hide while `panels.enabled.inspector` is off.
 */
export function useInspectorCommands(): void {
  const palette = useCommandPaletteStore()
  const layout = useLayoutStore()
  const { registerAction } = useCommandRegistry()

  registerAction('inspector:open', () => {
    openInspector({ view: 'table' })
  })

  registerAction('inspector:inspect-type', () => {
    // The shortcut still fires while inspectors are off; this says so.
    if (!layout.guardPanel('inspector')) return
    palette.open('inspector')
  })
}
