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
  | 'adapter'
  | 'ouro'
  | 'pi'
  | 'mcpMarketplace'
  | 'wellbeing'
  | 'widgets'
  | 'projectManagement'
  | 'shortcuts'

export const useSettingsNavigationStore = defineStore('settingsNavigation', () => {
  const requestedSection = ref<SettingsSectionId | null>(null)
  /** Whether the settings slideover is open. Works in any app state (incl. welcome). */
  const isOpen = ref(false)

  function requestSection(section: SettingsSectionId): void {
    requestedSection.value = section
  }

  function consumeSection(): SettingsSectionId | null {
    const section = requestedSection.value
    requestedSection.value = null
    return section
  }

  /** Open the settings slideover, optionally jumping to a section. */
  function open(section?: SettingsSectionId): void {
    if (section) requestSection(section)
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  function toggle(): void {
    isOpen.value = !isOpen.value
  }

  return { requestedSection, isOpen, requestSection, consumeSection, open, close, toggle }
})
