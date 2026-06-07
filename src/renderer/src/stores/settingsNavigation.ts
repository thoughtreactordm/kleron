import { defineStore } from 'pinia'
import { ref } from 'vue'

export type SettingsSectionId =
  | 'startup'
  | 'general'
  | 'editor'
  | 'terminal'
  | 'appearance'
  | 'layout'
  | 'git'
  | 'preview'
  | 'contextCards'
  | 'chat'
  | 'insights'
  | 'ai'
  | 'pi'
  | 'mcpMarketplace'
  | 'wellbeing'
  | 'widgets'
  | 'shortcuts'

export const useSettingsNavigationStore = defineStore('settingsNavigation', () => {
  const requestedSection = ref<SettingsSectionId | null>(null)

  function requestSection(section: SettingsSectionId): void {
    requestedSection.value = section
  }

  function consumeSection(): SettingsSectionId | null {
    const section = requestedSection.value
    requestedSection.value = null
    return section
  }

  return { requestedSection, requestSection, consumeSection }
})
