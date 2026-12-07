import { watch } from 'vue'
import { useCommandRegistry } from '../useCommandRegistry'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useSettingsStore } from '@renderer/stores/settings'
import { WIDGET_PANEL_COMMAND_PREFIX } from '@shared/commands'
import { widgetHasPanelSurface } from '@shared/widgets'
import { useWidgetCreation } from '../useWidgetCreation'

/**
 * Command-palette entries for widgets.
 *
 * One "Open … Widget" entry per enabled, panel-capable widget (WS3-5), seeded
 * per widget rather than from the generic `PANEL_METADATA.widget` kind (a single
 * "Focus Widget Panel" would be meaningless — see panel-widgets-api-design Q2).
 * The list follows the registry: a widget that is turned off, uninstalled or
 * reloaded away loses its entry. `commandPanelId` maps these ids to the
 * `widget` panel kind, so they hide while widget panels are turned off.
 *
 * Also wires the static `widgets:reload`, `widgets:open-folder`, `widgets:new`
 * and `widgets:toggle-dev-mode` commands.
 */
export function useWidgetCommands(): void {
  const { registerAction, registerCommand, unregisterCommand } = useCommandRegistry()
  const layout = useLayoutStore()
  const widgetStore = useWidgetStore()

  registerAction('widgets:reload', () => void widgetStore.reloadExternalWidgets())
  registerAction('widgets:open-folder', () => void widgetStore.openWidgetsFolder())
  registerAction('widgets:new', useWidgetCreation().newWidget)
  registerAction('widgets:toggle-dev-mode', () => {
    const settings = useSettingsStore()
    settings.set('widgets.devMode', !settings.get('widgets.devMode'))
  })

  let registered = new Set<string>()

  watch(
    () =>
      widgetStore.allWidgets
        .filter((w) => widgetStore.isWidgetEnabled(w.manifest.id))
        .filter((w) => widgetHasPanelSurface(w.manifest))
        .map((w) => ({
          id: w.manifest.id,
          label: w.manifest.panel?.title ?? w.manifest.name,
          icon: w.manifest.icon
        })),
    (entries) => {
      const next = new Set<string>()
      for (const { id, label, icon } of entries) {
        const commandId = `${WIDGET_PANEL_COMMAND_PREFIX}${id}`
        next.add(commandId)
        registerCommand(
          { id: commandId, label: `Open ${label} Widget`, category: 'Panels', icon },
          () => layout.openWidgetPanel(id)
        )
      }
      for (const commandId of registered) {
        if (!next.has(commandId)) unregisterCommand(commandId)
      }
      registered = next
    },
    { immediate: true, deep: true }
  )
}
