import { PANEL_METADATA } from '@shared/panels'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  useSettingsNavigationStore,
  type SettingsSectionId
} from '@renderer/stores/settingsNavigation'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useCatalogModels } from '@renderer/composables/useCatalogModels'
import { useCommandRegistry } from './useCommandRegistry'
import { useProjectPicker } from './useProjectPicker'
import { BUILT_IN_THEMES, DARK_SURFACES } from '@shared/theme'
import { darkSurfaceCommandId, themeCommandId } from '@shared/commands'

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

  const panelIds = Object.keys(PANEL_METADATA).filter((id) => !PANEL_METADATA[id].internal)

  for (const id of panelIds) {
    registerAction(`view:${id}`, () => layoutStore.togglePanel(id))
    registerAction(`panel:focus-${id}`, () => layoutStore.focusPanel(id))
  }

  registerAction('panel:add-to-group', () => layoutStore.requestPanelPicker())

  // Terminal panel duplication
  registerAction('terminal:new-panel', () => layoutStore.addTerminalGroupPanel())

  // Preset switching commands
  const presets: LayoutPresetName[] = ['Orchestration', 'Minimal', 'Writing', 'Designer', 'Agentic']
  for (const name of presets) {
    registerAction(`layout:preset-${name.toLowerCase()}`, () => layoutStore.applyPreset(name))
  }

  registerAction('layout:toggle-mode', () => {
    void layoutStore.toggleWorkspaceMode()
  })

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

  registerAction('settings:open-mcp', () => {
    openSettingsSection('bridge')
  })

  const openOllamaSettings = (): void => {
    openSettingsSection('ollama')
  }
  registerAction('settings:open-ollama', openOllamaSettings)
  registerAction('ollama:pull-model', openOllamaSettings)

  registerAction('settings:open-runtime-adapter', () => {
    openSettingsSection('agents')
  })

  registerAction('settings:open-delegator-router', () => {
    openSettingsSection('routing')
  })

  registerAction('settings:open-project-management', () => {
    openSettingsSection('kanban')
  })

  registerAction('settings:open-language-servers', () => {
    openSettingsSection('languageServers')
  })

  registerAction('settings:open-appearance', () => {
    openSettingsSection('appearance')
  })

  registerAction('settings:open-shortcuts', () => {
    openSettingsSection('shortcuts')
  })

  registerAction('settings:open-provider-keys', () => {
    openSettingsSection('providers')
  })
  registerAction('openrouter:refresh-models', () => {
    void useCatalogModels('openrouter').listModels(true)
  })
  registerAction('vercel-gateway:refresh-models', () => {
    void useCatalogModels('vercel-gateway').listModels(true)
  })

  registerAction('picker:open', () => useProjectPicker().openProjectPicker())

  const settingsStore = useSettingsStore()
  registerAction('explorer:toggle-ignored-files', () => {
    const current = settingsStore.get('explorer.hideIgnoredFiles') as boolean
    void settingsStore.set('explorer.hideIgnoredFiles', !current)
  })
  registerAction('appearance:light', () => void settingsStore.set('appearance.colorMode', 'light'))
  registerAction('appearance:dark', () => void settingsStore.set('appearance.colorMode', 'dark'))
  registerAction(
    'appearance:system',
    () => void settingsStore.set('appearance.colorMode', 'system')
  )
  registerAction('appearance:toggle', () => {
    const next = resolvedColorMode.value === 'dark' ? 'light' : 'dark'
    void settingsStore.set('appearance.colorMode', next)
  })
  for (const theme of BUILT_IN_THEMES) {
    registerAction(themeCommandId(theme.id), () => void settingsStore.set('theme.name', theme.id))
  }
  for (const surface of DARK_SURFACES) {
    registerAction(
      darkSurfaceCommandId(surface),
      () => void settingsStore.set('theme.darkSurface', surface)
    )
  }
}
