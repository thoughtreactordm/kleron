import { watch } from 'vue'
import { useCommandRegistry } from './useCommandRegistry'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWidgetStore } from '@renderer/stores/widgets'
import { widgetHasPanelSurface } from '@shared/widgets'

/**
 * Command-palette entries for panel-capable widgets (WS3-5). Seeded per enabled
 * widget rather than from the generic `PANEL_METADATA.widget` kind (a single
 * "Focus Widget Panel" would be meaningless — see panel-widgets-api-design Q2).
 *
 * Registrations are additive and idempotent: `registerCommand` updates a command
 * in place, so re-running as widgets load/enable is safe. A widget later disabled
 * keeps its entry, but `openWidgetPanel` degrades to the panel's empty state.
 */
export function useWidgetCommands(): void {
  const { registerCommand } = useCommandRegistry()
  const layout = useLayoutStore()
  const widgetStore = useWidgetStore()

  watch(
    () =>
      widgetStore.activeWidgets
        .filter((w) => widgetHasPanelSurface(w.manifest))
        .map((w) => w.manifest.id),
    () => {
      for (const w of widgetStore.activeWidgets) {
        if (!widgetHasPanelSurface(w.manifest)) continue
        const id = w.manifest.id
        registerCommand(
          {
            id: `panel:open-widget-${id}`,
            label: `Open ${w.manifest.panel?.title ?? w.manifest.name} Widget`,
            category: 'Panels',
            icon: w.manifest.icon
          },
          () => layout.openWidgetPanel(id)
        )
      }
    },
    { immediate: true }
  )
}
