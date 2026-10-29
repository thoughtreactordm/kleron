import { PANEL_METADATA } from '@shared/panels'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { useOnboardingStore } from '@renderer/stores/onboarding'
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
import { useModeSwitch } from './useModeSwitch'
import { CUSTOMIZED_QUERY } from './useSettingsSearch'
import { BUILT_IN_THEMES, DARK_SURFACES } from '@shared/theme'
import { darkSurfaceCommandId, modeCommandId, themeCommandId } from '@shared/commands'
import { MODE_ORDER } from '@shared/settings/schema'
import { notifyError } from '@renderer/utils/notifyError'
import {
  openFindInFiles,
  requestExplorerAction,
  revealActiveInExplorer,
  runExplorerCommand
} from './useExplorerState'

/**
 * Open Settings at a section and/or search query, scrolled to `anchor` (an
 * element id in the section) when given. Settings live in the Dockview
 * panel when a project is open, but the panel can't mount on the welcome screen —
 * there, fall back to the right-side slideover. Until an experience mode is
 * picked, both route to the onboarding wizard.
 */
export function openSettingsAt(target: {
  section?: SettingsSectionId
  query?: string
  anchor?: string
}): void {
  if (!useOnboardingStore().requireMode()) return
  const settingsNavigation = useSettingsNavigationStore()
  if (target.section) settingsNavigation.requestSection(target.section)
  if (target.query) settingsNavigation.requestQuery(target.query)
  if (target.anchor) settingsNavigation.requestAnchor(target.anchor)
  if (useAppStore().currentProject) useLayoutStore().ensurePanel('settings')
  else settingsNavigation.open()
}

export function usePanelCommands(): void {
  const layoutStore = useLayoutStore()
  const feedStore = useInsightsFeedStore()
  const onboarding = useOnboardingStore()
  const { registerAction } = useCommandRegistry()

  function openSettingsSection(section: SettingsSectionId): void {
    openSettingsAt({ section })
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

  registerAction('settings:open-familiar', () => {
    openSettingsSection('familiar')
  })

  registerAction('settings:open-project-management', () => {
    openSettingsSection('kanban')
  })

  registerAction('settings:open-language-servers', () => {
    openSettingsSection('languageServers')
  })

  registerAction('settings:open-noctalia', () => {
    openSettingsAt({ section: 'appearance', query: 'color source' })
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

  // Experience modes (WS24-6): each switch goes through the summary modal.
  const { requestModeSwitch } = useModeSwitch()
  for (const mode of MODE_ORDER) {
    registerAction(modeCommandId(mode), () => {
      if (onboarding.requireMode()) void requestModeSwitch(mode)
    })
  }
  registerAction('experience:show-customized', () => openSettingsAt({ query: CUSTOMIZED_QUERY }))

  registerAction('picker:open', () => useProjectPicker().openProjectPicker())

  const settingsStore = useSettingsStore()
  registerAction('explorer:toggle-ignored-files', () => {
    const current = settingsStore.get('explorer.hideIgnoredFiles') as boolean
    void settingsStore.set('explorer.hideIgnoredFiles', !current)
  })
  // Act on the Explorer selection; the tree holding it carries them out (WS29-7).
  registerAction('explorer:rename', () => requestExplorerAction('rename'))
  registerAction('explorer:delete', () => requestExplorerAction('delete'))
  // Root commands land on the selected row's folder or the active repo (WS29-6).
  for (const action of ['new-file', 'new-folder', 'collapse-all', 'refresh'] as const) {
    registerAction(`explorer:${action}`, () => runExplorerCommand(action))
  }
  registerAction('explorer:find-in-files', openFindInFiles)
  registerAction('explorer:reveal-active', () => {
    if (!revealActiveInExplorer()) {
      notifyError({
        title: 'No file to reveal',
        description: 'Open a file in the editor or Prose first, then try again.'
      })
    }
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
