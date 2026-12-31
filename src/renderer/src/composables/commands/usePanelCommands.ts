import { PANEL_METADATA } from '@shared/panels'
import { useLayoutStore } from '@renderer/stores/layout'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import type { LayoutPresetName } from '@renderer/stores/layout'
import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import { useInsightsHost } from '../useInsightsHost'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import type { SettingsSectionId } from '@renderer/stores/settingsNavigation'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useCatalogModels } from '@renderer/composables/useCatalogModels'
import { useCommandRegistry } from '../useCommandRegistry'
import { openSettingsAt } from '../openSettingsAt'
import { useStorage } from '../useStorage'
import { useProjectPicker } from '../useProjectPicker'
import { useModeSwitch } from '../useModeSwitch'
import { CUSTOMIZED_QUERY } from '../useSettingsSearch'
import { BUILT_IN_THEMES, DARK_SURFACES } from '@shared/theme'
import {
  darkSurfaceCommandId,
  hubBackdropCommandId,
  modeCommandId,
  panelSpacingCommandId,
  polishCommandId,
  themeCommandId,
  type PolishLayerId
} from '@shared/commands'
import { PANEL_SPACINGS } from '@shared/theme/spacing'
import { applyCustomCss } from '@renderer/theme/customCss'
import { setPanelSpacing } from '@renderer/theme/panelSpacing'
import { POLISH_GLASS_KEYS, POLISH_KEYS } from '@renderer/theme/polish'
import { HUB_BACKDROP_STYLES, MODE_ORDER } from '@shared/settings/schema'
import { MODEL_PICKER_SETTING_KEYS } from '@shared/models/pickerPrefs'
import { notifyError } from '@renderer/utils/notifyError'
import { sendTestNotification } from '@renderer/utils/testNotification'
import {
  openFindInFiles,
  openReplaceInFiles,
  requestExplorerAction,
  revealActiveInExplorer,
  runExplorerCommand
} from '../useExplorerState'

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

  registerAction('terminal:new-panel', () => layoutStore.addTerminalGroupPanel())

  const presets: LayoutPresetName[] = ['Orchestration', 'Minimal', 'Writing', 'Designer', 'Agentic']
  for (const name of presets) {
    registerAction(`layout:preset-${name.toLowerCase()}`, () => layoutStore.applyPreset(name))
  }

  registerAction('layout:reset-preset', () => {
    void layoutStore.resetActivePreset()
  })

  registerAction('layout:toggle-mode', () => {
    void layoutStore.toggleWorkspaceMode()
  })

  function showInsightsTab(tab: InsightsTab): void {
    useInsightsHost().showTab(tab)
  }

  registerAction('insights:show-console', () => showInsightsTab('console'))
  registerAction('insights:show-network', () => showInsightsTab('network'))
  registerAction('insights:show-storage', () => showInsightsTab('storage'))
  registerAction('insights:show-a11y', () => showInsightsTab('a11y'))
  registerAction('insights:clear-tab', () => feedStore.clearActiveTab())
  registerAction('insights:refresh-storage', () => {
    showInsightsTab('storage')
    feedStore.storageRefreshes++
  })

  registerAction('settings:open-mcp', () => {
    openSettingsSection('bridge')
  })

  const openOllamaSettings = (): void => {
    openSettingsSection('ollama')
  }
  registerAction('settings:open-ollama', openOllamaSettings)
  registerAction('ollama:pull-model', openOllamaSettings)
  registerAction('ollama:open-catalog', () => {
    openSettingsAt({ section: 'ollama', query: 'Model catalog' })
  })
  registerAction('ollama:open-hardware-fit', () => {
    openSettingsAt({ section: 'ollama', query: 'Hardware fit' })
  })
  registerAction('ollama:open-ab-test', () => {
    openSettingsAt({ section: 'ollama', query: 'A/B test' })
  })

  registerAction('settings:open-runtime-adapter', () => {
    openSettingsSection('providers')
  })

  registerAction('settings:open-delegator-router', () => {
    openSettingsSection('routing')
  })

  // The id predates the merge into Squad; kept so saved shortcuts still bind.
  registerAction('settings:open-familiar', () => {
    openSettingsSection('squad')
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

  registerAction('settings:open-storage', () => {
    openSettingsSection('storage')
  })

  // Opens the Storage tab on its confirm step, so the freed size is shown first.
  registerAction('storage:clear-cache', () => {
    openSettingsSection('storage')
    useStorage().requestAction('cache')
  })

  registerAction('settings:open-notifications', () => {
    openSettingsSection('notifications')
  })

  registerAction('notifications:test', () => void sendTestNotification())

  registerAction('settings:open-provider-keys', () => {
    openSettingsSection('providers')
  })
  registerAction('openrouter:refresh-models', () => {
    void useCatalogModels('openrouter').listModels(true)
  })
  registerAction('vercel-gateway:refresh-models', () => {
    void useCatalogModels('vercel-gateway').listModels(true)
  })
  registerAction('models:manage-visible-brands', () => {
    openSettingsSection('providers')
  })
  registerAction('models:clear-recent', () => {
    void useSettingsStore().set(MODEL_PICKER_SETTING_KEYS.recent, [])
  })

  // Experience modes: each switch goes through the summary modal.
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
  // Act on the Explorer selection; the tree holding it carries them out.
  registerAction('explorer:rename', () => requestExplorerAction('rename'))
  registerAction('explorer:delete', () => requestExplorerAction('delete'))
  // Root commands land on the selected row's folder or the active repo.
  for (const action of ['new-file', 'new-folder', 'collapse-all', 'refresh'] as const) {
    registerAction(`explorer:${action}`, () => runExplorerCommand(action))
  }
  registerAction('explorer:find-in-files', openFindInFiles)
  registerAction('explorer:replace-in-files', openReplaceInFiles)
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
  registerAction(
    'theme:toggle-system-accent',
    () => void settingsStore.set('theme.systemAccent', !settingsStore.get('theme.systemAccent'))
  )
  for (const layer of ['depth', 'sheen', 'glass'] as const satisfies readonly PolishLayerId[]) {
    registerAction(polishCommandId(layer), () => {
      const next = !settingsStore.get(POLISH_KEYS[layer])
      void settingsStore.set(POLISH_KEYS[layer], next)
      if (layer === 'glass') {
        const glassWindow = window.api?.glassWindowState
        const desiredBacking = next && settingsStore.get(POLISH_GLASS_KEYS.canvas)
        if (
          glassWindow &&
          glassWindow.support !== 'unsupported' &&
          desiredBacking !== glassWindow.seeThrough
        ) {
          useToast().add({
            title: next ? 'Glass polish enabled' : 'Glass polish disabled',
            description: desiredBacking
              ? 'Menus frost immediately. Restart Kleron for translucent window backing.'
              : 'Menus are solid immediately. Restart Kleron to restore opaque window backing.',
            icon: 'i-tabler-info-circle',
            color: 'info'
          })
        }
      }
    })
  }
  for (const theme of BUILT_IN_THEMES) {
    registerAction(
      themeCommandId(theme.id),
      () => void useCustomThemesStore().selectBuiltInTheme(theme.id)
    )
  }
  registerAction('theme:open-editor', () => {
    openSettingsAt({ section: 'appearance', item: 'theme-editor' })
  })
  registerAction('theme:import', () => void useCustomThemesStore().importTheme())
  registerAction('theme:export', () => void useCustomThemesStore().exportTheme())
  registerAction('theme:disable-custom-css', async () => {
    // Clear the injected stylesheet immediately so recovery works even if persistence lags.
    applyCustomCss(false, '')
    try {
      await settingsStore.set('theme.customCssEnabled', false)
      useToast().add({
        title: 'Custom CSS disabled (Safe Mode)',
        description: 'Your custom CSS was preserved. Re-enable it in Settings → Appearance.',
        icon: 'i-tabler-shield-check',
        color: 'info'
      })
    } catch (error) {
      notifyError({
        title: "Couldn't save Safe Mode preference",
        description: 'Custom CSS was cleared for this window, but saving the setting failed.',
        error
      })
    }
  })
  for (const surface of DARK_SURFACES) {
    registerAction(
      darkSurfaceCommandId(surface),
      () => void settingsStore.set('theme.darkSurface', surface)
    )
  }
  for (const style of HUB_BACKDROP_STYLES) {
    registerAction(
      hubBackdropCommandId(style),
      () => void settingsStore.set('appearance.hubBackdrop', style)
    )
  }
  // setPanelSpacing reports its own failures.
  for (const spacing of PANEL_SPACINGS) {
    registerAction(panelSpacingCommandId(spacing.id), () => void setPanelSpacing(spacing.id))
  }
}
