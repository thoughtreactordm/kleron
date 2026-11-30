import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SettingsSectionId } from '@shared/settings'
import { useOnboardingStore } from './onboarding'

export type { SettingsSectionId }

/**
 * A row inside a section's collection (a timer, a build config), opened by its
 * `InventoryList`, with `key` (a setting key in that row) scrolled into view.
 */
export interface SettingsItemTarget {
  section: SettingsSectionId
  item: string
  key?: string
}

export const useSettingsNavigationStore = defineStore('settingsNavigation', () => {
  const requestedSection = ref<SettingsSectionId | null>(null)
  /** A search query for the settings view to apply, e.g. `@customized` (WS24-6). */
  const requestedQuery = ref<string | null>(null)
  /** An element id in the section to scroll to, e.g. `familiar-avatar`. */
  const requestedAnchor = ref<string | null>(null)
  /** A collection row to open in its section (WS45-3). */
  const requestedItem = ref<SettingsItemTarget | null>(null)
  /** Whether the settings slideover is open. Works in any app state (incl. welcome). */
  const isOpen = ref(false)

  function requestSection(section: SettingsSectionId): void {
    requestedSection.value = section
  }

  function requestQuery(query: string): void {
    requestedQuery.value = query
  }

  function requestAnchor(anchor: string): void {
    requestedAnchor.value = anchor
  }

  /** Asks for the section too, so the row's tab is the one showing. */
  function requestItem(target: SettingsItemTarget): void {
    requestSection(target.section)
    requestedItem.value = { ...target }
  }

  /** Takes the item request only when it's for `section`, so another tab can't eat it. */
  function consumeItem(section: SettingsSectionId): SettingsItemTarget | null {
    const target = requestedItem.value
    if (target?.section !== section) return null
    requestedItem.value = null
    return target
  }

  function consumeAnchor(): string | null {
    const anchor = requestedAnchor.value
    requestedAnchor.value = null
    return anchor
  }

  function consumeQuery(): string | null {
    const query = requestedQuery.value
    requestedQuery.value = null
    return query
  }

  function consumeSection(): SettingsSectionId | null {
    const section = requestedSection.value
    requestedSection.value = null
    return section
  }

  /**
   * Open the settings slideover, optionally jumping to a section. Until an
   * experience mode is picked (WS24-5) this opens the onboarding wizard instead.
   */
  function open(section?: SettingsSectionId): void {
    if (!useOnboardingStore().requireMode()) return
    if (section) requestSection(section)
    isOpen.value = true
  }

  function close(): void {
    isOpen.value = false
  }

  function toggle(): void {
    if (isOpen.value) close()
    else open()
  }

  return {
    requestedSection,
    requestedQuery,
    requestedAnchor,
    requestedItem,
    isOpen,
    requestSection,
    consumeSection,
    requestQuery,
    consumeQuery,
    requestAnchor,
    consumeAnchor,
    requestItem,
    consumeItem,
    open,
    close,
    toggle
  }
})
