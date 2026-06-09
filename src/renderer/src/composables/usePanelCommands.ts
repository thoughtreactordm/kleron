import { PANEL_METADATA } from '@shared/panels'
import { useLayoutStore } from '@renderer/stores/layout'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useCommandRegistry } from './useCommandRegistry'

export function usePanelCommands(): void {
  const layoutStore = useLayoutStore()
  const feedStore = useInsightsFeedStore()
  const settingsNavigation = useSettingsNavigationStore()
  const { registerAction } = useCommandRegistry()

  const panelIds = Object.keys(PANEL_METADATA)

  for (const id of panelIds) {
    registerAction(`view:${id}`, () => layoutStore.togglePanel(id))
    registerAction(`panel:focus-${id}`, () => layoutStore.focusPanel(id))
  }

  // Terminal panel duplication
  registerAction('terminal:new-panel', () => layoutStore.addTerminalGroupPanel())

  // Preset switching commands
  const presets: LayoutPresetName[] = ['Planning', 'Building', 'Debugging', 'Review']
  for (const name of presets) {
    registerAction(`layout:preset-${name.toLowerCase()}`, () => layoutStore.applyPreset(name))
  }

  // Insights tab commands
  function showInsightsTab(tab: InsightsTab): void {
    layoutStore.ensurePanel('insights')
    feedStore.setActiveTab(tab)
  }

  registerAction('insights:show-console', () => showInsightsTab('console'))
  registerAction('insights:show-network', () => showInsightsTab('network'))
  registerAction('insights:show-storage', () => showInsightsTab('storage'))
  registerAction('insights:clear-tab', () => feedStore.clearAll())
  registerAction('insights:refresh-storage', () => {
    showInsightsTab('storage')
  })

  registerAction('settings:open-mcp-marketplace', () => {
    settingsNavigation.requestSection('mcpMarketplace')
    layoutStore.ensurePanel('settings')
  })

  const openOllamaSettings = (): void => {
    settingsNavigation.requestSection('ai')
    layoutStore.ensurePanel('settings')
  }
  registerAction('settings:open-ollama', openOllamaSettings)
  registerAction('ollama:pull-model', openOllamaSettings)
}
