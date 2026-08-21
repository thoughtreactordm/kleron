import { PANEL_METADATA } from '@shared/panels'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import {
  useSettingsNavigationStore,
  type SettingsSectionId
} from '@renderer/stores/settingsNavigation'
import { useCommandRegistry } from './useCommandRegistry'

export function usePanelCommands(): void {
  const appStore = useAppStore()
  const layoutStore = useLayoutStore()
  const feedStore = useInsightsFeedStore()
  const settingsNavigation = useSettingsNavigationStore()
  const { registerAction } = useCommandRegistry()

  // Settings live in the Dockview panel when a project is open, but the panel can't
  // mount on the welcome screen — there, fall back to the right-side slideover.
  function openSettingsSection(section: SettingsSectionId): void {
    settingsNavigation.requestSection(section)
    if (appStore.currentProject) {
      layoutStore.ensurePanel('settings')
    } else {
      settingsNavigation.open()
    }
  }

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
    openSettingsSection('mcpMarketplace')
  })

  const openOllamaSettings = (): void => {
    openSettingsSection('ai')
  }
  registerAction('settings:open-ollama', openOllamaSettings)
  registerAction('ollama:pull-model', openOllamaSettings)

  registerAction('settings:open-runtime-adapter', () => {
    openSettingsSection('adapter')
  })

  registerAction('settings:open-project-management', () => {
    openSettingsSection('projectManagement')
  })

  registerAction('settings:open-language-servers', () => {
    openSettingsSection('editor')
  })
}
