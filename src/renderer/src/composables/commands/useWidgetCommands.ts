import { watch } from 'vue'
import { useCommandRegistry } from '../useCommandRegistry'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useLayoutStore } from '@renderer/stores/layout'
import { registerWidgetChatOpener, useWidgetStore } from '@renderer/stores/widgets'
import { useSettingsStore } from '@renderer/stores/settings'
import { WIDGET_COMMAND_PREFIX, WIDGET_PANEL_COMMAND_PREFIX } from '@shared/commands'
import { widgetHasPanelSurface, type WidgetDevLink } from '@shared/widgets'

/**
 * Command-palette entries for widgets.
 *
 * 1. One "Open … Widget" entry per enabled, panel-capable widget (WS3-5), seeded
 *    per widget rather than from the generic `PANEL_METADATA.widget` kind (a
 *    single "Focus Widget Panel" would be meaningless — see
 *    panel-widgets-api-design Q2).
 * 2. One `<Widget Name>: <title>` entry per command declared in an enabled,
 *    approved `apiVersion: 3` widget's `manifest.commands` (WS55-2). Invoking
 *    focuses/opens the widget's panel if it has one and dispatches
 *    `host:command` to its `kleron.onCommand(id, cb)` handler.
 *
 * Both lists follow the registry: a widget that is turned off, revoked,
 * uninstalled, reloaded away, or belongs to a hidden space loses its entries.
 * `commandPanelId` maps these ids to the `widget` panel kind, so they hide
 * while widget panels are turned off.
 *
 * Also wires the static `widgets:reload`, `widgets:open-folder` and
 * `widgets:toggle-dev-mode` commands.
 */
export function useWidgetCommands(): void {
  const { registerAction, registerCommand, unregisterCommand } = useCommandRegistry()
  const layout = useLayoutStore()
  const widgetStore = useWidgetStore()
  const settings = useSettingsStore()

  registerWidgetChatOpener((convId, opts) => layout.openConversationPanel(convId, opts))

  registerAction('widgets:reload', () => void widgetStore.reloadExternalWidgets())
  registerAction('widgets:open-folder', () => void widgetStore.openWidgetsFolder())
  registerAction('widgets:toggle-dev-mode', () => {
    settings.set('widgets.devMode', !settings.get('widgets.devMode'))
  })

  // WS55-4: dev-mode-only palette commands for linking / unlinking live dev widgets.
  watch(
    () => settings.get('widgets.devMode') === true,
    (devModeOn) => {
      if (devModeOn) {
        registerCommand(
          {
            id: 'widgets:link-dev',
            label: 'Widgets: Link Dev Widget…',
            category: 'General',
            icon: 'i-lucide-link'
          },
          () => void openDevLinkModal(layout, widgetStore)
        )
        registerCommand(
          {
            id: 'widgets:unlink-dev',
            label: 'Widgets: Unlink Dev Widget…',
            category: 'General',
            icon: 'i-lucide-unlink'
          },
          () => void openDevUnlinkModal()
        )
      } else {
        unregisterCommand('widgets:link-dev')
        unregisterCommand('widgets:unlink-dev')
      }
    },
    { immediate: true }
  )

  let registeredPanels = new Set<string>()
  let registeredManifestCommands = new Set<string>()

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
      for (const commandId of registeredPanels) {
        if (!next.has(commandId)) unregisterCommand(commandId)
      }
      registeredPanels = next
    },
    { immediate: true, deep: true }
  )

  watch(
    () => {
      const currentSpace = shownSpaceId.value
      return widgetStore.allWidgets
        .filter(
          (w) =>
            (w.manifest.apiVersion ?? 0) >= 3 &&
            !w.approval &&
            w.status !== 'error' &&
            w.status !== 'suspended' &&
            widgetStore.isWidgetEnabled(w.manifest.id) &&
            (!w.project || w.project.spaceId === currentSpace) &&
            Array.isArray(w.manifest.commands) &&
            w.manifest.commands.length > 0
        )
        .flatMap((w) =>
          (w.manifest.commands ?? []).map((cmd) => ({
            widgetId: w.manifest.id,
            widgetName: w.manifest.name,
            hasPanel: widgetHasPanelSurface(w.manifest),
            commandId: cmd.id,
            title: cmd.title,
            icon: cmd.icon ?? w.manifest.icon
          }))
        )
    },
    (entries) => {
      const next = new Set<string>()
      for (const entry of entries) {
        const paletteId = `${WIDGET_COMMAND_PREFIX}${entry.widgetId}:${entry.commandId}`
        next.add(paletteId)
        registerCommand(
          {
            id: paletteId,
            label: `${entry.widgetName}: ${entry.title}`,
            category: 'General',
            icon: entry.icon
          },
          () => {
            if (entry.hasPanel) layout.openWidgetPanel(entry.widgetId)
            widgetStore.sendCommand(entry.widgetId, entry.commandId)
          }
        )
      }
      for (const paletteId of registeredManifestCommands) {
        if (!next.has(paletteId)) unregisterCommand(paletteId)
      }
      registeredManifestCommands = next
    },
    { immediate: true, deep: true }
  )
}

async function openDevLinkModal(
  layout: ReturnType<typeof useLayoutStore>,
  widgetStore: ReturnType<typeof useWidgetStore>
): Promise<void> {
  const { default: WidgetDevLinkModal } =
    await import('@renderer/components/widgets/WidgetDevLinkModal.vue')
  const overlay = useOverlay()
  const link = (await overlay.create(WidgetDevLinkModal, { destroyOnClose: true }).open()) as
    WidgetDevLink | null | undefined
  if (!link) return
  const inst = widgetStore.widgets[link.id]
  if (inst && widgetHasPanelSurface(inst.manifest)) {
    layout.openWidgetPanel(link.id)
  }
}

async function openDevUnlinkModal(): Promise<void> {
  const { default: WidgetDevUnlinkModal } =
    await import('@renderer/components/widgets/WidgetDevUnlinkModal.vue')
  const overlay = useOverlay()
  await overlay.create(WidgetDevUnlinkModal, { destroyOnClose: true }).open()
}
